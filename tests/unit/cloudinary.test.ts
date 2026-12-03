import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { destroyCloudinaryImages, signCloudinaryParams } from "@/lib/cloudinary";

const env = process.env as Record<string, string | undefined>;
const KEYS = ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(() => {
  KEYS.forEach((key) => (saved[key] = env[key]));
  env.CLOUDINARY_CLOUD_NAME = "demo-cloud";
  env.CLOUDINARY_API_KEY = "key-123";
  env.CLOUDINARY_API_SECRET = "secret-xyz";
});
afterEach(() => {
  KEYS.forEach((key) => (saved[key] === undefined ? delete env[key] : (env[key] = saved[key])));
  vi.unstubAllGlobals();
});

describe("signCloudinaryParams", () => {
  test("a ordem em que os parâmetros chegam não muda a assinatura (são ordenados)", () => {
    expect(signCloudinaryParams({ timestamp: 1, public_id: "a" }, "s")).toBe(signCloudinaryParams({ public_id: "a", timestamp: 1 }, "s"));
  });
  test("muda quando muda um parâmetro ou o segredo", () => {
    const base = signCloudinaryParams({ public_id: "a", timestamp: 1 }, "s");
    expect(signCloudinaryParams({ public_id: "b", timestamp: 1 }, "s")).not.toBe(base);
    expect(signCloudinaryParams({ public_id: "a", timestamp: 2 }, "s")).not.toBe(base);
    expect(signCloudinaryParams({ public_id: "a", timestamp: 1 }, "outro")).not.toBe(base);
  });
  test("é o SHA-256 de 'chave=valor&...' mais o segredo, calculado de forma independente", async () => {
    const { createHash } = await import("node:crypto");
    const expected = createHash("sha256").update("public_id=a&timestamp=1s").digest("hex");
    expect(signCloudinaryParams({ timestamp: 1, public_id: "a" }, "s")).toBe(expected);
  });
});

describe("destroyCloudinaryImages", () => {
  const respond = (results: Array<{ status?: number; body?: unknown }>) => {
    const fetchMock = vi.fn(async () => {
      const next = results.shift() ?? { body: { result: "ok" } };
      return new Response(JSON.stringify(next.body ?? { result: "ok" }), { status: next.status ?? 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  test("sem imagens não chama a rede nem exige configuração", async () => {
    delete env.CLOUDINARY_API_SECRET;
    const fetchMock = respond([]);
    await expect(destroyCloudinaryImages([])).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("chama a API de destroy da conta certa, uma vez por imagem, com a assinatura dos parâmetros", async () => {
    const fetchMock = respond([{}, {}]);
    await destroyCloudinaryImages(["aparatus/o/bookings/b1/x", "aparatus/o/bookings/b1/y"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const calls = fetchMock.mock.calls as unknown as Array<[string, { method: string; body: FormData }]>;
    expect(calls[0]![0]).toBe("https://api.cloudinary.com/v1_1/demo-cloud/image/destroy");
    expect(calls[0]![1].method).toBe("POST");
    const form = calls[0]![1].body;
    expect(form.get("public_id")).toBe("aparatus/o/bookings/b1/x");
    expect(form.get("api_key")).toBe("key-123");
    expect(form.get("signature")).toBe(signCloudinaryParams({ public_id: "aparatus/o/bookings/b1/x", timestamp: Number(form.get("timestamp")) }, "secret-xyz"));
    expect((calls[1]![1].body as FormData).get("public_id")).toBe("aparatus/o/bookings/b1/y");
  });

  test("'not found' conta como sucesso (a imagem já não existe, e a chamada pode ser repetida)", async () => {
    respond([{ body: { result: "not found" } }]);
    await expect(destroyCloudinaryImages(["x"])).resolves.toBeUndefined();
  });

  test.each([
    ["erro HTTP", { status: 500, body: { error: { message: "boom" } } }, /HTTP 500/],
    ["resultado inesperado", { body: { result: "error" } }, /não apagou/],
    ["resposta sem resultado", { body: {} }, /não apagou/],
  ])("lança em %s: nunca finge que apagou", async (_name, response, pattern) => {
    respond([response]);
    await expect(destroyCloudinaryImages(["x"])).rejects.toThrow(pattern);
  });

  test("para na primeira falha, sem tentar as imagens seguintes", async () => {
    const fetchMock = respond([{ body: { result: "error" } }]);
    await expect(destroyCloudinaryImages(["a", "b", "c"])).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("sem configuração da Cloudinary lança, quando há imagem para apagar", async () => {
    delete env.CLOUDINARY_API_KEY;
    respond([]);
    await expect(destroyCloudinaryImages(["x"])).rejects.toThrow(/não configurado/);
  });
});

describe("destroyCloudinaryImages: timestamp e mensagens", () => {
  const respondWith = (body: unknown, status = 200) => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  test("o timestamp da assinatura é o instante atual em SEGUNDOS (a Cloudinary recusa milissegundos)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
    try {
      const fetchMock = respondWith({ result: "ok" });
      await destroyCloudinaryImages(["x"]);
      const form = (fetchMock.mock.calls as unknown as Array<[string, { body: FormData }]>)[0]![1].body;
      expect(form.get("timestamp")).toBe("1796904000");
    } finally {
      vi.useRealTimers();
    }
  });

  test("o erro diz qual resultado a Cloudinary devolveu, ou que veio sem resultado", async () => {
    respondWith({ result: "error" });
    await expect(destroyCloudinaryImages(["x"])).rejects.toThrow("Cloudinary não apagou a imagem (resultado: error).");
    respondWith({});
    await expect(destroyCloudinaryImages(["x"])).rejects.toThrow("Cloudinary não apagou a imagem (resultado: desconhecido).");
  });

  test("o erro de HTTP traz o código recebido", async () => {
    respondWith({}, 503);
    await expect(destroyCloudinaryImages(["x"])).rejects.toThrow("Cloudinary recusou apagar a imagem (HTTP 503).");
  });

  test("sem configuração o erro explica o que falta", async () => {
    delete env.CLOUDINARY_CLOUD_NAME;
    await expect(destroyCloudinaryImages(["x"])).rejects.toThrow("Cloudinary não configurado: não é possível apagar as imagens.");
  });
});
