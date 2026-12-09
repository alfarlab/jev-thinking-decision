import { afterAll, beforeEach, describe, expect, test } from "bun:test";

import jevDecision from "../extensions/jev-decision.ts";

/**
 * Hermetic harness: objek pi/ctx palsu yang merekam setiap panggilan. Tidak ada
 * model nyata, jaringan, filesystem, atau pembacaan ~/.pi/agent.
 */

type AnyHandler = (event: any, ctx: any) => any;

interface BranchEntry {
  type: "custom";
  customType: string;
  data?: unknown;
}

interface HarnessOptions {
  model?: unknown;
  thinkingLevel?: string;
  branch?: BranchEntry[];
  hasUI?: boolean;
  classifyAnswer?: unknown;
  classifyError?: Error;
  selfDestructLevel?: boolean;
  providerAuth?: unknown;
  classifierModel?: unknown;
}

interface ClassifierCall {
  model: unknown;
  context: any;
}

interface Harness {
  notifications: Array<{ message: string; type?: string }>;
  statuses: Array<{ key: string; text: string | undefined }>;
  entries: Array<{ customType: string; data?: unknown }>;
  setLevelCalls: string[];
  classifyCalls: ClassifierCall[];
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

const ENABLED_BRANCH: BranchEntry[] = [
  { type: "custom", customType: "jev-decision", data: { enabled: true } },
];

function entry(enabled: boolean): BranchEntry {
  return { type: "custom", customType: "jev-decision", data: { enabled } };
}

const savedEnv = {
  JEV_CLASSIFIER: process.env.JEV_CLASSIFIER,
  JEV_PROVIDER: process.env.JEV_PROVIDER,
  JEV_MODEL: process.env.JEV_MODEL,
  JEV_BASE_URL: process.env.JEV_BASE_URL,
  JEV_API_KEY: process.env.JEV_API_KEY,
  JEV_TIMEOUT_MS: process.env.JEV_TIMEOUT_MS,
};

function clearJevEnv(): void {
  for (const name of Object.keys(savedEnv)) delete process.env[name];
}

beforeEach(() => {
  clearJevEnv();
  process.env.JEV_CLASSIFIER = "openrouter/typesafe/jev-1.13";
});

afterAll(() => {
  for (const [name, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function start(options: HarnessOptions = {}): Promise<Harness> {
  const notifications: Array<{ message: string; type?: string }> = [];
  const statuses: Array<{ key: string; text: string | undefined }> = [];
  const entries: Array<{ customType: string; data?: unknown }> = [];
  const setLevelCalls: string[] = [];
  const classifyCalls: ClassifierCall[] = [];
  const commands = new Map<
    string,
    { description?: string; handler: (args: string, ctx: any) => Promise<void> }
  >();
  const handlers = new Map<string, AnyHandler>();
  const level = { value: options.thinkingLevel ?? "low" };
  const branch = options.branch ?? [];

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
    modelRegistry: {
      async getProviderAuth(_provider: string) {
        return options.providerAuth ?? null;
      },
      findOfType(_type: string, provider: string, modelId: string) {
        if (options.classifierModel === null) return undefined;
        return options.classifierModel ?? { type: "classifier", provider, id: modelId };
      },
      async classify(model: unknown, context: any) {
        classifyCalls.push({ model, context });
        if (options.classifyError) throw options.classifyError;
        return options.classifyAnswer ?? { answers: { effort: { choice: "deep" } } };
      },
    },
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
    classifyCalls,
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
  test("mode off: input tetap lewat, tanpa klasifikasi dan tanpa setThinkingLevel", async () => {
    const harness = await start();

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.classifyCalls).toHaveLength(0);
    noLevelChange(harness);
    expect(harness.statuses.filter((status) => status.text !== undefined)).toHaveLength(0);
  });

  test("slash command dilewati", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: "  /commit  semua perubahan ini" }));
    expect(harness.classifyCalls).toHaveLength(0);
    noLevelChange(harness);
  });

  test("input dari extension lain dilewati", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: LONG_TEXT, source: "extension" }));
    expect(harness.classifyCalls).toHaveLength(0);
    noLevelChange(harness);
  });

  test("input yang sedang streaming (steer/followUp) dilewati", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    expectContinue(await harness.input({ text: LONG_TEXT, streamingBehavior: "steer" }));
    expectContinue(await harness.input({ text: LONG_TEXT, streamingBehavior: "followUp" }));
    expect(harness.classifyCalls).toHaveLength(0);
    noLevelChange(harness);
  });

  test("teks di bawah 8 karakter dilewati, tepat 8 karakter diproses", async () => {
    const harness = await start({ branch: ENABLED_BRANCH });

    for (const text of ["halo", "   ok   ", "1234567", "  a\n"]) {
      expectContinue(await harness.input({ text }));
    }
    expect(harness.classifyCalls).toHaveLength(0);
    noLevelChange(harness);

    expectContinue(await harness.input({ text: "12345678" }));
    expect(harness.classifyCalls).toHaveLength(1);
  });

  test("classify error: satu notice, level tidak diubah, tanpa rahasia", async () => {
    const harness = await start({
      branch: ENABLED_BRANCH,
      classifyError: new Error(`classifier mati ${SECRET}`),
    });

    expectContinue(await harness.input({ text: LONG_TEXT }));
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
    expect(harness.classifyCalls).toHaveLength(1);
    noLevelChange(harness);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev → high" });
  });

  test("level beda: setThinkingLevel dipanggil sekali dengan level pilihan band", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, thinkingLevel: "low" });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.setLevelCalls).toEqual(["high"]);
    expect(harness.thinkingLevel()).toBe("high");
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev → high" });
  });

  test("model non-reasoning: status 'Jev: no reasoning', satu notice, tanpa panggilan model", async () => {
    const harness = await start({ branch: ENABLED_BRANCH, model: NON_REASONING_MODEL });

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.statuses).toContainEqual({ key: "jev", text: "Jev: no reasoning" });
    expect(harness.notifications).toHaveLength(1);
    expect(harness.classifyCalls).toHaveLength(0);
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
    expect(onHarness.classifyCalls).toHaveLength(1);

    const offHarness = await start({ branch: [entry(true), entry(false)] });
    await offHarness.command("status");
    expect(offHarness.notifications.at(-1)?.message).toContain("Jev: off");
    expectContinue(await offHarness.input({ text: LONG_TEXT }));
    expect(offHarness.classifyCalls).toHaveLength(0);
    noLevelChange(offHarness);
  });

  test("konfigurasi gagal: status 'Jev: config?', satu notice, plugin tetap hidup", async () => {
    clearJevEnv();
    const harness = await start({ branch: ENABLED_BRANCH });

    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: config?" });
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0]?.type).toBe("warning");
    expect(harness.notifications[0]?.message).toContain("JEV_CLASSIFIER");

    expectContinue(await harness.input({ text: LONG_TEXT }));
    expect(harness.classifyCalls).toHaveLength(0);
    noLevelChange(harness);
    expect(harness.notifications).toHaveLength(1);

    await harness.command("on");
    expect(harness.entries).toEqual([{ customType: "jev-decision", data: { enabled: true } }]);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: on" });
  });

  test("command /jev on, status, off, dan argumen tak dikenal", async () => {
    const harness = await start();
    expect([...harness.handlers.keys()].sort()).toEqual(["input", "session_start"]);

    await harness.command("on");
    expect(harness.entries).toEqual([{ customType: "jev-decision", data: { enabled: true } }]);
    expect(harness.statuses.at(-1)).toEqual({ key: "jev", text: "Jev: on" });

    await harness.command("status");
    expect(harness.notifications.at(-1)?.message).toBe(
      "Jev: on · classifier openrouter/typesafe/jev-1.13",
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
