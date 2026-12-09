/**
 * Entry plugin Jev: command `/jev`, hook `input`, status bar, dan persistensi
 * mode per sesi di atas inti murni di `src/` (levels, config, decide).
 *
 * Hanya file ini yang berbicara dengan ExtensionAPI. Setiap handler bersifat
 * fail-open: tidak ada error yang boleh keluar, pesan tetap lewat, dan level
 * thinking tidak diubah bila keputusan tidak tersedia.
 */

import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  InputEvent,
  InputEventResult,
  SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";

import { redactSecret, resolveConfig, type ConfigResult, type ProviderAuth } from "../src/config.ts";
import { decideBand, type DecideDeps } from "../src/decide.ts";
import { pickLevel, reasoningLevels } from "../src/levels.ts";

/** customType entri sesi yang menyimpan mode. */
const ENTRY_TYPE = "jev-decision";
/** Key status bar di footer. */
const STATUS_KEY = "jev";
/** Input lebih pendek dari ini tidak perlu ditanyakan ke model. */
const MIN_TEXT_CHARS = 8;

const COMMAND_DESCRIPTION = "Penentu thinking level otomatis: /jev on|off|status";

const CLASSIFIER_INSTRUCTIONS =
  "How demanding is the work requested in `prompt`? Pick one effort band.";
const CLASSIFIER_CRITERIA = {
  light: "A lookup, a single small edit, or a question with a short answer",
  standard: "A few reasoning steps, an ordinary fix, or a routine review",
  deep: "Hard debugging, cross-cutting design, or long analysis",
};

const CONTINUE_RESULT: InputEventResult = { action: "continue" };

type NoticeType = "info" | "warning" | "error";

interface PluginState {
  enabled: boolean;
  configResult: ConfigResult | null;
  /** Jenis masalah yang sudah diberitahukan pada sesi ini. */
  notices: Set<string>;
}

const state: PluginState = { enabled: false, configResult: null, notices: new Set() };

function errorText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return redactSecret(raw);
}

function notify(ctx: ExtensionContext, message: string, type: NoticeType = "info"): void {
  if (!ctx.hasUI) return;
  try {
    ctx.ui.notify(redactSecret(message), type);
  } catch {
    // Status bar dan notice bersifat hiasan: kegagalannya tidak boleh menggagalkan handler.
  }
}

/** Satu notice per sesi per jenis masalah. */
function noticeOnce(ctx: ExtensionContext, kind: string, message: string, type: NoticeType = "warning"): void {
  if (state.notices.has(kind)) return;
  state.notices.add(kind);
  notify(ctx, message, type);
}

function setStatus(ctx: ExtensionContext, text: string | undefined): void {
  if (!ctx.hasUI) return;
  try {
    ctx.ui.setStatus(STATUS_KEY, text === undefined ? undefined : redactSecret(text));
  } catch {
    // Lihat notify(): kegagalan UI tidak boleh mengubah alur.
  }
}

/** Mode dari entri `custom` terakhir dengan customType plugin pada cabang sesi. */
function readEnabled(ctx: ExtensionContext): boolean {
  const branch = ctx.sessionManager.getBranch();
  for (let index = branch.length - 1; index >= 0; index -= 1) {
    const entry = branch[index];
    if (!entry || entry.type !== "custom" || entry.customType !== ENTRY_TYPE) continue;
    const data = entry.data;
    if (typeof data === "object" && data !== null) {
      const enabled = (data as { enabled?: unknown }).enabled;
      if (typeof enabled === "boolean") return enabled;
    }
    return false;
  }
  return false;
}

interface AuthLike {
  auth?: { apiKey?: unknown; baseUrl?: unknown; headers?: unknown };
}

function readHeaders(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const headers: Record<string, string> = {};
  for (const [name, raw] of Object.entries(value as Record<string, unknown>)) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed.length > 0) headers[name] = trimmed;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

/** Bentuk AuthResult milik pi dipetakan ke ProviderAuth milik src/config.ts. */
function toProviderAuth(result: unknown): ProviderAuth | null {
  if (typeof result !== "object" || result === null) return null;
  const auth = (result as AuthLike).auth;
  if (typeof auth !== "object" || auth === null) return null;
  const mapped: ProviderAuth = {};
  if (typeof auth.baseUrl === "string" && auth.baseUrl.trim().length > 0) {
    mapped.baseUrl = auth.baseUrl.trim();
  }
  if (typeof auth.apiKey === "string" && auth.apiKey.trim().length > 0) {
    mapped.apiKey = auth.apiKey.trim();
  }
  const headers = readHeaders(auth.headers);
  if (headers) mapped.headers = headers;
  return mapped;
}

function envValue(name: string): string | undefined {
  const raw = process.env[name];
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Resolusi konfigurasi sekali per sesi. Kredensial provider dibaca lewat
 * ctx.modelRegistry, bukan dari disk atau jaringan oleh modul ini.
 */
async function resolveConfigOnce(ctx: ExtensionContext): Promise<ConfigResult> {
  const authCache = new Map<string, ProviderAuth | null>();
  const provider = envValue("JEV_PROVIDER");
  if (provider !== undefined) {
    let auth: ProviderAuth | null = null;
    try {
      auth = toProviderAuth(await ctx.modelRegistry.getProviderAuth(provider));
    } catch {
      auth = null;
    }
    authCache.set(provider, auth);
  }
  const result = resolveConfig(process.env, (name) => authCache.get(name) ?? null);
  state.configResult = result;
  return result;
}

function describeTransport(): string {
  const result = state.configResult;
  if (!result) return "config belum diperiksa";
  if (!result.ok) return `config: ${result.error}`;
  const transport = result.config.transport;
  return transport.kind === "classifier"
    ? `classifier ${transport.provider}/${transport.modelId}`
    : `chat ${transport.model}`;
}

function statusLine(): string {
  return `Jev: ${state.enabled ? "on" : "off"} · ${describeTransport()}`;
}

/** Pembungkus ctx.modelRegistry.classify untuk transport classifier. */
function classifierDep(ctx: ExtensionContext): NonNullable<DecideDeps["classify"]> {
  return async (input) => {
    const result = state.configResult;
    if (!result || !result.ok) return null;
    const transport = result.config.transport;
    if (transport.kind !== "classifier") return null;
    const model = ctx.modelRegistry.findOfType("classifier", transport.provider, transport.modelId);
    if (!model) {
      noticeOnce(
        ctx,
        "classifier-model",
        `Jev: model classifier ${transport.provider}/${transport.modelId} tidak ada di katalog.`,
      );
      return null;
    }
    return ctx.modelRegistry.classify(model, {
      state: { prompt: input.text },
      questions: {
        effort: {
          type: "choice",
          instructions: CLASSIFIER_INSTRUCTIONS,
          criteria: CLASSIFIER_CRITERIA,
        },
      },
    });
  };
}

function decideDeps(ctx: ExtensionContext): DecideDeps {
  const deps: DecideDeps = { classify: classifierDep(ctx) };
  if (typeof fetch === "function") deps.fetchImpl = fetch;
  return deps;
}

function parseCommand(args: string): "on" | "off" | "status" | null {
  const word = typeof args === "string" ? args.trim().toLowerCase() : "";
  return word === "on" || word === "off" || word === "status" ? word : null;
}

async function runCommand(pi: ExtensionAPI, args: string, ctx: ExtensionCommandContext): Promise<void> {
  try {
    if (!state.configResult) await resolveConfigOnce(ctx);
    const command = parseCommand(args);

    if (command === "on") {
      state.enabled = true;
      pi.appendEntry(ENTRY_TYPE, { enabled: true });
      setStatus(ctx, "Jev: on");
      notify(ctx, `Jev aktif · ${describeTransport()}`, "info");
      return;
    }

    if (command === "off") {
      state.enabled = false;
      pi.appendEntry(ENTRY_TYPE, { enabled: false });
      setStatus(ctx, undefined);
      notify(ctx, "Jev nonaktif.", "info");
      return;
    }

    if (command === "status") {
      notify(ctx, statusLine(), state.configResult?.ok ? "info" : "warning");
      return;
    }

    notify(ctx, "Pakai: /jev on | off | status", "warning");
  } catch (error) {
    notify(ctx, `Jev: ${errorText(error)}`, "error");
  }
}

async function onSessionStart(event: SessionStartEvent, ctx: ExtensionContext): Promise<void> {
  try {
    state.notices.clear();
    state.enabled = readEnabled(ctx);
    state.configResult = null;

    const result = await resolveConfigOnce(ctx);
    if (!result.ok) {
      setStatus(ctx, "Jev: config?");
      noticeOnce(ctx, "config", `Jev: konfigurasi belum bisa dipakai — ${result.error}`, "warning");
      return;
    }
    setStatus(ctx, state.enabled ? "Jev: on" : undefined);
  } catch (error) {
    setStatus(ctx, "Jev: config?");
    noticeOnce(ctx, "config", `Jev: konfigurasi gagal — ${errorText(error)}`, "warning");
  }
}

async function onInput(pi: ExtensionAPI, event: InputEvent, ctx: ExtensionContext): Promise<InputEventResult> {
  try {
    if (!state.enabled) return CONTINUE_RESULT;
    if (event.source === "extension") return CONTINUE_RESULT;

    const text = typeof event.text === "string" ? event.text : "";
    if (text.trimStart().startsWith("/")) return CONTINUE_RESULT;
    if (event.streamingBehavior !== undefined) return CONTINUE_RESULT;
    if (text.trim().length < MIN_TEXT_CHARS) return CONTINUE_RESULT;

    const levels = ctx.model ? reasoningLevels(getSupportedThinkingLevels(ctx.model)) : [];
    if (levels.length === 0) {
      setStatus(ctx, "Jev: no reasoning");
      noticeOnce(ctx, "no-reasoning", "Jev: model aktif tidak punya level reasoning, mode dilewati.", "warning");
      return CONTINUE_RESULT;
    }

    const result = state.configResult ?? (await resolveConfigOnce(ctx));
    if (!result.ok) {
      noticeOnce(ctx, "config", `Jev: konfigurasi belum bisa dipakai — ${result.error}`, "warning");
      return CONTINUE_RESULT;
    }

    const band = await decideBand({ text, config: result.config }, decideDeps(ctx));
    if (!band) {
      noticeOnce(ctx, "decide", "Jev: keputusan band tidak tersedia, level thinking tidak diubah.", "warning");
      return CONTINUE_RESULT;
    }

    const level = pickLevel(band, levels);
    if (!level) {
      noticeOnce(ctx, "decide", "Jev: tidak ada level reasoning yang cocok, level thinking tidak diubah.", "warning");
      return CONTINUE_RESULT;
    }

    if (level !== pi.getThinkingLevel()) {
      pi.setThinkingLevel(level as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
    }
    setStatus(ctx, `Jev → ${level}`);
    return CONTINUE_RESULT;
  } catch (error) {
    noticeOnce(ctx, "error", `Jev: ${errorText(error)}`, "error");
    return CONTINUE_RESULT;
  }
}

export default function jevDecision(pi: ExtensionAPI): void {
  pi.registerCommand("jev", {
    description: COMMAND_DESCRIPTION,
    handler: (args, ctx) => runCommand(pi, args, ctx),
  });

  pi.on("session_start", (event, ctx) => onSessionStart(event, ctx));

  pi.on("input", (event, ctx) => onInput(pi, event, ctx));
}
