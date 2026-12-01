import { expect, test } from "bun:test";
import { CODING_MODELS, KNOWN_MODELS } from "../src/constants.ts";
import orvix, { withSessionID } from "../src/index.ts";
import { fetchModelIDs, toModelConfig } from "../src/models.ts";

test("withSessionID adds the session and respects an existing one", () => {
  expect(withSessionID({ model: "glm-5.2" }, "s1")).toEqual({ model: "glm-5.2", session_id: "s1" });
  expect(withSessionID({ session_id: "mine" }, "s1")).toBeUndefined();
  expect(withSessionID({ model: "x" }, undefined)).toBeUndefined();
});

test("thinking uses omp's effort vocabulary without none", () => {
  const glm = toModelConfig("orvix/glm-5.2");
  expect(glm.id).toBe("glm-5.2");
  expect(glm.thinking).toEqual({ mode: "effort", efforts: ["minimal", "low", "medium", "high", "xhigh", "max"] });
  expect(toModelConfig("orvix/deepseek-v4-flash").thinking).toBeUndefined();
});

test("fetchModelIDs reads the OpenAI list shape", async () => {
  const fake = (async () => Response.json({ data: [{ id: "orvix/glm-5.2" }] })) as unknown as typeof fetch;
  expect(await fetchModelIDs("https://x/coding/v1", "k", fake)).toEqual(["orvix/glm-5.2"]);
});

test("fetchModelIDs drops non-chat models from the /v1 catalogue", async () => {
  const fake = (async () =>
    Response.json({ data: [{ id: "orvix/glm-5.2" }, { id: "orvix/flux-2-pro" }, { id: "text-embedding-3" }] })) as unknown as typeof fetch;
  expect(await fetchModelIDs("https://x/v1", "k", fake)).toEqual(["orvix/glm-5.2"]);
});

test("extension registers both providers and only touches its own requests", async () => {
  const providers: Record<string, any> = {};
  const handlers: Record<string, Function> = {};
  orvix({
    registerProvider: (name, config) => (providers[name] = config),
    on: (event, fn) => (handlers[event] = fn),
  });
  expect(Object.keys(providers)).toEqual(["orvix-coding", "orvix"]);
  expect(providers["orvix-coding"].baseUrl).toBe("https://api.orvix.id/coding/v1");
  expect(providers["orvix-coding"].apiKey).toBe("ORVIX_CODING_API_KEY");
  expect(providers["orvix-coding"].models.length).toBe(Object.keys(CODING_MODELS).length);
  expect((await providers["orvix-coding"].fetchDynamicModels(undefined)).length).toBe(Object.keys(CODING_MODELS).length);
  expect(providers.orvix.baseUrl).toBe("https://api.orvix.id/v1");
  expect(providers.orvix.apiKey).toBe("ORVIX_API_KEY");
  expect(providers.orvix.models.length).toBe(Object.keys(KNOWN_MODELS).length);

  const hook = handlers.before_provider_request!;
  const ctx = (p: string) => ({ model: { provider: p }, sessionManager: { getSessionId: () => "s1" } });
  expect(hook({ payload: { a: 1 } }, ctx("orvix-coding"))).toEqual({ a: 1, session_id: "s1" });
  expect(hook({ payload: { model: "glm-5.2" } }, ctx("orvix"))).toEqual({ model: "orvix/glm-5.2" });
  expect(hook({ payload: { model: "my-byok-model" } }, ctx("orvix"))).toBeUndefined();
  expect(hook({ payload: { a: 1 } }, ctx("openai"))).toBeUndefined();
});

test("names say which wallet pays, and Coding falls back to ORVIX_API_KEY", () => {
  expect(toModelConfig("orvix/glm-5.2").name).toBe("GLM 5.2 (Orvix Coding)");
  expect(toModelConfig("orvix/glm-5.2", "orvix").name).toBe("GLM 5.2 (Orvix)");
  expect(toModelConfig("orvix/qwen-3.9-max", "orvix").name).toBe("Qwen 3.9 Max (Orvix)");

  const saved = { coding: process.env.ORVIX_CODING_API_KEY, general: process.env.ORVIX_API_KEY };
  delete process.env.ORVIX_CODING_API_KEY;
  process.env.ORVIX_API_KEY = "k";
  try {
    const providers: Record<string, any> = {};
    orvix({ registerProvider: (name: string, config: any) => (providers[name] = config), on: () => {} } as any);
    expect(providers["orvix-coding"].apiKey).toBe("ORVIX_API_KEY");
    expect(providers.orvix.apiKey).toBe("ORVIX_API_KEY");
  } finally {
    if (saved.coding === undefined) delete process.env.ORVIX_CODING_API_KEY;
    else process.env.ORVIX_CODING_API_KEY = saved.coding;
    if (saved.general === undefined) delete process.env.ORVIX_API_KEY;
    else process.env.ORVIX_API_KEY = saved.general;
  }
});
