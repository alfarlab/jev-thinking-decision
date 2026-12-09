export type DecideTransport =
  | { kind: "classifier"; provider: string; modelId: string }
  | {
      kind: "chat";
      baseUrl: string;
      apiKey?: string;
      model: string;
      headers?: Record<string, string>;
    };

export interface JevConfig {
  transport: DecideTransport;
  timeoutMs: number;
}

export type ConfigResult = { ok: true; config: JevConfig } | { ok: false; error: string };

export interface ProviderAuth {
  baseUrl?: string;
  apiKey?: string;
  headers?: Record<string, string>;
}

type ChatTransport = Extract<DecideTransport, { kind: "chat" }>;

const DEFAULT_TIMEOUT_MS = 3000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 15000;

const SECRET_PATTERN = /(sk|key|tok)[-_][A-Za-z0-9_-]{6,}/gi;

/**
 * Menyamarkan nilai yang berbentuk API key. Teks lain dibiarkan apa adanya.
 */
export function redactSecret(text: string): string {
  return text.replace(SECRET_PATTERN, "$1-***");
}

function readVar(env: Record<string, string | undefined>, name: string): string | undefined {
  const raw = env[name];
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const cleaned: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const name = nonEmpty(key);
    const headerValue = nonEmpty(value);
    if (name && headerValue) cleaned[name] = headerValue;
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function validateBaseUrl(raw: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed.length > 0 ? trimmed : undefined;
}

function resolveTimeout(env: Record<string, string | undefined>): number {
  const raw = readVar(env, "JEV_TIMEOUT_MS");
  if (raw === undefined) return DEFAULT_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_TIMEOUT_MS;
  const clamped = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, parsed));
  return Math.round(clamped);
}

function classifierFrom(raw: string): DecideTransport | string {
  const slash = raw.indexOf("/");
  if (slash < 0) {
    return "JEV_CLASSIFIER harus berformat \"provider/modelId\"";
  }
  const provider = raw.slice(0, slash).trim();
  const modelId = raw.slice(slash + 1).trim();
  if (!provider || !modelId) {
    return "JEV_CLASSIFIER tidak valid: provider dan modelId wajib tidak kosong";
  }
  return { kind: "classifier", provider, modelId };
}

function chatTransport(
  baseUrl: string,
  model: string,
  apiKey: string | undefined,
  headers: Record<string, string> | undefined,
): DecideTransport {
  const transport: ChatTransport = { kind: "chat", baseUrl, model };
  if (apiKey) transport.apiKey = apiKey;
  if (headers) transport.headers = headers;
  return transport;
}

/**
 * Membaca konfigurasi transport dari env dan kredensial provider.
 * Argumen diinjeksi penuh: tidak membaca proses env, file, atau jaringan.
 */
export function resolveConfig(
  env: Record<string, string | undefined>,
  readProviderAuth: (provider: string) => ProviderAuth | null,
): ConfigResult {
  const timeoutMs = resolveTimeout(env);
  const fail = (error: string): ConfigResult => ({ ok: false, error: redactSecret(error) });

  const classifier = readVar(env, "JEV_CLASSIFIER");
  const provider = readVar(env, "JEV_PROVIDER");
  const model = readVar(env, "JEV_MODEL");
  const baseUrlVar = readVar(env, "JEV_BASE_URL");
  const apiKeyVar = readVar(env, "JEV_API_KEY");

  if (classifier !== undefined) {
    const transport = classifierFrom(classifier);
    if (typeof transport === "string") return fail(transport);
    return { ok: true, config: { transport, timeoutMs } };
  }

  if (provider !== undefined) {
    if (model === undefined) return fail("JEV_MODEL wajib diisi bila JEV_PROVIDER dipakai");
    const auth = readProviderAuth(provider);
    const rawBaseUrl = nonEmpty(auth?.baseUrl);
    if (rawBaseUrl === undefined) {
      return fail("JEV_PROVIDER tidak punya baseUrl pada kredensial provider");
    }
    const baseUrl = validateBaseUrl(rawBaseUrl);
    if (baseUrl === undefined) {
      return fail("baseUrl provider JEV_PROVIDER wajib URL http atau https yang valid");
    }
    const transport = chatTransport(
      baseUrl,
      model,
      nonEmpty(auth?.apiKey),
      cleanHeaders(auth?.headers),
    );
    return { ok: true, config: { transport, timeoutMs } };
  }

  if (baseUrlVar !== undefined) {
    if (model === undefined) return fail("JEV_MODEL wajib diisi bila JEV_BASE_URL dipakai");
    const baseUrl = validateBaseUrl(baseUrlVar);
    if (baseUrl === undefined) {
      return fail("JEV_BASE_URL wajib URL http atau https yang valid");
    }
    return {
      ok: true,
      config: { transport: chatTransport(baseUrl, model, apiKeyVar, undefined), timeoutMs },
    };
  }

  return fail(
    "Konfigurasi Jev kosong: isi JEV_CLASSIFIER, atau JEV_PROVIDER + JEV_MODEL, atau JEV_BASE_URL + JEV_MODEL",
  );
}
