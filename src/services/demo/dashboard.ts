import { addDays, diffDays, formatMonthYear } from "@/lib/format";
import type { DashboardService } from "../contracts";
import type { DueRow } from "@/features/expenses/types";
import { dueStatus, DUE_SOON_DAYS } from "@/features/expenses/status";
import { lineTotals } from "@/features/payroll/types";
import type { ExpenseComparison, PeriodRef, UpcomingItem } from "@/features/dashboard/types";
import { activePayment, db, liveDues } from "./store";
import { DEMO_TODAY } from "./clock";

const rowOf = (due: (typeof db.dues)[number]): DueRow | null => {
  const expense = db.expenses.find((e) => e.id === due.expenseId && !e.deletedAt);
  if (!expense) return null;
  const payment = activePayment(due.id);
  return { due, payment, expense, categoryName: db.categories.find((c) => c.id === expense.categoryId)?.name ?? "—", status: dueStatus(due.dueDate, !!payment, DEMO_TODAY), daysToDue: diffDays(DEMO_TODAY, due.dueDate) };
};

const inPeriod = (date: string, mode: "MONTH" | "YEAR", p: PeriodRef) => +date.slice(0, 4) === p.year && (mode === "YEAR" || +date.slice(5, 7) - 1 === p.month);
const label = (mode: "MONTH" | "YEAR", p: PeriodRef) => (mode === "YEAR" ? String(p.year) : formatMonthYear(p.year, p.month));

export const demoDashboardService: DashboardService = {
  async summary() {
    const active = db.employees.filter((e) => e.active).length;
    const rows = liveDues().map(rowOf).filter((r): r is DueRow => !!r);
    const horizon = addDays(DEMO_TODAY, DUE_SOON_DAYS);
    const upcoming: UpcomingItem[] = rows
      .filter((r) => !r.payment && r.due.dueDate >= DEMO_TODAY && r.due.dueDate <= horizon)
      .map((row) => ({ kind: "EXPENSE" as const, row }));
    for (const p of db.payrolls.filter((x) => x.status === "DRAFT")) {
      const date = p.payDate;
      if (date >= DEMO_TODAY && date <= horizon) {
        const lines = db.lines[p.id] ?? [];
        upcoming.push({ kind: "PAYROLL", payrollId: p.id, date, label: `Planilla ${p.periodStart.split("-").reverse().join("/")} – ${p.periodEnd.split("-").reverse().join("/")}`, employeeCount: lines.length, total: lines.reduce((a, l) => a + lineTotals(l.items).net, 0) });
      }
    }
    const dateOf = (u: UpcomingItem) => (u.kind === "EXPENSE" ? u.row.due.dueDate : u.date);
    upcoming.sort((a, b) => dateOf(a).localeCompare(dateOf(b)));
    const monthUnpaid = rows.filter((r) => !r.payment && r.due.dueDate.startsWith(DEMO_TODAY.slice(0, 7)));
    return {
      monthPending: { count: monthUnpaid.length, amount: monthUnpaid.reduce((a, r) => a + r.due.estimatedAmount, 0) },
      activeEmployees: active,
      inactiveEmployees: db.employees.length - active,
      upcoming,
      overdue: rows.filter((r) => r.status === "OVERDUE").sort((a, b) => a.due.dueDate.localeCompare(b.due.dueDate)),
    };
  },

  async compareExpenses(mode, a, b) {
    const calc = (p: PeriodRef) => {
      const map = new Map<string, number>();
      for (const d of liveDues()) {
        const e = db.expenses.find((x) => x.id === d.expenseId && !x.deletedAt);
        if (!e || !inPeriod(d.dueDate, mode, p)) continue;
        const cat = db.categories.find((c) => c.id === e.categoryId)?.name ?? "—";
        map.set(cat, (map.get(cat) ?? 0) + (activePayment(d.id)?.amount ?? d.estimatedAmount));
      }
      return map;
    };
    const ma = calc(a);
    const mb = calc(b);
    const cats = [...new Set([...ma.keys(), ...mb.keys()])].sort();
    const total = (m: Map<string, number>) => [...m.values()].reduce((x, y) => x + y, 0);
    const res: ExpenseComparison = {
      labelA: label(mode, a), labelB: label(mode, b), totalA: total(ma), totalB: total(mb), difference: total(mb) - total(ma),
      byCategory: cats.map((category) => ({ category, a: ma.get(category) ?? 0, b: mb.get(category) ?? 0 })), emptyA: ma.size === 0, emptyB: mb.size === 0,
    };
    return res;
  },
};
