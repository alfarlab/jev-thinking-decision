import { describe, expect, test } from "bun:test";

import * as configModule from "../src/config.ts";
import {
  CONFIG_FILE_NAME,
  redactSecret,
  resolveConfig,
  type ConfigResult,
  type DecideTransport,
} from "../src/config.ts";

const CONFIG_PATH = "/tmp/jev-agent/jev-thinking-decision.json";

function expectOk(result: ConfigResult) {
  if (!result.ok) throw new Error(`expected ok, got error: ${result.error}`);
  return result.config;
}

function expectError(result: ConfigResult): string {
  if (result.ok) throw new Error("expected error, got ok");
  return result.error;
}

function systemoneTransport(transport: DecideTransport): Extract<DecideTransport, { kind: "systemone" }> {
  if (transport.kind !== "systemone") throw new Error(`expected systemone transport, got ${transport.kind}`);
  return transport;
}

// Nilai yang menyerupai API key dipakai di seluruh test agar kebocoran terdeteksi.
const LEAKY_KEY = "sk-live-SECRETVALUE12345";
const LEAKY_TOKEN = "tok-abcdef123456";

function expectNoSecrets(error: string) {
  for (const secret of [LEAKY_KEY, LEAKY_TOKEN]) {
    expect(error).not.toContain(secret);
  }
}

const VALID = { baseUrl: "https://proxy.example.com/v1", model: "oc/jev-1.13-free" };

describe("exports", () => {
  test("modul mengekspor konstanta nama file, resolveConfig, dan redactSecret", () => {
    expect(Object.keys(configModule).sort()).toEqual([
      "CONFIG_FILE_NAME",
      "redactSecret",
      "resolveConfig",
    ]);
    expect(CONFIG_FILE_NAME).toBe("jev-thinking-decision.json");
    expect(typeof configModule.resolveConfig).toBe("function");
    expect(typeof configModule.redactSecret).toBe("function");
    expect(configModule.resolveConfig.length).toBe(2);
  });
});

describe("resolveConfig transport systemone", () => {
  test("baseUrl dan model menghasilkan transport systemone, trailing slash dibuang", () => {
    const config = expectOk(resolveConfig({ ...VALID, baseUrl: "http://127.0.0.1:4102/v1///" }, CONFIG_PATH));
    expect(config.transport).toEqual({
      kind: "systemone",
      baseUrl: "http://127.0.0.1:4102/v1",
      model: "oc/jev-1.13-free",
    });
  });

  test("apiKey opsional dipakai apa adanya", () => {
    const config = expectOk(resolveConfig({ ...VALID, apiKey: LEAKY_KEY }, CONFIG_PATH));
    expect(config.transport).toEqual({
      kind: "systemone",
      baseUrl: "https://proxy.example.com/v1",
      model: "oc/jev-1.13-free",
      apiKey: LEAKY_KEY,
    });
  });

  test("apiKey kosong atau whitespace tidak menjadi string kosong", () => {
    for (const apiKey of ["", "   ", null, undefined]) {
      const transport = systemoneTransport(expectOk(resolveConfig({ ...VALID, apiKey }, CONFIG_PATH)).transport);
      expect("apiKey" in transport).toBe(false);
    }
  });

  test("spasi di sekitar nilai dibuang", () => {
    const config = expectOk(
      resolveConfig({ baseUrl: "  https://proxy.example.com/v1  ", model: "  m  " }, CONFIG_PATH),
    );
    expect(config.transport).toEqual({
      kind: "systemone",
      baseUrl: "https://proxy.example.com/v1",
      model: "m",
    });
  });

  test("key asing diabaikan, termasuk nama variabel env yang sudah pensiun", () => {
    const config = expectOk(
      resolveConfig(
        {
          ...VALID,
          classifier: "typesafe/jev-latest",
          provider: "9router",
          headers: { authorization: "Bearer x" },
          JEV_BASE_URL: "https://ignored.example.com/v1",
          JEV_MODEL: "diabaikan",
        },
        CONFIG_PATH,
      ),
    );
    expect(config.transport).toEqual({
      kind: "systemone",
      baseUrl: "https://proxy.example.com/v1",
      model: "oc/jev-1.13-free",
    });
  });
});

describe("resolveConfig error", () => {
  test("tanpa baseUrl dan model: pesan menyebut key dan path", () => {
    for (const values of [{}, { apiKey: LEAKY_KEY }, { apiKey: "   " }]) {
      const error = expectError(resolveConfig(values, CONFIG_PATH));
      expect(error).toContain("Konfigurasi Jev kosong");
      expect(error).toContain('"baseUrl"');
      expect(error).toContain('"model"');
      expect(error).toContain(CONFIG_PATH);
      expectNoSecrets(error);
    }
  });

  test("nilai whitespace dianggap tidak terisi", () => {
    const error = expectError(resolveConfig({ baseUrl: "   ", model: " \t " }, CONFIG_PATH));
    expect(error).toContain(CONFIG_PATH);
    expectNoSecrets(error);
  });

  test("model terisi tanpa baseUrl tetap pesan kosong dengan path", () => {
    const error = expectError(resolveConfig({ model: "m" }, CONFIG_PATH));
    expect(error).toContain("Konfigurasi Jev kosong");
    expect(error).toContain(CONFIG_PATH);
  });

  test("tanpa model: pesan menyebut model", () => {
    const error = expectError(resolveConfig({ baseUrl: "https://proxy.example.com/v1" }, CONFIG_PATH));
    expect(error).toContain('"model"');
    expect(error).toContain("wajib");
    expectNoSecrets(error);
  });

  test("baseUrl bukan URL adalah error yang menyebut baseUrl, kunci tidak bocor", () => {
    for (const baseUrl of ["bukan-url", "http://", "://host/v1", "localhost:4102/v1", "  /v1  "]) {
      const error = expectError(resolveConfig({ ...VALID, baseUrl, apiKey: LEAKY_KEY }, CONFIG_PATH));
      expect(error).toContain('"baseUrl"');
      expect(error).toContain("http atau https");
      expectNoSecrets(error);
    }
  });

  test("protokol selain http/https adalah error", () => {
    for (const baseUrl of ["ftp://host/v1", "file:///tmp/v1", "ws://host/v1"]) {
      const error = expectError(resolveConfig({ ...VALID, baseUrl, apiKey: LEAKY_KEY }, CONFIG_PATH));
      expect(error).toContain('"baseUrl"');
      expectNoSecrets(error);
    }
  });

  test("model tidak pernah muncul di pesan error", () => {
    const error = expectError(resolveConfig({ baseUrl: "bukan-url", model: "rahasia-model" }, CONFIG_PATH));
    expect(error).not.toContain("rahasia-model");
  });
});

describe("resolveConfig timeout", () => {
  const values = (timeoutMs?: unknown) => ({
    ...VALID,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });

  test("default 3000 saat tidak diisi atau tidak valid, tanpa error", () => {
    for (const timeout of [undefined, "", "   ", "abc", "3000ms", "NaN", "Infinity", null, true, {}]) {
      expect(expectOk(resolveConfig(values(timeout), CONFIG_PATH)).timeoutMs).toBe(3000);
    }
  });

  test("nilai di dalam rentang dipakai apa adanya, angka maupun string angka", () => {
    for (const [input, expected] of [
      [2500, 2500],
      ["2500", 2500],
      [501, 501],
      [14999, 14999],
      [3000.4, 3000],
    ] as const) {
      expect(expectOk(resolveConfig(values(input), CONFIG_PATH)).timeoutMs).toBe(expected);
    }
  });

  test("clamp bawah menghasilkan 500 di batas rentang", () => {
    for (const input of [499, "499", 100, 0, -1, -99999]) {
      expect(expectOk(resolveConfig(values(input), CONFIG_PATH)).timeoutMs).toBe(500);
    }
    expect(expectOk(resolveConfig(values(500), CONFIG_PATH)).timeoutMs).toBe(500);
  });

  test("clamp atas menghasilkan 15000 di batas rentang", () => {
    for (const input of [15001, "15001", 20000, 999999999]) {
      expect(expectOk(resolveConfig(values(input), CONFIG_PATH)).timeoutMs).toBe(15000);
    }
    expect(expectOk(resolveConfig(values(15000), CONFIG_PATH)).timeoutMs).toBe(15000);
  });
});

describe("redactSecret", () => {
  test("menyamarkan pola sk/key/tok", () => {
    expect(redactSecret("sk-abcdef123456")).toBe("sk-***");
    expect(redactSecret("key-abcdef1")).toBe("key-***");
    expect(redactSecret("tok_abcdefgh")).toBe("tok-***");
    expect(redactSecret(`bearer ${LEAKY_KEY}`)).not.toContain(LEAKY_KEY);
    expect(redactSecret(`a ${LEAKY_KEY} b ${LEAKY_TOKEN}`)).toBe("a sk-*** b tok-***");
  });

  test("tidak mengubah teks lain", () => {
    for (const text of [
      "",
      '"baseUrl" wajib URL http atau https yang valid',
      '"model" wajib diisi bila "baseUrl" dipakai',
      "http://127.0.0.1:4102/v1",
      CONFIG_PATH,
      "risk-free task-42",
    ]) {
      expect(redactSecret(text)).toBe(text);
    }
  });
});
