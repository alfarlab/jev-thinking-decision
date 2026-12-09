export type DecideTransport = {
  kind: "systemone";
  baseUrl: string;
  apiKey?: string;
  model: string;
};

export interface JevConfig {
  transport: DecideTransport;
  timeoutMs: number;
}

export type ConfigResult = { ok: true; config: JevConfig } | { ok: false; error: string };

/** Nama file konfigurasi di dalam agentDir pi. */
export const CONFIG_FILE_NAME = "jev-thinking-decision.json";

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

/** Nilai JSON apa pun dipetakan ke string terisi, atau undefined. */
function nonEmpty(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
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

function resolveTimeout(values: Record<string, unknown>): number {
  const raw = nonEmpty(values.timeoutMs);
  if (raw === undefined) return DEFAULT_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_TIMEOUT_MS;
  const clamped = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, parsed));
  return Math.round(clamped);
}

/**
 * Membaca konfigurasi transport dari nilai JSON yang sudah diparse.
 * Fungsi ini murni: tidak membaca env, file, atau jaringan. `configPath`
 * hanya dipakai menyebut lokasi konfigurasi pada pesan error.
 */
export function resolveConfig(values: Record<string, unknown>, configPath: string): ConfigResult {
  const timeoutMs = resolveTimeout(values);
  const fail = (error: string): ConfigResult => ({ ok: false, error: redactSecret(error) });

  const model = nonEmpty(values.model);
  const rawBaseUrl = nonEmpty(values.baseUrl);
  const apiKey = nonEmpty(values.apiKey);

  if (rawBaseUrl === undefined) {
    return fail(`Konfigurasi Jev kosong: isi "baseUrl" dan "model" di ${configPath}`);
  }

  if (model === undefined) {
    return fail(`"model" wajib diisi bila "baseUrl" dipakai`);
  }

  const baseUrl = validateBaseUrl(rawBaseUrl);
  if (baseUrl === undefined) {
    return fail(`"baseUrl" wajib URL http atau https yang valid`);
  }

  const transport: DecideTransport = { kind: "systemone", baseUrl, model };
  if (apiKey) transport.apiKey = apiKey;
  return { ok: true, config: { transport, timeoutMs } };
}
