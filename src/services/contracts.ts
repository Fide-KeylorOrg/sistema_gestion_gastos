/**
 * CONTRATOS DE SERVICIO (capa de acceso a datos del frontend).
 *
 * Las pantallas SOLO hablan con estas interfaces (ver `services/index.ts`). Hoy las implementa
 * `services/demo/*` con datos en memoria. Para conectar el backend se crea una implementación que haga
 * `fetch` a los endpoints propuestos en docs/FRONTEND.md y se cambia la exportación en `services/index.ts`;
 * las pantallas no cambian. Cada mutación real debe llamar a `notifyDataChanged()` al terminar.
 *
 * Convención: las consultas devuelven datos o null; las mutaciones devuelven Result<T> (ver lib/result.ts).
 */
import type { ISODate } from "@/lib/format";
import type { Result } from "@/lib/result";
import type { PermissionKey } from "@/features/access/types";
import type {
  AuditEntry, AuditFilters, ChangePasswordInput, CreateUserInput, Role, RoleDetail, RoleSummary, User, UserDetail, UserFilters, UserInput,
} from "@/features/users/types";
import type {
  CategoryWithCount, DueDetail, DueFilters, DueRow, ExpenseCategory, ExpenseInput, NotificationSettings, PaymentInput,
} from "@/features/expenses/types";
import type {
  AdvanceInput, DisabilityInput, DocumentInput, Employee, EmployeeFilters, EmployeeInput, EmployeeRecord, SalaryAdvance, SalaryDataInput,
  StatusChangeInput, VacationInput, WorkHistoryEntry, WorkHistoryFilters,
} from "@/features/employees/types";
import type {
  CreatePayrollInput, EmployeeSalaryView, GlobalRate, LiquidationInput, LiquidationResult, Novelty, NoveltyFilters, NoveltyInput,
  Payroll, PayrollDetail, PayrollFilters, PayrollSummary, Payslip, RateInput,
} from "@/features/payroll/types";
import type { CalendarEvent } from "@/features/calendar/types";
import type { ComparisonMode, DashboardSummary, ExpenseComparison, PeriodRef } from "@/features/dashboard/types";

export type UserRow = User & { roleName: string };

export interface UsersService {
  list(filters: UserFilters): Promise<UserRow[]>; // HU-4
  get(id: string): Promise<UserDetail | null>; // HU-5
  create(input: CreateUserInput): Promise<Result<User>>; // HU-3
  update(id: string, input: Omit<UserInput, "roleId">): Promise<Result<User>>; // HU-6
  setActive(id: string, active: boolean): Promise<Result>; // HU-7
  changeRole(id: string, roleId: string): Promise<Result>; // HU-8
  resetPassword(id: string): Promise<Result<{ temporaryPassword: string }>>; // HU-11 (el servidor genera la clave)
  changeOwnPassword(input: ChangePasswordInput): Promise<Result>; // HU-10
}

export interface RolesService {
  list(): Promise<RoleSummary[]>; // gestión de roles: sin HU vigente
  get(id: string): Promise<RoleDetail | null>; // gestión de roles: sin HU vigente
  create(input: { name: string; permissions: PermissionKey[] }): Promise<Result<Role>>; // gestión de roles: sin HU vigente
  update(id: string, input: { name: string; permissions: PermissionKey[] }): Promise<Result<Role>>; // gestión de roles: sin HU vigente
}

export interface AuditService {
  list(filters: AuditFilters): Promise<AuditEntry[]>; // HU-12 (solo lectura: no existe modificar ni borrar)
}

export interface ExpensesService {
  listDues(filters: DueFilters): Promise<DueRow[]>; // HU-33, 40, 41, 43
  getDue(dueId: string): Promise<DueDetail | null>; // HU-40 (detalle e historial), 39 (pagos anulados)
  getExpense(expenseId: string): Promise<{ expense: ExpenseInput & { id: string }; dueId: string } | null>; // edición (HU-34)
  create(input: ExpenseInput): Promise<Result<{ dueId: string }>>; // HU-32, 35, 36, 41
  update(expenseId: string, input: ExpenseInput): Promise<Result<{ dueId: string }>>; // HU-34, 45 (escenario 6)
  remove(expenseId: string): Promise<Result>; // sin HU vigente
  markPaid(dueId: string, input: PaymentInput): Promise<Result<{ nextDueId?: string }>>; // HU-38
  voidPayment(dueId: string, reason: string): Promise<Result>; // HU-39
  finalizeRecurrence(expenseId: string, endsOn: ISODate): Promise<Result>; // HU-44
  listCategories(): Promise<CategoryWithCount[]>; // HU-41, 42
  createCategory(input: { name: string; description?: string }): Promise<Result<ExpenseCategory>>; // HU-42
  updateCategory(id: string, input: { name: string; description?: string; active?: boolean }): Promise<Result<ExpenseCategory>>;
  getNotificationSettings(): Promise<NotificationSettings>; // HU-36
  updateNotificationSettings(input: NotificationSettings): Promise<Result>; // HU-36
}

export interface EmployeesService {
  list(filters: EmployeeFilters): Promise<Employee[]>; // HU-22
  positions(): Promise<string[]>;
  getRecord(id: string): Promise<EmployeeRecord | null>; // HU-23, 29, 31
  create(input: EmployeeInput): Promise<Result<Employee>>; // HU-21
  update(id: string, input: EmployeeInput): Promise<Result<Employee>>; // HU-24
  deactivate(id: string, input: StatusChangeInput & { reason: string }): Promise<Result>; // HU-25
  reactivate(id: string, input: StatusChangeInput): Promise<Result>; // HU-25
  history(id: string, filters: WorkHistoryFilters): Promise<WorkHistoryEntry[]>; // HU-26
  addVacation(id: string, input: VacationInput): Promise<Result>; // HU-27
  updateVacation(id: string, vacationId: string, input: VacationInput): Promise<Result>; // HU-27
  cancelVacation(id: string, vacationId: string): Promise<Result>; // HU-27
  addDisability(id: string, input: DisabilityInput): Promise<Result>; // HU-28
  updateDisability(id: string, disabilityId: string, input: DisabilityInput): Promise<Result>; // HU-28
  cancelDisability(id: string, disabilityId: string): Promise<Result>; // HU-28
  addDocument(id: string, input: DocumentInput): Promise<Result>; // HU-29
  replaceDocument(id: string, documentId: string, file: { fileName: string; size: number }): Promise<Result>; // HU-29
  removeDocument(id: string, documentId: string): Promise<Result>; // HU-29
  addAdvance(id: string, input: AdvanceInput): Promise<Result<SalaryAdvance>>; // HU-30
  updateAdvance(id: string, advanceId: string, input: AdvanceInput): Promise<Result>; // HU-30
  cancelAdvance(id: string, advanceId: string): Promise<Result>; // HU-30
}

export interface PayrollService {
  list(filters: PayrollFilters): Promise<PayrollSummary[]>; // HU-14
  get(id: string): Promise<PayrollDetail | null>; // HU-14
  create(input: CreatePayrollInput): Promise<Result<Payroll>>; // HU-13 (el servidor calcula las líneas)
  editLine(payrollId: string, employeeId: string, input: { overtimeHours: number; extraDeduction: number; reason: string }): Promise<Result>; // HU-15
  close(payrollId: string): Promise<Result>; // cierre (requisito de HU-15)
  payslip(payrollId: string, employeeId: string): Promise<Payslip | null>; // colillas (alcance)
  listNovelties(filters: NoveltyFilters): Promise<Novelty[]>; // HU-16
  saveNovelty(input: NoveltyInput, id?: string): Promise<Result<Novelty>>; // HU-16
  cancelNovelty(id: string): Promise<Result>; // HU-16
  salaryView(employeeId: string, payrollId?: string): Promise<EmployeeSalaryView | null>; // HU-17
  updateSalaryData(employeeId: string, input: SalaryDataInput): Promise<Result>; // HU-18
  listRates(): Promise<GlobalRate[]>; // HU-19
  updateRate(id: string, input: RateInput): Promise<Result<GlobalRate>>; // HU-19
  calculateLiquidation(input: LiquidationInput): Promise<Result<LiquidationResult>>; // HU-20
  periodsForAdvances(): Promise<{ id: string; label: string }[]>; // HU-30
}

export interface CalendarService {
  month(year: number, month0: number): Promise<CalendarEvent[]>; // HU-45 a 48
}

export interface DashboardService {
  summary(): Promise<DashboardSummary>; // HU-49, 50, 51
  compareExpenses(mode: ComparisonMode, a: PeriodRef, b: PeriodRef): Promise<ExpenseComparison>; // reporte por categoría (HU-41 esc. 3, HU-38)
}

export type Services = {
  users: UsersService;
  roles: RolesService;
  audit: AuditService;
  expenses: ExpensesService;
  employees: EmployeesService;
  payroll: PayrollService;
  calendar: CalendarService;
  dashboard: DashboardService;
};
