import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

/**
 * Statements de permissão por recurso do domínio, mesclados aos statements
 * padrão do plugin organization (member/invitation/organization).
 * Ver plano de reestruturação, seção 5 (RBAC).
 */
export const statement = {
  ...defaultStatements,
  // refund: decidir o destino de dinheiro do cliente (ex.: sinal retido em
  // cancelamento tardio). Só owner/manager, nunca recepção/profissional.
  booking: ["create", "read", "read_own", "update", "cancel", "refund"],
  service: ["read", "manage"],
  staff: ["read", "manage"],
  location: ["read", "manage"],
  customer: ["read", "manage", "export"],
  settings: ["read", "manage"],
  billing: ["read", "manage"],
  messages: ["read", "reply"],
} as const;

export const ac = createAccessControl(statement);

/** Dono da barbearia: tudo, incluindo billing e exclusão da organização. */
export const owner = ac.newRole({
  ...ownerAc.statements,
  booking: ["create", "read", "read_own", "update", "cancel", "refund"],
  service: ["read", "manage"],
  staff: ["read", "manage"],
  location: ["read", "manage"],
  customer: ["read", "manage", "export"],
  settings: ["read", "manage"],
  billing: ["read", "manage"],
  messages: ["read", "reply"],
});

/** Gestão operacional: tudo exceto billing e exclusão da organização. */
export const manager = ac.newRole({
  ...adminAc.statements,
  booking: ["create", "read", "read_own", "update", "cancel", "refund"],
  service: ["read", "manage"],
  staff: ["read", "manage"],
  location: ["read", "manage"],
  customer: ["read", "manage", "export"],
  settings: ["read", "manage"],
  billing: ["read"],
  messages: ["read", "reply"],
});

/** Profissional: vê e gerencia apenas a própria agenda. */
export const professional = ac.newRole({
  ...memberAc.statements,
  booking: ["read_own", "update", "cancel"],
  service: ["read"],
  staff: ["read"],
  location: ["read"],
  customer: ["read"],
});

/** Recepção: agenda de todos e clientes, sem settings/billing/staff. */
export const receptionist = ac.newRole({
  ...memberAc.statements,
  booking: ["create", "read", "read_own", "update", "cancel"],
  service: ["read"],
  staff: ["read"],
  location: ["read"],
  customer: ["read", "manage"],
  messages: ["read", "reply"],
});

export const roles = { owner, manager, professional, receptionist };

export type AppRole = keyof typeof roles;

type Statements = typeof statement;
export type PermissionCheck = {
  [K in keyof Statements]?: Statements[K][number][];
};

export function isAppRole(role: string): role is AppRole {
  // Object.hasOwn, não `in`: `in` também enxerga o que o objeto herda ("constructor", "toString", "__proto__").
  return Object.hasOwn(roles, role);
}

export function hasPermission(role: string, check: PermissionCheck): boolean {
  if (!isAppRole(role)) return false;
  // Os roles são tipos genéricos distintos; a união não é chamável — usamos a
  // assinatura estrutural comum do authorize.
  const roleAc = roles[role] as unknown as {
    authorize: (check: PermissionCheck) => { success: boolean };
  };
  return roleAc.authorize(check).success;
}
