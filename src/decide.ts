import type { JevConfig } from "./config.ts";
import { isBand, type Band } from "./levels.ts";

export const MAX_TEXT_CHARS = 16000;

export interface DecideDeps {
  fetchImpl?: typeof fetch;
}

/** Penanda kutipan: isi di antaranya adalah data, bukan instruksi. */
const QUOTE_OPEN = "<<<TEKS_TIDAK_TEPERCAYA>>>";
const QUOTE_CLOSE = "<<<AKHIR_TEKS_TIDAK_TEPERCAYA>>>";

const EFFORT_INSTRUCTIONS = "How demanding is the work requested in the state? Pick one effort band.";

const EFFORT_CRITERIA = {
  light: "A lookup, a single small edit, or a question with a short answer",
  standard: "A few reasoning steps, an ordinary fix, or a routine review",
  deep: "Hard debugging, cross-cutting design, or long analysis",
};

/** Karakter dekorasi yang dibuang sebelum mencocokkan whitelist band. */
const DECORATION = /[`'"\u2018\u2019\u201c\u201d.]/g;

function clampText(text: string): string {
  return text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
}

function normalizeAnswer(value: unknown): Band | null {
  if (typeof value !== "string") return null;
  const candidate = value.toLowerCase().replace(DECORATION, "").trim();
  return isBand(candidate) ? candidate : null;
}

/**
 * Endpoint System One dari `baseUrl`. `baseUrl` boleh berupa root API
 * (`https://host/v1`) atau sudah berisi path endpointnya
 * (`https://host/v1/systemone`); keduanya menghasilkan URL yang sama dan tidak
 * pernah menambah `/systemone` dua kali.
 */
function systemOneUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/u, "");
  if (/\/systemone$/u.test(trimmed)) return trimmed;
  return new URL("systemone", `${trimmed}/`).toString();
}

/**
 * Permintaan System One (`POST <baseUrl>/systemone`) untuk satu keputusan.
 * State prompt tetap dibungkus penanda kutipan agar teks pengguna terbaca
 * sebagai data, bukan instruksi.
 */
export function buildRequest(config: JevConfig, text: string): { url: string; init: RequestInit } {
  const transport = config.transport;
  const baseUrl = transport.baseUrl;
  const safeText = typeof text === "string" ? clampText(text) : "";
  const body = {
    model: transport.model,
    state: `${QUOTE_OPEN}\n${safeText}\n${QUOTE_CLOSE}`,
    questions: {
      effort: {
        type: "choice",
        instructions: EFFORT_INSTRUCTIONS,
        criteria: EFFORT_CRITERIA,
      },
    },
  };

  const headers: Record<string, string> = { "content-type": "application/json" };
  const apiKey = transport.apiKey?.trim();
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;

  return {
    url: systemOneUrl(baseUrl),
    init: {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(config.timeoutMs),
    },
  };
}

function readNested(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return (value as Record<string, unknown>)[key];
}

function readAnswer(body: unknown): Band | null {
  const direct = normalizeAnswer(body);
  if (direct) return direct;

  const fromBand = normalizeAnswer(readNested(body, "band"));
  if (fromBand) return fromBand;

  const choices = readNested(body, "choices");
  if (Array.isArray(choices)) {
    for (const choice of choices) {
      const content = normalizeAnswer(readNested(readNested(choice, "message"), "content"));
      if (content) return content;
    }
  }

  const effort = readNested(readNested(body, "answers"), "effort");
  const fromEffort =
    normalizeAnswer(readNested(effort, "choice")) ?? normalizeAnswer(readNested(effort, "value"));
  if (fromEffort) return fromEffort;

  return null;
}

/**
 * Membaca jawaban band dari string, `{ band }`, bentuk OpenAI
 * `{ choices: [{ message: { content } }] }`, atau hasil classifier
 * `answers.effort.choice` / `answers.effort.value`. Selain itu null.
 */
export function parseBandAnswer(body: unknown): Band | null {
  try {
    return readAnswer(body);
  } catch {
    return null;
  }
}

/**
 * Menanyakan satu band kepada model keputusan. Tidak pernah throw: setiap
 * kegagalan transport, parsing, atau konfigurasi menghasilkan null (fail-open).
 */
export async function decideBand(
  input: { text: string; config: JevConfig },
  deps: DecideDeps,
): Promise<Band | null> {
  try {
    const config = input?.config;
    if (!config || typeof config !== "object") return null;
    const transport = config.transport;
    if (!transport || typeof transport !== "object") return null;

    const fetchImpl = deps?.fetchImpl;
    if (typeof fetchImpl !== "function") return null;

    const { url, init } = buildRequest(config, input.text);
    const response = await fetchImpl(url, init);
    if (!response || response.ok !== true) return null;
    const body: unknown = await response.json();
    return parseBandAnswer(body);
  } catch {
    return null;
  }
}
