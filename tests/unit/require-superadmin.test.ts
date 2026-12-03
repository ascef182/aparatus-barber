import { afterEach, describe, expect, test, vi } from "vitest";

/**
 * app/superadmin/_lib/require-superadmin.ts é a única guarda do /superadmin
 * e tinha zero cobertura de teste (confirmado por grep em todo tests/) --
 * diferente de action-rbac.test.ts/mfa-enforcement.test.ts, que evitam
 * mockar next/headers por já cobrirem a MESMA lógica de autorização via uma
 * função pura separada (hasPermission/getMembership), aqui a checagem
 * inteira vive dentro desta única função -- não existe um primitivo
 * separado pra exercitar sem mockar next/headers e next/navigation. É a
 * única exceção deliberada a essa convenção, só por não haver outra forma
 * de cobrir isto.
 */
const getSession = vi.fn();
const redirectMock = vi.fn((url: string) => {
  throw Object.assign(new Error(`NEXT_REDIRECT:${url}`), { digest: `NEXT_REDIRECT;${url}` });
});

vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("next/navigation", () => ({ redirect: redirectMock }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));

afterEach(() => {
  getSession.mockReset();
  redirectMock.mockClear();
});

describe("requireSuperadmin", () => {
  test("sem sessão, redireciona pra home e não retorna", async () => {
    getSession.mockResolvedValue(null);
    const { requireSuperadmin } = await import("@/app/superadmin/_lib/require-superadmin");

    await expect(requireSuperadmin()).rejects.toThrow("NEXT_REDIRECT:/");
    expect(redirectMock).toHaveBeenCalledWith("/");
  });

  test("usuário autenticado sem role superadmin é redirecionado pra home", async () => {
    getSession.mockResolvedValue({ user: { role: "owner" }, session: {} });
    const { requireSuperadmin } = await import("@/app/superadmin/_lib/require-superadmin");

    await expect(requireSuperadmin()).rejects.toThrow("NEXT_REDIRECT:/");
    expect(redirectMock).toHaveBeenCalledWith("/");
  });

  test("usuário com role superadmin passa sem redirecionar e recebe a sessão", async () => {
    const session = { user: { role: "superadmin" }, session: { id: "s1" } };
    getSession.mockResolvedValue(session);
    const { requireSuperadmin } = await import("@/app/superadmin/_lib/require-superadmin");

    await expect(requireSuperadmin()).resolves.toEqual(session);
    expect(redirectMock).not.toHaveBeenCalled();
  });
});
