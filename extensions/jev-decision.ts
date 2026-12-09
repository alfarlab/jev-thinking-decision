/**
 * Entry plugin Jev: command `/jev`, hook `input`, status bar, dan persistensi
 * mode per sesi di atas inti murni di `src/` (levels, config, decide).
 *
 * Hanya file ini yang berbicara dengan ExtensionAPI. Setiap handler bersifat
 * fail-open: tidak ada error yang boleh keluar, pesan tetap lewat, dan level
 * thinking tidak diubah bila keputusan tidak tersedia.
 */

import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  InputEvent,
  InputEventResult,
  SessionStartEvent,
} from "@earendil-works/pi-coding-agent";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai/models";

import { redactSecret, type ConfigResult } from "../src/config.ts";
import { configFilePath, generateConfigFile, resolveConfigFile } from "../src/config-file.ts";
import { decideBand, type DecideDeps } from "../src/decide.ts";
import { pickLevel, reasoningLevels } from "../src/levels.ts";

/** customType entri sesi yang menyimpan mode. */
const ENTRY_TYPE = "jev-decision";
/** Key status bar di footer. */
const STATUS_KEY = "jev";
/** Input lebih pendek dari ini tidak perlu ditanyakan ke model. */
const MIN_TEXT_CHARS = 8;

const COMMAND_DESCRIPTION = "Penentu thinking level otomatis: /jev on|off|status";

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

/**
 * Resolusi konfigurasi sekali per sesi dari `<agentDir>/jev-thinking-decision.json`.
 * File template dibuat lebih dulu bila belum ada, lalu isinya dibaca. Tidak ada
 * pembacaan environment sama sekali.
 */
async function resolveConfigOnce(): Promise<ConfigResult> {
  let result: ConfigResult;
  try {
    const path = configFilePath(getAgentDir());
    try {
      await generateConfigFile(path);
    } catch {
      // Pembuatan template bersifat best-effort: kegagalannya akan terlihat saat membaca.
    }
    result = await resolveConfigFile(path);
  } catch (error) {
    result = { ok: false, error: errorText(error) };
  }
  state.configResult = result;
  return result;
}

function describeTransport(): string {
  const result = state.configResult;
  if (!result) return "config belum diperiksa";
  if (!result.ok) return `config: ${result.error}`;
  return `systemone ${result.config.transport.model}`;
}

function statusLine(): string {
  return `Jev: ${state.enabled ? "on" : "off"} · ${describeTransport()}`;
}

function decideDeps(): DecideDeps {
  const deps: DecideDeps = {};
  if (typeof fetch === "function") deps.fetchImpl = fetch;
  return deps;
}

function parseCommand(args: string): "on" | "off" | "status" | null {
  const word = typeof args === "string" ? args.trim().toLowerCase() : "";
  return word === "on" || word === "off" || word === "status" ? word : null;
}

async function runCommand(pi: ExtensionAPI, args: string, ctx: ExtensionCommandContext): Promise<void> {
  try {
    if (!state.configResult) await resolveConfigOnce();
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

    const result = await resolveConfigOnce();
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

    const result = state.configResult ?? (await resolveConfigOnce());
    if (!result.ok) {
      noticeOnce(ctx, "config", `Jev: konfigurasi belum bisa dipakai — ${result.error}`, "warning");
      return CONTINUE_RESULT;
    }

    const band = await decideBand({ text, config: result.config }, decideDeps());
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
    setStatus(ctx, `Jev: ${band} → ${level}`);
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
