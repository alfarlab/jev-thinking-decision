import { describe, expect, test } from "bun:test";

import * as configModule from "../src/config.ts";
import {
  redactSecret,
  resolveConfig,
  type ConfigResult,
  type DecideTransport,
  type ProviderAuth,
} from "../src/config.ts";

const noAuth = () => null;

function expectOk(result: ConfigResult) {
  if (!result.ok) throw new Error(`expected ok, got error: ${result.error}`);
  return result.config;
}

function expectError(result: ConfigResult): string {
  if (result.ok) throw new Error("expected error, got ok");
  return result.error;
}

function chatTransport(transport: DecideTransport): Extract<DecideTransport, { kind: "chat" }> {
  if (transport.kind !== "chat") throw new Error(`expected chat transport, got ${transport.kind}`);
  return transport;
}

// Nilai yang menyerupai API key dipakai di seluruh test agar kebocoran terdeteksi.
const LEAKY_KEY = "sk-live-SECRETVALUE12345";
const LEAKY_TOKEN = "tok-abcdef123456";
const LEAKY_PROVIDER_KEY = "key-provider987654";

function expectNoSecrets(error: string) {
  for (const secret of [LEAKY_KEY, LEAKY_TOKEN, LEAKY_PROVIDER_KEY]) {
    expect(error).not.toContain(secret);
  }
}

describe("exports", () => {
  test("modul mengekspor resolveConfig dan redactSecret sebagai nilai", () => {
    expect(Object.keys(configModule).sort()).toEqual(["redactSecret", "resolveConfig"]);
    expect(typeof configModule.resolveConfig).toBe("function");
    expect(typeof configModule.redactSecret).toBe("function");
    expect(configModule.resolveConfig.length).toBe(2);
  });
});

describe("resolveConfig prioritas 1: JEV_CLASSIFIER", () => {
  test("provider/modelId dibagi pada slash pertama", () => {
    const config = expectOk(resolveConfig({ JEV_CLASSIFIER: "anthropic/claude-sonnet" }, noAuth));
    expect(config.transport).toEqual({
      kind: "classifier",
      provider: "anthropic",
      modelId: "claude-sonnet",
    });
  });

  test("modelId boleh memuat slash berikutnya", () => {
    const config = expectOk(resolveConfig({ JEV_CLASSIFIER: "openrouter/vendor/model" }, noAuth));
    expect(config.transport).toEqual({
      kind: "classifier",
      provider: "openrouter",
      modelId: "vendor/model",
    });
  });

  test("spasi di sekitar nama dibuang", () => {
    const config = expectOk(resolveConfig({ JEV_CLASSIFIER: "  jev / jev-1.13  " }, noAuth));
    expect(config.transport).toEqual({ kind: "classifier", provider: "jev", modelId: "jev-1.13" });
  });

  test("menang atas JEV_PROVIDER dan JEV_BASE_URL, tanpa menyentuh provider auth", () => {
    let calls = 0;
    const result = resolveConfig(
      {
        JEV_CLASSIFIER: "jev/jev-1",
        JEV_PROVIDER: "deepseek",
        JEV_MODEL: "deepseek-v4.1-flash",
        JEV_BASE_URL: "https://api.example.com/v1",
        JEV_API_KEY: LEAKY_KEY,
      },
      () => {
        calls += 1;
        return { baseUrl: "https://should-not-be-used.example.com" };
      },
    );
    const config = expectOk(result);
    expect(config.transport).toEqual({ kind: "classifier", provider: "jev", modelId: "jev-1" });
    expect(calls).toBe(0);
  });

  test("tanpa slash adalah error yang hanya menyebut nama variabel", () => {
    const result = resolveConfig(
      {
        JEV_CLASSIFIER: "anthropic-claude",
        JEV_PROVIDER: "deepseek",
        JEV_MODEL: "deepseek-v4.1-flash",
        JEV_API_KEY: LEAKY_KEY,
      },
      noAuth,
    );
    const error = expectError(result);
    expect(error).toContain("JEV_CLASSIFIER");
    expectNoSecrets(error);
  });

  test("provider atau modelId kosong adalah error", () => {
    for (const value of ["/claude", "anthropic/", "  /  ", "/"]) {
      const error = expectError(resolveConfig({ JEV_CLASSIFIER: value }, noAuth));
      expect(error).toContain("JEV_CLASSIFIER");
      expectNoSecrets(error);
    }
  });
});

describe("resolveConfig prioritas 2: JEV_PROVIDER + JEV_MODEL", () => {
  const env = { JEV_PROVIDER: "deepseek", JEV_MODEL: "deepseek-v4.1-flash" };

  test("baseUrl, apiKey, dan headers diambil dari provider auth", () => {
    const auth: ProviderAuth = {
      baseUrl: "https://api.deepseek.com/v1/",
      apiKey: LEAKY_PROVIDER_KEY,
      headers: { "x-extra": "1", "": "dibuang", "x-kosong": "  " },
    };
    const config = expectOk(resolveConfig(env, (provider) => (provider === "deepseek" ? auth : null)));
    expect(config.transport).toEqual({
      kind: "chat",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-v4.1-flash",
      apiKey: LEAKY_PROVIDER_KEY,
      headers: { "x-extra": "1" },
    });
  });

  test("field optional kosong dihapus, bukan diisi string kosong", () => {
    const config = expectOk(
      resolveConfig(env, () => ({ baseUrl: "http://127.0.0.1:4102/v1", apiKey: "  ", headers: {} })),
    );
    const transport = chatTransport(config.transport);
    expect("apiKey" in transport).toBe(false);
    expect("headers" in transport).toBe(false);
    expect(JSON.stringify(transport)).toBe(
      '{"kind":"chat","baseUrl":"http://127.0.0.1:4102/v1","model":"deepseek-v4.1-flash"}',
    );
  });

  test("menang atas JEV_BASE_URL tanpa error", () => {
    const config = expectOk(
      resolveConfig(
        { ...env, JEV_BASE_URL: "https://ignored.example.com/v1", JEV_API_KEY: LEAKY_KEY },
        () => ({ baseUrl: "https://provider.example.com/v1" }),
      ),
    );
    expect(chatTransport(config.transport).baseUrl).toBe("https://provider.example.com/v1");
    expect(chatTransport(config.transport).apiKey).toBeUndefined();
  });

  test("provider auth null adalah error yang menyebut JEV_PROVIDER", () => {
    const error = expectError(resolveConfig({ ...env, JEV_API_KEY: LEAKY_KEY }, () => null));
    expect(error).toContain("JEV_PROVIDER");
    expectNoSecrets(error);
  });

  test("provider auth tanpa baseUrl adalah error", () => {
    const error = expectError(
      resolveConfig(env, () => ({ apiKey: LEAKY_PROVIDER_KEY, headers: { a: "b" } })),
    );
    expect(error).toContain("baseUrl");
    expectNoSecrets(error);
  });

  test("tanpa JEV_MODEL adalah error", () => {
    const error = expectError(
      resolveConfig({ JEV_PROVIDER: "deepseek" }, () => ({ baseUrl: "https://x.example.com" })),
    );
    expect(error).toContain("JEV_MODEL");
    expectNoSecrets(error);
  });
});

describe("resolveConfig prioritas 3: JEV_BASE_URL + JEV_MODEL", () => {
  test("JEV_API_KEY opsional dipakai bila ada, trailing slash dibuang", () => {
    const config = expectOk(
      resolveConfig(
        {
          JEV_BASE_URL: "http://127.0.0.1:4102/v1/",
          JEV_MODEL: "oc/jev-1.13-free",
          JEV_API_KEY: LEAKY_KEY,
        },
        noAuth,
      ),
    );
    expect(config.transport).toEqual({
      kind: "chat",
      baseUrl: "http://127.0.0.1:4102/v1",
      model: "oc/jev-1.13-free",
      apiKey: LEAKY_KEY,
    });
  });

  test("tanpa JEV_API_KEY: field apiKey tidak ada", () => {
    const config = expectOk(
      resolveConfig({ JEV_BASE_URL: "https://proxy.example.com/v1///", JEV_MODEL: "m" }, noAuth),
    );
    const transport = chatTransport(config.transport);
    expect(transport.baseUrl).toBe("https://proxy.example.com/v1");
    expect("apiKey" in transport).toBe(false);
  });

  test("JEV_API_KEY kosong tidak menjadi string kosong", () => {
    const config = expectOk(
      resolveConfig({ JEV_BASE_URL: "https://proxy.example.com", JEV_MODEL: "m", JEV_API_KEY: "   " }, noAuth),
    );
    expect("apiKey" in chatTransport(config.transport)).toBe(false);
  });

  test("URL invalid adalah error yang menyebut JEV_BASE_URL, key tidak bocor", () => {
    for (const baseUrl of ["bukan-url", "http://", "://host/v1", "localhost:4102/v1"]) {
      const error = expectError(
        resolveConfig({ JEV_BASE_URL: baseUrl, JEV_MODEL: "m", JEV_API_KEY: LEAKY_KEY }, noAuth),
      );
      expect(error).toContain("JEV_BASE_URL");
      expectNoSecrets(error);
    }
  });

  test("protokol selain http/https adalah error", () => {
    for (const baseUrl of ["ftp://host/v1", "file:///tmp/v1", "ws://host/v1"]) {
      const error = expectError(
        resolveConfig({ JEV_BASE_URL: baseUrl, JEV_MODEL: "m", JEV_API_KEY: LEAKY_KEY }, noAuth),
      );
      expect(error).toContain("JEV_BASE_URL");
      expectNoSecrets(error);
    }
  });

  test("tanpa JEV_MODEL adalah error", () => {
    const error = expectError(
      resolveConfig({ JEV_BASE_URL: "https://proxy.example.com", JEV_API_KEY: LEAKY_KEY }, noAuth),
    );
    expect(error).toContain("JEV_MODEL");
    expectNoSecrets(error);
  });
});

describe("resolveConfig tanpa konfigurasi", () => {
  test("env kosong menyebut variabel yang diterima, tanpa nilai", () => {
    for (const env of [{}, { JEV_MODEL: "m" }, { JEV_API_KEY: LEAKY_KEY }]) {
      const error = expectError(resolveConfig(env, noAuth));
      expect(error).toContain("JEV_CLASSIFIER");
      expect(error).toContain("JEV_PROVIDER");
      expect(error).toContain("JEV_BASE_URL");
      expectNoSecrets(error);
    }
  });

  test("nilai env whitespace dianggap tidak terisi", () => {
    const error = expectError(resolveConfig({ JEV_CLASSIFIER: "   ", JEV_BASE_URL: " \t " }, noAuth));
    expect(error).toContain("JEV_CLASSIFIER");
    expectNoSecrets(error);
  });
});

describe("resolveConfig timeout", () => {
  const env = (timeout?: string) => ({
    JEV_BASE_URL: "https://proxy.example.com/v1",
    JEV_MODEL: "m",
    ...(timeout === undefined ? {} : { JEV_TIMEOUT_MS: timeout }),
  });

  test("default 3000 saat tidak diisi atau tidak valid, tanpa error", () => {
    for (const timeout of [undefined, "", "   ", "abc", "3000ms", "NaN", "Infinity"]) {
      const config = expectOk(resolveConfig(env(timeout), noAuth));
      expect(config.timeoutMs).toBe(3000);
    }
  });

  test("nilai di dalam rentang dipakai apa adanya", () => {
    for (const [input, expected] of [
      ["2500", 2500],
      ["501", 501],
      ["14999", 14999],
    ] as const) {
      expect(expectOk(resolveConfig(env(input), noAuth)).timeoutMs).toBe(expected);
    }
  });

  test("clamp bawah menghasilkan 500 di batas rentang", () => {
    for (const input of ["499", "100", "0", "-1", "-99999"]) {
      expect(expectOk(resolveConfig(env(input), noAuth)).timeoutMs).toBe(500);
    }
    expect(expectOk(resolveConfig(env("500"), noAuth)).timeoutMs).toBe(500);
  });

  test("clamp atas menghasilkan 15000 di batas rentang", () => {
    for (const input of ["15001", "20000", "999999999"]) {
      expect(expectOk(resolveConfig(env(input), noAuth)).timeoutMs).toBe(15000);
    }
    expect(expectOk(resolveConfig(env("15000"), noAuth)).timeoutMs).toBe(15000);
  });

  test("timeout juga berlaku untuk transport classifier", () => {
    const config = expectOk(
      resolveConfig({ JEV_CLASSIFIER: "jev/jev-1", JEV_TIMEOUT_MS: "50" }, noAuth),
    );
    expect(config.timeoutMs).toBe(500);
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
      "JEV_CLASSIFIER harus berformat \"provider/modelId\"",
      "http://127.0.0.1:4102/v1",
      "baseUrl wajib URL http atau https yang valid",
      "risk-free task-42",
    ]) {
      expect(redactSecret(text)).toBe(text);
    }
  });
});
