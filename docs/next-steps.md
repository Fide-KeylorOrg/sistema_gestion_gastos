# Next steps: from demo to AWS production

This plan turns the architecture in `docs/arquitectura-secciones.md` (sections 4.1.1, 4.2, 4.5.1 and 4.6) into work. It has five workstreams. Code and infrastructure can run in parallel; deployment needs both.

```mermaid
flowchart LR
  setup["W0 AWS account setup"] --> tf["W4 Terraform"]
  found["W1 Code foundation"] --> modules["W2 Modules on Prisma"]
  found --> sec["W3 Security and integrations"]
  modules --> deploy["W5 Build and deploy"]
  sec --> deploy
  tf --> deploy
  deploy --> trial["Trial on Spot, fake data"]
  trial --> golive["Go-live on demand"]
```

Decisions already taken (do not reopen without a reason): single Next.js container, PostgreSQL 17 on RDS Single-AZ, Secrets Manager with one `DATABASE_URL` secret and no rotation, no WAF, no Multi-AZ, no AWS Backup (RDS automated backups with 35-day retention), no permanent staging, Spot during the trial and on-demand after approval, no NAT Gateway.

---

## W0. AWS account setup (manual, once)

Start this first: SES production access and domain validation can take a day or more.

1. **Root account:** enable MFA on root, then stop using it.
2. **People:** enable IAM Identity Center; one user per team member with MFA, in a group with `AdministratorAccess` during the build (narrow it after go-live).
3. **Region:** `us-east-1` for everything.
4. **Budget:** AWS Budgets monthly cost budget (for example 80 USD) with email alerts at 80% and 100%.
5. **Domain:** buy or choose the domain. If it is in Route 53, Terraform validates ACM and SES automatically; if not, Terraform outputs the DNS records to add by hand at the registrar.
6. **Terraform state bucket** (one-off, outside Terraform):
   ```bash
   aws s3api create-bucket --bucket gastos-tfstate-<account-id> --region us-east-1
   aws s3api put-bucket-versioning --bucket gastos-tfstate-<account-id> --versioning-configuration Status=Enabled
   aws s3api put-public-access-block --bucket gastos-tfstate-<account-id> \
     --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
   ```
   The state contains the database password, so only the team may read this bucket.
7. **SES production access:** after Terraform creates the domain identity (W4), request production access in the SES console (use case: transactional due-date reminders to internal staff). Until approved, SES only sends to verified addresses.
8. **Ley 8968:** the supermarket confirms, with legal advice, consent or notice to employees about their data being stored outside Costa Rica. Do this before loading real data.

---

## W1. Code foundation

Small, shared changes every module needs. One PR.

| Change | Where | Notes |
| --- | --- | --- |
| Server-only marker | top of every file under `src/services/prisma/` | `import "server-only"`. Installing the package is optional in Next 16; install it only if ESLint flags it. |
| Prisma service folder | `src/services/prisma/index.ts` | Exports `prismaServices: Services`, same contract as `demoServices` in `src/services/contracts.ts`. Modules move in one by one (W2); until then it spreads `demoServices` for the ones not done yet. |
| Costa Rica "today" | `src/lib/format.ts` | `todayCR()` returning the ISO date in `America/Costa_Rica` via `Intl.DateTimeFormat`. Replace every use of `DEMO_TODAY` outside the demo. Test: 23:30 UTC on a given day is still the same day in CR before 18:00 CR, the next day after. |
| Upload size | `next.config.ts` | `serverActions: { bodySizeLimit: "11mb" }` (files are 10 MB max; leave room for the multipart form). |
| Security headers | `next.config.ts` | `headers()` with `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`. |
| Audit log TRUNCATE | hand-written rules at the end of `prisma/migrations/20261125020000_init/migration.sql` | `CREATE TRIGGER audit_log_no_truncate BEFORE TRUNCATE ON "AuditLog" FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only();` Nothing is deployed yet, so edit `init` and everyone runs `make reset` (README, Migrations). Add a case to `src/lib/db-constraints.test.ts`. |
| Fix stale comment | `src/services/index.ts` | The "httpServices / fetch a endpoints" comment no longer matches the architecture. |

---

## W2. Modules on Prisma (one PR per module)

Order, from least to most dependent: **Users, Roles and Audit** (auth already uses the database) → **Expenses** (categories, dues, payments, notification settings) → **Employees** (documents, leaves, advances, salary history) → **Payroll** (needs employees, rates, `PayrollLine`/`PayrollItem`) → **Calendar and Dashboard** (read-only aggregates over the others).

Per module, the same recipe:

1. **Service:** `src/services/prisma/<module>.ts` implements the module's interface from `contracts.ts` with `db` from `src/lib/db.ts`. Multi-row payroll writes use `db.$transaction` (RQNF-012). History lists paginate in the query (RQNF-003). Errors return `Result` / `ServiceError` exactly as the demo does.
2. **Data minimization:** services that return salaries take the current user's permissions and drop salary fields when `payroll.salaries` is missing. After this, `src/features/access/salary-amount.tsx` is display only.
3. **Reads:** each page in `src/app/(app)/<module>/...` (already a Server Component calling `requirePermission`) calls the service and passes the data to the view as props. Filters and page number come from `searchParams`, so links and the back button keep working. Read the session only inside the existing `<Suspense>` (`loading.tsx`).
4. **Writes:** `src/app/(app)/<module>/actions.ts` with one Server Action per mutation, always in this order: `requirePermission` → validate with the module's `validation.ts` → service → `audit()` → `updateTag` / `revalidatePath` / `refresh` (check `node_modules/next/dist/docs/01-app/03-api-reference/04-functions/` for which fits each case).
5. **Views:** remove `useQuery` and `services` imports from `src/features/<module>/components/*`; views receive props and call the actions. Forms use `useActionState` like `src/app/login/login-form.tsx`.
6. **Remove the demo** for that module (`src/services/demo/<module>.ts` and its data file). When the last module moves, delete `src/services/demo/`, `src/lib/use-query.ts`, `src/services/invalidation.ts` and `src/features/access/demo-session.tsx`, and point `src/services/index.ts` at `prismaServices`.
7. **Tests:** service tests against `gastos_test` (`make test`), in the style of `src/lib/db-constraints.test.ts`: at least one happy path per mutation, one permission denial per action, and the module's business rules (e.g. one active payment per due, payroll periods not overlapping).

Done when: the module works in `make app` (production image) with no demo import left, and `make test`, `npm run lint` and `npm run build` pass.

---

## W3. Security and integrations

| Item | Where | Notes |
| --- | --- | --- |
| Login attempt limit | `src/app/login/actions.ts` | Before verifying the password, count `AuditLog` rows with `action = 'login.failure'` and `detail->>'username' = <username>` in the last 15 minutes. At 5 or more, return a generic "too many attempts, try again in 15 minutes" message and audit `login.blocked`. Add an index on `AuditLog (action, at)` if the query plan needs it. Test: 5 failures then a correct password is still rejected. |
| File storage | `src/lib/storage.ts` | Two implementations behind one small interface (`put`, `getDownloadUrl`, `delete`): local disk under `.uploads/` (add it to `.gitignore` and `.dockerignore`) when `S3_BUCKET` is unset (dev and tests), S3 otherwise. MIME allow-list: `application/pdf`, `image/jpeg`, `image/png`; 10 MB (the database already checks the size). Downloads: permission check first, then a presigned GET valid 5 minutes. New dependencies: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`. |
| Email | `src/lib/email.ts` | SES v2 `SendEmail` when `SES_FROM` is set; otherwise log the message to the console (dev). New dependency: `@aws-sdk/client-sesv2`. |
| Daily reminder job | `scripts/notify-due.ts` | Finds dues whose notify date is `todayCR()`, sends with `email.ts`, inserts `NotificationLog`. The unique (`dueId`, `notifyOn`) makes a re-run safe: insert first, send, then set `sentAt` or `error`. Exit code non-zero if any send failed (CloudWatch alarm, W4). |
| Jobs image | `Dockerfile` | New `jobs` target `FROM build`, `CMD ["npx", "tsx", "scripts/notify-due.ts"]`. The `runner` image only contains the standalone web server, so it cannot run scripts. Add a `jobs` service to `docker-compose.yml` under the `app` profile to run it locally. |
| DB TLS | AWS `DATABASE_URL` | Ends with `?sslmode=require`; Terraform builds it (W4). RDS also enforces `rds.force_ssl = 1`. |

---

## W4. Terraform

### Layout

One root module, no custom modules: the stack is small and has a single environment.

```text
infra/
  versions.tf      terraform >= 1.10, provider aws ~> 6.0, random
  backend.tf       s3 backend: bucket gastos-tfstate-<account-id>, key gastos/terraform.tfstate, use_lockfile = true (no DynamoDB)
  variables.tf     domain_name, route53_zone_id (optional), alert_email, app_image_tag, migrate_image_tag, jobs_image_tag, use_spot (bool)
  network.tf       VPC 10.20.0.0/16; 2 public + 2 private subnets in 2 AZs; internet gateway; no NAT
  security.tf      security groups: alb (443/80 from 0.0.0.0/0), app (3000 from alb), db (5432 from app and jobs)
  alb.tf           ALB, target group (type ip, port 3000, health check /login, matcher 200), listener 80 redirect to 443, listener 443 with ELBSecurityPolicy-TLS13-1-2-2021-06
  certificate.tf   ACM certificate for domain_name, DNS validation (Route 53 records if route53_zone_id is set, else output the records)
  ecr.tf           repositories gastos-app, gastos-migrate, gastos-jobs; scan on push; lifecycle keeps the last 10 images
  rds.tf           random_password; db subnet group (private); parameter group postgres17 with rds.force_ssl = 1; instance db.t3.micro, PostgreSQL 17, 20 GB gp3, storage_encrypted, backup_retention_period = 35, deletion_protection = true, final snapshot on delete, publicly_accessible = false, multi_az = false
  secrets.tf       secret gastos/database-url = postgresql://user:pass@host:5432/gastos?sslmode=require
  s3.tf            documents bucket: block public access, SSE-S3, versioning, lifecycle expiring noncurrent versions after 90 days, bucket owner enforced
  ses.tf           domain identity, DKIM records, MAIL FROM; SPF and DMARC records (Route 53 or output)
  iam.tf           execution role (ECR pull, logs, read the one secret); task role app (s3:GetObject/PutObject/DeleteObject on the bucket only); task role jobs (ses:SendEmail from the identity only); scheduler role (ecs:RunTask on the jobs task definition, iam:PassRole)
  ecs.tf           cluster with FARGATE and FARGATE_SPOT capacity providers; task definitions app (0.5 vCPU, 1 GB), migrate and jobs (0.25 vCPU, 0.5 GB), all linux/amd64, secrets from Secrets Manager, logs to CloudWatch; service app: desired 1, assign_public_ip = true, public subnets, capacity provider FARGATE_SPOT if use_spot else FARGATE, minimum healthy 100 / maximum 200, deployment circuit breaker with rollback
  scheduler.tf     EventBridge Scheduler: cron(0 6 * * ? *) with schedule_expression_timezone = "America/Costa_Rica", target ECS RunTask of jobs in public subnets with public IP
  monitoring.tf    log groups (90 days); SNS topic with alert_email; alarms: ALB 5xx > 5 in 5 min, UnHealthyHostCount >= 1 for 5 min, RDS CPU > 80% for 15 min, RDS FreeStorageSpace < 2 GB; EventBridge rule on ECS task stopped with non-zero exit for migrate and jobs, to SNS
  outputs.tf       alb_dns_name, ecr urls, dns records to add (if no Route 53), cluster and subnet ids for the deploy script
  terraform.tfvars.example
```

Notes:
- The task definitions take the image tags as variables. App and migrate tags are separate so a deploy can run the migration before the app changes (W5).
- `random_password` ends up in the state. That is acceptable with the private, versioned state bucket; the alternative (RDS-managed password) would need the app to build `DATABASE_URL` from parts.
- Spot to on-demand at go-live is `use_spot = false` and `terraform apply`.
- Public IPv4 costs about 3.65 USD a month each (ALB 2, app task 1); still cheaper than a NAT Gateway.

### Build and verify Terraform

```bash
cd infra
terraform init
terraform fmt -check && terraform validate
terraform plan -out plan.tfplan     # review: no NAT, multi_az = false, publicly_accessible = false
terraform apply plan.tfplan
```

First apply order: everything except the ECS service can be created before an image exists. Push the first images (W5, steps 1 to 3) and then apply again so the service starts.

Add a `checkov` or `tfsec` run before the first apply and fix highs, except the deliberate choices above (no WAF, no Multi-AZ, public IP on the task).

---

## W5. Build and deploy

### Makefile targets to add

| Target | Does |
| --- | --- |
| `make images TAG=<sha>` | `docker buildx build --platform linux/amd64 --target runner/migrate/jobs`, tags each for its ECR repo, pushes. Team Macs are Apple Silicon, so the platform flag is required. |
| `make deploy TAG=<sha>` | 1) `terraform apply -var migrate_image_tag=<sha>` (only the migrate task definition changes). 2) `aws ecs run-task` the migrate task, `aws ecs wait tasks-stopped`, fail if its exit code is not 0. 3) `terraform apply -var app_image_tag=<sha> -var jobs_image_tag=<sha>`. 4) `aws ecs wait services-stable`. 5) `curl -fsS https://<domain>/login`. |

Tag = `git rev-parse --short HEAD`, only from a clean `main`.

GitHub Actions with OIDC can replace the manual `make deploy` later; not needed for the trial.

### First deployment (trial)

1. Squash migrations into `init` if any were added (README, Migrations) and check `make reset && make test` locally.
2. `make images TAG=<sha>`, then `terraform apply` with all three tags.
3. Run migrate, then seed once with a one-off jobs task overriding the command to `npx prisma db seed`, with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` from a temporary secret. Delete that secret afterwards.
4. Log in as `admin`, change the password, create one test user per role.
5. Load fake data for the acceptance tests (4.6.1, level 2).

### Trial checklist (4.6.1 level 2)

- Acceptance tests with the supermarket on Chrome on Windows in the office and the service counter (RQNF-004).
- Performance with several years of fake data (RQNF-003, risk R13).
- Restore test: restore RDS to a point in time as a new instance, point a local `DATABASE_URL` at it through a temporary security group rule or a one-off task, check employees, payrolls and expenses are complete, delete the instance (risk R01).
- Spot interruption: stop the app task by hand and confirm ECS replaces it and the alarm fires.
- Reminder job: create a due with a notify date of today and confirm one email and one `NotificationLog` row; run the job again and confirm no second email.

### Go-live

1. Supermarket approval (acceptance record).
2. `use_spot = false`, `terraform apply`.
3. New clean database: restore is not needed; drop and recreate the `gastos` database, run migrate and seed (step 3 above).
4. Load real data in stages, checked against the paper records.
5. Confirm backups (35 days), alarms (send a test notification) and the budget.
6. From now on, every schema change is a new migration (README, Migrations).

---

## Done means

- No demo code left; every screen reads on the server and writes through Server Actions.
- Every item in the appendix of `docs/arquitectura-secciones.md` ("Trabajo de código que este documento asume") is done, so the document describes the real system.
- `terraform plan` shows no changes after the last apply.
- Restore test and acceptance tests are documented for the test report (Alcance objective on testing).

## Out of scope for now

Terraform modules and multiple environments, CI/CD pipeline, WAF, Multi-AZ, AWS Backup, RDS password rotation, malware scanning of uploads, a data warehouse.
