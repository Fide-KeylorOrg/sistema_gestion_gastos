import type { PermissionKey } from "@/features/access/types";

export type NavItem = { href: string; label: string; permission: PermissionKey };
export type NavGroup = { id: string; label: string; icon: string; items: NavItem[] };

/** Menú único del sistema (todas las pantallas lo usan, a diferencia de las pantallas sueltas de Stitch). */

/** Recorridos frecuentes, ordenados por importancia y frecuencia de uso. */
export const NAV_TOP: (NavItem & { icon: string })[] = [
  { href: "/", label: "Inicio", icon: "dashboard", permission: "dashboard.view" },
  { href: "/planilla", label: "Planillas", icon: "badge", permission: "payroll.view" },
  { href: "/planilla/novedades", label: "Horas y permisos", icon: "schedule", permission: "payroll.view" },
  { href: "/gastos", label: "Gastos", icon: "receipt_long", permission: "expenses.view" },
  { href: "/empleados", label: "Empleados", icon: "group", permission: "payroll.view" },
  { href: "/calendario", label: "Calendario", icon: "calendar_month", permission: "calendar.view" },
  { href: "/planilla/liquidacion", label: "Liquidación", icon: "calculate", permission: "payroll.view" },
];

/** Pantallas de configuración y uso poco frecuente: un solo grupo, plegado salvo que la ruta actual esté dentro. */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "configuracion",
    label: "Configuración",
    icon: "settings",
    items: [
      { href: "/planilla/cargas-sociales", label: "Cargas sociales", permission: "payroll.view" },
      { href: "/gastos/categorias", label: "Categorías", permission: "expenses.view" },
      { href: "/gastos/notificaciones", label: "Notificaciones", permission: "expenses.view" },
      { href: "/usuarios", label: "Usuarios", permission: "users.manage" },
      { href: "/usuarios/roles", label: "Roles y permisos", permission: "users.manage" },
      { href: "/usuarios/bitacora", label: "Bitácora", permission: "users.manage" },
    ],
  },
];

/** Ítem activo = el de href más largo que coincide con la ruta (evita marcar "Planillas" dentro de "Cargas sociales"). */
export function activeHref(pathname: string): string | null {
  const all = [...NAV_TOP, ...NAV_GROUPS.flatMap((g) => g.items)];
  const matches = all.filter((i) => (i.href === "/" ? pathname === "/" : pathname === i.href || pathname.startsWith(i.href + "/")));
  return matches.sort((a, b) => b.href.length - a.href.length)[0]?.href ?? null;
}
