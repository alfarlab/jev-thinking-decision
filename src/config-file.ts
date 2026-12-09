/**
 * Semua pekerjaan filesystem untuk konfigurasi Jev: menentukan path, membuat
 * template saat file belum ada, dan membaca nilainya. Tidak ada env dan tidak
 * ada jaringan; resolusi nilai tetap di `src/config.ts`.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { CONFIG_FILE_NAME, resolveConfig, redactSecret, type ConfigResult } from "./config.ts";

export type ConfigFileResult =
  | { ok: true; values: Record<string, unknown> }
  | { ok: false; error: string };

/** Isi template: empat key tetap, semua kosong kecuali timeoutMs. */
const TEMPLATE_VALUES = {
  model: "",
  baseUrl: "",
  apiKey: "",
  timeoutMs: 3000,
} as const;

/** Path konfigurasi di dalam agentDir pi. */
export function configFilePath(agentDir: string): string {
  return join(agentDir, CONFIG_FILE_NAME);
}

/** Isi file template yang ditulis saat konfigurasi belum ada. */
export function renderConfigTemplate(): string {
  return `${JSON.stringify(TEMPLATE_VALUES, null, 2)}\n`;
}

/**
 * Menulis template bila file belum ada. Direktori induk dibuat lebih dulu.
 * File yang sudah ada tidak pernah ditimpa; nilai baliknya menandakan apakah
 * file benar-benar ditulis.
 */
export async function generateConfigFile(path: string): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  try {
    await writeFile(path, renderConfigTemplate(), { encoding: "utf8", flag: "wx" });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "EEXIST") return false;
    throw error;
  }
}

function readErrorMessage(error: unknown, path: string): string {
  const code = (error as NodeJS.ErrnoException)?.code;
  if (code === "ENOENT") return `File ${path} tidak ditemukan`;
  const detail = error instanceof Error ? error.message : String(error);
  return redactSecret(`File ${path} tidak bisa dibaca: ${detail}`);
}

/**
 * Membaca dan memparse file konfigurasi. Root harus objek JSON; array, null,
 * dan JSON yang rusak dianggap error yang menyebut path.
 */
export async function readConfigFile(path: string): Promise<ConfigFileResult> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    return { ok: false, error: readErrorMessage(error, path) };
  }

  let values: unknown;
  try {
    values = JSON.parse(raw);
  } catch {
    values = undefined;
  }
  if (typeof values !== "object" || values === null || Array.isArray(values)) {
    return { ok: false, error: `File ${path} bukan JSON yang valid` };
  }
  return { ok: true, values: values as Record<string, unknown> };
}

/** Baca file lalu resolve konfigurasinya; error baca diteruskan apa adanya. */
export async function resolveConfigFile(path: string): Promise<ConfigResult> {
  const read = await readConfigFile(path);
  if (!read.ok) return read;
  return resolveConfig(read.values, path);
}
