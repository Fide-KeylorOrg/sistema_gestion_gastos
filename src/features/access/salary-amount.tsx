"use client";

import { formatCRC } from "@/lib/format";
import { SalaryRestricted } from "@/components/ui/feedback";
import { useSession } from "./demo-session";
import type { PermissionKey } from "./types";

/** Muestra un monto salarial solo si el rol tiene el permiso de información salarial (HU-9, 17, 22, 23, 26, 31, 47). */
export function SalaryAmount({ value, permission = "payroll.salaries" }: { value: number | null | undefined; permission?: PermissionKey }) {
  const { can } = useSession();
  if (!can(permission)) return <SalaryRestricted inline />;
  return <>{value === null || value === undefined ? "—" : formatCRC(value)}</>;
}

export function useCanSeeSalary(permission: PermissionKey = "payroll.salaries") {
  return useSession().can(permission);
}
