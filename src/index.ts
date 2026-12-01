import {
  CLIENT_HEADER,
  CLIENT_NAME,
  CLIENT_VERSION_HEADER,
  GENERAL_PROVIDER_ID,
  MODEL_PREFIX,
  PLUGIN_VERSION,
  PROVIDER_ID,
  ROUTES,
  credentialEnv,
  credentialEnvNames,
  fallbackModelIDs,
} from "./constants.ts";
import { fallbackModels, fetchModelIDs, localID, type OmpModelConfig, toModelConfig } from "./models.ts";

/** The slice of omp's `ExtensionAPI` this extension uses. */
export interface OmpExtensionAPI {
  registerProvider(name: string, config: Record<string, unknown>): void;
  on(
    event: "before_provider_request",
    handler: (
      event: { payload: unknown },
      ctx: { model?: { provider?: string }; sessionManager: { getSessionId(): string | undefined } },
    ) => unknown,
  ): void;
}

/**
 * Adds `session_id` to a chat payload so `/coding/v1` keeps route affinity and
 * the prompt cache. The API reads it only from the body. A payload that
 * already carries one is left alone.
 */
export function withSessionID(payload: unknown, sessionID: string | undefined): unknown {
  if (!sessionID || !payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  if (typeof record.session_id === "string" && record.session_id.trim()) return undefined;
  return { ...record, session_id: sessionID };
}

/**
 * Restores `orvix/` on a managed model sent to `/v1`, where the prefix selects
 * Orvix Credits. Ids the catalogue listed without it (BYOK) pass unchanged.
 */
export function withManagedPrefix(payload: unknown, managed: ReadonlySet<string>): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  if (typeof record.model !== "string" || !managed.has(record.model)) return undefined;
  return { ...record, model: `${MODEL_PREFIX}${record.model}` };
}

export default function orvix(pi: OmpExtensionAPI) {
  const managed = new Set(fallbackModelIDs(GENERAL_PROVIDER_ID));

  for (const route of ROUTES) {
    const baseUrl = process.env[route.baseUrlEnv] || route.baseUrl;
    const fallback = fallbackModels(route.id);

    pi.registerProvider(route.id, {
      baseUrl,
      // omp takes the variable name, not `$NAME` interpolation.
      apiKey: credentialEnv(route),
      api: "openai-completions",
      headers: {
        [CLIENT_HEADER]: CLIENT_NAME,
        [CLIENT_VERSION_HEADER]: PLUGIN_VERSION,
      },
      models: fallback,
      async fetchDynamicModels(apiKey: string | undefined): Promise<readonly OmpModelConfig[]> {
        const key = apiKey || credentialEnvNames(route).map((name) => process.env[name]).find(Boolean);
        if (!key) return fallback;
        try {
          const ids = await fetchModelIDs(baseUrl, key);
          if (ids.length === 0) return fallback;
          if (route.id === GENERAL_PROVIDER_ID) {
            managed.clear();
            for (const id of ids) if (id.startsWith(MODEL_PREFIX)) managed.add(localID(id));
          }
          return ids.map((id) => toModelConfig(id, route.id));
        } catch {
          return fallback;
        }
      },
    });
  }

  pi.on("before_provider_request", (event, ctx) => {
    if (ctx.model?.provider === PROVIDER_ID) {
      return withSessionID(event.payload, ctx.sessionManager.getSessionId());
    }
    if (ctx.model?.provider === GENERAL_PROVIDER_ID) {
      return withManagedPrefix(event.payload, managed);
    }
  });
}
