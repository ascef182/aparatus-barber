import { describe, expect, test } from "vitest";
import { hasPermission, isAppRole, roles, statement, type AppRole } from "@/lib/auth/permissions";

/**
 * A política de permissões INTEIRA, escrita à mão como tabela: para cada
 * recurso e ação, quais papéis podem. É a decisão de produto, independente do
 * código. Se alguém muda lib/auth/permissions.ts, este teste falha e obriga a
 * mudar a tabela de propósito (e rever quem ganhou ou perdeu acesso).
 *
 * Fonte da intenção: os comentários de cada papel em lib/auth/permissions.ts
 * (dono: tudo; gerente: tudo menos gerenciar cobrança e excluir a organização;
 * profissional: só a própria agenda; recepção: agenda e clientes, sem
 * configurações, equipe nem cobrança).
 */

const ALL: AppRole[] = ["owner", "manager", "professional", "receptionist"];
const OWNER_MANAGER: AppRole[] = ["owner", "manager"];
const FRONT_DESK: AppRole[] = ["owner", "manager", "receptionist"];

const POLICY: Record<string, Record<string, AppRole[]>> = {
  booking: { create: FRONT_DESK, read: FRONT_DESK, read_own: ALL, update: ALL, cancel: ALL, refund: OWNER_MANAGER },
  service: { read: ALL, manage: OWNER_MANAGER },
  staff: { read: ALL, manage: OWNER_MANAGER },
  location: { read: ALL, manage: OWNER_MANAGER },
  customer: { read: ALL, manage: FRONT_DESK, export: OWNER_MANAGER },
  settings: { read: OWNER_MANAGER, manage: OWNER_MANAGER },
  billing: { read: OWNER_MANAGER, manage: ["owner"] },
  messages: { read: FRONT_DESK, reply: FRONT_DESK },
  // Recursos padrão do plugin de organização do better-auth.
  organization: { update: OWNER_MANAGER, delete: ["owner"] },
  member: { create: OWNER_MANAGER, update: OWNER_MANAGER, delete: OWNER_MANAGER },
  invitation: { create: OWNER_MANAGER, cancel: OWNER_MANAGER },
  team: { create: OWNER_MANAGER, update: OWNER_MANAGER, delete: OWNER_MANAGER },
  // Controle de acesso dinâmico do better-auth: o app só usa papéis fixos, então ninguém cria papel novo; ler as definições é padrão da biblioteca.
  ac: { create: OWNER_MANAGER, read: ALL, update: OWNER_MANAGER, delete: OWNER_MANAGER },
};

const cases = Object.entries(POLICY).flatMap(([resource, actions]) =>
  Object.entries(actions).flatMap(([action, allowed]) => ALL.map((role) => ({ role, resource, action, expected: allowed.includes(role) }))),
);

describe("matriz de permissões: cada papel, recurso e ação", () => {
  test.each(cases)("$role em $resource:$action => $expected", ({ role, resource, action, expected }) => {
    expect(hasPermission(role, { [resource]: [action] })).toBe(expected);
  });
});

describe("a tabela cobre exatamente o que o código define", () => {
  test("todo recurso e ação do statement tem entrada na tabela (permissão nova não passa despercebida)", () => {
    for (const [resource, actions] of Object.entries(statement)) {
      expect(Object.keys(POLICY), `recurso ${resource} sem entrada na tabela`).toContain(resource);
      expect(Object.keys(POLICY[resource]!).sort(), `ações de ${resource}`).toEqual([...actions].sort());
    }
  });

  test("a tabela não cita recurso ou ação que deixou de existir", () => {
    for (const [resource, actions] of Object.entries(POLICY)) {
      expect(Object.keys(statement), resource).toContain(resource);
      for (const action of Object.keys(actions)) {
        expect((statement as Record<string, readonly string[]>)[resource], `${resource}:${action}`).toContain(action);
      }
    }
  });
});

describe("combinações e casos de borda", () => {
  test("várias ações exigem TODAS (E, nunca OU)", () => {
    expect(hasPermission("receptionist", { booking: ["create", "cancel"] })).toBe(true);
    expect(hasPermission("professional", { booking: ["read_own", "cancel"] })).toBe(true);
    expect(hasPermission("professional", { booking: ["read_own", "create"] })).toBe(false); // uma permitida e uma negada
    expect(hasPermission("manager", { billing: ["read", "manage"] })).toBe(false);
  });

  test("vários recursos exigem TODOS", () => {
    expect(hasPermission("owner", { booking: ["create"], billing: ["manage"] })).toBe(true);
    expect(hasPermission("manager", { booking: ["create"], billing: ["manage"] })).toBe(false);
    expect(hasPermission("receptionist", { booking: ["create"], settings: ["read"] })).toBe(false);
  });

  test("papel desconhecido, vazio ou parecido com um papel real nega tudo, mesmo o que todos podem", () => {
    for (const role of ["hacker", "", "Owner", "OWNER", " owner", "owner ", "superadmin", "admin", "member", "constructor", "__proto__", "toString"]) {
      expect(hasPermission(role, { booking: ["read_own"] }), JSON.stringify(role)).toBe(false);
    }
  });

  test("isAppRole aceita só os quatro papéis do produto", () => {
    expect(ALL.every((role) => isAppRole(role))).toBe(true);
    expect(Object.keys(roles).sort()).toEqual([...ALL].sort());
    for (const role of ["hacker", "", "Owner", "admin", "constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(isAppRole(role), JSON.stringify(role)).toBe(false);
    }
  });
});
