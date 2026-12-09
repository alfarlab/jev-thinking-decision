import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import jevDecision from "../extensions/jev-decision.ts";

/**
 * Hermetic harness: objek pi/ctx palsu yang merekam setiap panggilan, agentDir
 * sementara lewat PI_CODING_AGENT_DIR, dan fetch palsu. Tidak ada model nyata,
 * jaringan, atau pembacaan ~/.pi/agent.
 */

type AnyHandler = (event: any, ctx: any) => any;

interface BranchEntry {
  type: "custom";
  customType: string;
  data?: unknown;
}

interface FetchCall {
  url: string;
  init: RequestInit;
}

interface HarnessOptions {
  model?: unknown;
  thinkingLevel?: string;
  branch?: BranchEntry[];
  hasUI?: boolean;
  selfDestructLevel?: boolean;
  /** null berarti file konfigurasi dibiarkan tidak ada (template dibuat plugin). */
  configValues?: Record<string, unknown> | null;
  /** Isi file mentah, dipakai untuk kasus JSON rusak. */
  configText?: string;
  /** true berarti file yang sudah ada dibiarkan apa adanya. */
  preserveConfig?: boolean;
  fetchAnswer?: string;
  fetchError?: Error;
}

interface Harness {
  notifications: Array<{ message: string; type?: string }>;
  statuses: Array<{ key: string; text: string | undefined }>;
  entries: Array<{ customType: string; data?: unknown }>;
  setLevelCalls: string[];
  fetchCalls: FetchCall[];
  commands: Map<string, { description?: string; handler: (args: string, ctx: any) => Promise<void> }>;
  handlers: Map<string, AnyHandler>;
  thinkingLevel(): string;
  dispatch(event: string, payload?: Record<string, unknown>): Promise<unknown>;
  input(overrides?: Record<string, unknown>): Promise<unknown>;
  command(args: string): Promise<void>;
}

const REASONING_MODEL = { id: "reasoner", provider: "test", reasoning: true };
const NON_REASONING_MODEL = { id: "plain", provider: "test", reasoning: false };
const SECRET = "sk-live-SECRETVALUE12345";
const LONG_TEXT = "tolong rancang migrasi database untuk layanan ini";
const CONFIG_FILE = "jev-thinking-decision.json";

const VALID_CONFIG = {
  model: "oc/jev-1.13-free",
  baseUrl: "https://router.example.test/v1",
  apiKey: "",
  timeoutMs: 3000,
};

const TEMPLATE = `{
  "model": "",
  "baseUrl": "",
  "apiKey": "",
  "timeoutMs": 3000
}
`;

const ENABLED_BRANCH: BranchEntry[] = [
  { type: "custom", customType: "jev-decision", data: { enabled: true } },
];

function entry(enabled: boolean): BranchEntry {
  return { type: "custom", customType: "jev-decision", data: { enabled } };
}

const savedAgentDir = process.env.PI_CODING_AGENT_DIR;
const savedFetch = globalThis.fetch;
const savedEnv = {
  JEV_CLASSIFIER: process.env.JEV_CLASSIFIER,
  JEV_PROVIDER: process.env.JEV_PROVIDER,
  JEV_MODEL: process.env.JEV_MODEL,
  JEV_BASE_URL: process.env.JEV_BASE_URL,
  JEV_API_KEY: process.env.JEV_API_KEY,
  JEV_TIMEOUT_MS: process.env.JEV_TIMEOUT_MS,
};

let agentDir = "";

function configPath(): string {
  return join(agentDir, CONFIG_FILE);
}

async function writeConfig(text: string): Promise<void> {
  await writeFile(configPath(), text, "utf8");
}

beforeEach(async () => {
  agentDir = await mkdtemp(join(tmpdir(), "jev-plugin-"));
  process.env.PI_CODING_AGENT_DIR = agentDir;
  for (const name of Object.keys(savedEnv)) delete process.env[name];
});

afterEach(async () => {
  await rm(agentDir, { recursive: true, force: true });
});

afterAll(() => {
  globalThis.fetch = savedFetch;
  if (savedAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = savedAgentDir;
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

/** Jawaban System One: band ada di `answers.effort.choice`. */
function systemOneResponse(choice: string): Response {
  return new Response(
    JSON.stringify({
      answers: {
        effort: {
          type: "choice",
          choice,
          probabilities: { light: 0, standard: 0, deep: 0 },
          confidence: 0.9,
        },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

async function start(options: HarnessOptions = {}): Promise<Harness> {
  const notifications: Array<{ message: string; type?: string }> = [];
  const statuses: Array<{ key: string; text: string | undefined }> = [];
  const entries: Array<{ customType: string; data?: unknown }> = [];
  const setLevelCalls: string[] = [];
  const fetchCalls: FetchCall[] = [];
  const commands = new Map<
    string,
    { description?: string; handler: (args: string, ctx: any) => Promise<void> }
  >();
  const handlers = new Map<string, AnyHandler>();
  const level = { value: options.thinkingLevel ?? "low" };
  const branch = options.branch ?? [];

  if (options.configText !== undefined) await writeConfig(options.configText);
  else if (options.preserveConfig !== true && options.configValues !== null) {
    await writeConfig(`${JSON.stringify(options.configValues ?? VALID_CONFIG, null, 2)}\n`);
  }

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({ url: String(input), init: init ?? {} });
    if (options.fetchError) throw options.fetchError;
    return systemOneResponse(options.fetchAnswer ?? "deep");
  }) as unknown as typeof fetch;

  const ctx = {
    hasUI: options.hasUI ?? true,
    model: options.model ?? REASONING_MODEL,
    cwd: "/tmp/jev",
    ui: {
      notify(message: string, type?: string) {
        notifications.push({ message, type });
      },
      setStatus(key: string, text: string | undefined) {
        statuses.push({ key, text });
      },
    },
    sessionManager: { getBranch: () => branch },
  };

  const pi = {
    registerCommand(name: string, command: any) {
      commands.set(name, command);
    },
    on(event: string, handler: AnyHandler) {
      handlers.set(event, handler);
      return () => {};
    },
    appendEntry(customType: string, data?: unknown) {
      entries.push({ customType, data });
    },
    getThinkingLevel() {
      if (options.selfDestructLevel) throw new Error(`level tidak terbaca ${SECRET}`);
      return level.value;
    },
    setThinkingLevel(next: string) {
      setLevelCalls.push(next);
      level.value = next;
    },
  };

  jevDecision(pi as unknown as Parameters<typeof jevDecision>[0]);

  const harness: Harness = {
    notifications,
    statuses,
    entries,
    setLevelCalls,
    fetchCalls,
    commands,
    handlers,
    thinkingLevel: () => level.value,
    dispatch(event, payload = {}) {
      const handler = handlers.get(event);
      if (!handler) throw new Error(`handler ${event} tidak terdaftar`);
      return Promise.resolve(handler({ type: event, ...payload }, ctx));
    },
    input(overrides = {}) {
      return harness.dispatch("input", { source: "interactive", text: "", ...overrides });
    },
    async command(args) {
      const command = commands.get("jev");
      if (!command) throw new Error("command jev tidak terdaftar");
      await command.handler(args, ctx);
    },
  };

  await harness.dispatch("session_start", { reason: "startup" });
  return harness;
}

/** Hook input tidak pernah mengubah teks atau menelan pesan. */
function expectContinue(result: unknown): void {
  expect(result).toEqual({ action: "continue" });
}

function noLevelChange(harness: Harness): void {
  expect(harness.setLevelCalls).toHaveLength(0);
}

describe("extensions/jev-decision.ts", () => {
  test("mode off: input tetap lewat, tanpa permintaan model dan tanpa setThinkingLevel", async () => {
    const harness = await start();

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);
    expect(harness.statuses.filter((status) => status.text !== undefined)).toHaveLength(0);
  });

  test("slash command dilewati", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: "  /commit  semua perubahan ini" }));
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);
  });

  test("input dari extension lain dilewati", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: LONG_TEXT, source: "extension" }));
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);
  });

  test("input yang sedang streaming (steer/followUp) dilewati", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: LONG_TEXT, streamingBehavior: "steer" }));
    expectContinue(await harness.input({ text: LONG_TEXT, streamingBehavior: "followUp" }));
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);
  });

  test("teks di bawah 8 karakter dilewati, tepat 8 karakter diproses", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    for (const text of ["halo", "   ok   ", "1234567", "  a\n"]) {
      expectContinue(await harness.input({ text }));
    }
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);

    expectContinue(await harness.input({ text: "12345678" }));
    expect(harness.fetchCalls).toHaveLength(1);
  });

  test("permintaan model memakai protokol System One ke /systemone", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.fetchCalls).toHaveLength(1);
    const call = harness.fetchCalls[0];
    if (!call) throw new Error("fetch tidak dipanggil");
    expect(call.url).toBe("https://router.example.test/v1/systemone");
    expect(call.init.method).toBe("POST");
    const body = JSON.parse(String(call.init.body)) as { model: string; questions: unknown };
    expect(body.model).toBe("oc/jev-1.13-free");
    expect(body.questions).toBeDefined();
    expect("messages" in body).toBe(false);
  });

  test("apiKey dari file dipakai sebagai bearer tanpa bocor ke notice", async () => {
    const harness = await start({
      branch: ENABLED_BRANCH,
      configValues: { ...VALID_CONFIG, apiKey: SECRET },
      fetchAnswer: "light",
    });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    const headers = new Headers(harness.fetchCalls[0]?.init.headers);
    expect(headers.get("authorization")).toBe(`Bearer ${SECRET}`);
    expect(JSON.stringify(harness.notifications)).not.toContain(SECRET);
  });

  test("kegagalan fetch: satu notice, level tidak diubah, tanpa rahasia", async () => {
    const harness = await start({
      branch: ENABLED_BRANCH,
      fetchError: new Error(`transport mati ${SECRET}`),
    });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    // Transport gagal ditangani decide.ts sebagai null, jadi yang tampil notice band.
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0]?.type).toBe("warning");
    expect(harness.notifications[0]?.message).not.toContain("SECRETVALUE12345");
    noLevelChange(harness);

    // Masalah yang sama pada sesi yang sama tidak diulang.
    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.notifications).toHaveLength(1);
    noLevelChange(harness);
  });

  test("level sama dengan level sekarang: status saja, tanpa setThinkingLevel", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, thinkingLevel: "high" });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.fetchCalls).toHaveLength(1);
    noLevelChange(harness);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: deep → high" });
  });

  test("level beda: setThinkingLevel dipanggil sekali dengan level pilihan band", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, thinkingLevel: "low" });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.setLevelCalls).toEqual(["high"]);
    expect(harness.thinkingLevel()).toBe("high");
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: deep → high" });
  });

  test("model non-reasoning: status 'Jev: no reasoning', satu notice, tanpa panggilan model", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, model: NON_REASONING_MODEL });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.statuses).toContainEqual({ key: "jev", text: "Jev: no reasoning" });
    expect(harness.notifications).toHaveLength(1);
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.notifications).toHaveLength(1);
    noLevelChange(harness);
  });

  test("session_start memulihkan mode dari entri custom terakhir pada cabang", async () => {
    const onHarness = await start({ branch: [entry(false), entry(true)] });
    await onHarness.command("status");
    expect(onHarness.notifications.at(-1)?.message).toContain("Jev: on");
    expectContinue(await onHarness.input({ text: LONG_TEXT }));
    expect(onHarness.fetchCalls).toHaveLength(1);

    const offHarness = await start({ branch: [entry(true), entry(false)] });
    await offHarness.command("status");
    expect(offHarness.notifications.at(-1)?.message).toContain("Jev: off");
    expectContinue(await offHarness.input({ text: LONG_TEXT }));
    expect(offHarness.fetchCalls).toHaveLength(0);
    noLevelChange(offHarness);
  });

  test("file konfigurasi belum ada: template dibuat, notice menyebut path, plugin tetap hidup", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, configValues: null });

    expect(await readFile(configPath(), "utf8")).toBe(TEMPLATE);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: config?" });
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0]?.type).toBe("warning");
    expect(harness.notifications[0]?.message).toContain("Konfigurasi Jev kosong");
    expect(harness.notifications[0]?.message).toContain(configPath());

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.fetchCalls).toHaveLength(0);
    noLevelChange(harness);
    expect(harness.notifications).toHaveLength(1);

    await harness.command("on");
    expect(harness.entries).toEqual([{ customType: "jev-decision", data: { enabled: true } }]);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: on" });
  });

  test("file konfigurasi yang sudah ada tidak ditimpa saat sesi dimulai", async () => {
    const custom = `${JSON.stringify({ ...VALID_CONFIG, model: "model-tetap" }, null, 2)}\n`;
    await writeConfig(custom);

    const harness = await start({ branch: ENABLED_BRANCH, preserveConfig: true });
    expect(await readFile(configPath(), "utf8")).toBe(custom);
    expect(harness.notifications).toHaveLength(0);
  });

  test("JSON rusak: notice menyebut path dan bukan JSON yang valid", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, configText: "{bukan json" });

    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: config?" });
    expect(harness.notifications[0]?.message).toContain("bukan JSON yang valid");
    expect(harness.notifications[0]?.message).toContain(configPath());
    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.fetchCalls).toHaveLength(0);
  });

  test("baseUrl invalid di file: notice menyebut baseUrl", async () => {
    const harness = await start({
      branch: ENABLED_BRANCH,
      configValues: { ...VALID_CONFIG, baseUrl: "bukan-url" },
    });

    expect(harness.notifications[0]?.message).toContain('"baseUrl"');
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: config?" });
    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.fetchCalls).toHaveLength(0);
  });

  test("variabel environment JEV_* tidak lagi dipakai", async () => {
    process.env.JEV_BASE_URL = "https://ignored.example.test/v1";
    process.env.JEV_MODEL = "model-env";
    process.env.JEV_API_KEY = SECRET;
    process.env.JEV_CLASSIFIER = "typesafe/jev-latest";

    const harness = await start({ branch: ENABLED_BRANCH, configValues: null });
    // File template kosong tetap kosong: env tidak mengisi apa pun.
    expect(await readFile(configPath(), "utf8")).toBe(TEMPLATE);
    expect(harness.notifications[0]?.message).toContain("Konfigurasi Jev kosong");

    const valid = await start({ branch: ENABLED_BRANCH });
    expectContinue(await valid.input({ text: LONG_TEXT }));
    expect(valid.fetchCalls[0]?.url).toBe("https://router.example.test/v1/systemone");
    const headers = new Headers(valid.fetchCalls[0]?.init.headers);
    expect(headers.get("authorization")).toBeNull();
  });

  test("command /jev on, status, off, dan argumen tak dikenal", async () => {
    const harness = await start();
    expect([...harness.handlers.keys()].sort()).toEqual(["input", "session_start"]);

    await harness.command("on");
    expect(harness.entries).toEqual([{ customType: "jev-decision", data: { enabled: true } }]);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: on" });

    await harness.command("status");
    expect(harness.notifications.at(-1)?.message).toBe(
      "Jev: on · systemone oc/jev-1.13-free",
    );

    await harness.command("off");
    expect(harness.entries).toEqual([
      { customType: "jev-decision", data: { enabled: true } },
      { customType: "jev-decision", data: { enabled: false } },
    ]);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: undefined });
    expectContinue(await harness.input({ text: LONG_TEXT }));
    noLevelChange(harness);

    await harness.command("bogus");
    expect(harness.notifications.at(-1)?.message).toBe("Pakai: /jev on | off | status");
  });

  test("error tak terduga tidak lolos keluar, di-redact, dan hanya satu notice", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, selfDestructLevel: true });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0]?.type).toBe("error");
    expect(harness.notifications[0]?.message).toContain("sk-***");
    expect(harness.notifications[0]?.message).not.toContain("SECRETVALUE12345");
    noLevelChange(harness);

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.notifications).toHaveLength(1);
  });

  test("hasUI false: level tetap diterapkan tanpa menyentuh ctx.ui", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, hasUI: false, thinkingLevel: "low" });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.statuses).toHaveLength(0);
    expect(harness.notifications).toHaveLength(0);
    expect(harness.setLevelCalls).toEqual(["high"]);
  });
});
