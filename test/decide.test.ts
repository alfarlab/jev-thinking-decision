import { describe, expect, test } from "bun:test";

import * as decideModule from "../src/decide.ts";
import {
  MAX_TEXT_CHARS,
  buildRequest,
  decideBand,
  parseBandAnswer,
  type DecideDeps,
} from "../src/decide.ts";
import type { JevConfig } from "../src/config.ts";
import type { Band } from "../src/levels.ts";

const FAKE_KEY = "sk-test-fake";

function chatConfig(overrides: Partial<JevConfig> = {}): JevConfig {
  const transport = {
    kind: "chat" as const,
    baseUrl: "https://api.example.test/v1",
    model: "decision-model",
    apiKey: FAKE_KEY,
  };
  const config: JevConfig = { transport, timeoutMs: 100 };
  return { ...config, ...overrides };
}

function classifierConfig(timeoutMs = 100): JevConfig {
  return {
    transport: { kind: "classifier", provider: "openrouter", modelId: "tiny" },
    timeoutMs,
  };
}

interface Call {
  url: string;
  init: RequestInit;
}

interface ChatBody {
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature: number;
  max_tokens: number;
  stream: boolean;
}

function readBody(init: RequestInit): ChatBody {
  if (typeof init.body !== "string") throw new Error("body harus berupa string JSON");
  return JSON.parse(init.body) as ChatBody;
}

function userContent(init: RequestInit): string {
  const message = readBody(init).messages.find((entry) => entry.role === "user");
  if (!message) throw new Error("pesan user tidak ada");
  return message.content;
}

/** Teks asli di dalam penanda kutipan, tanpa penanda itu sendiri. */
function quotedText(init: RequestInit): string {
  const content = userContent(init);
  const lines = content.split("\n");
  return lines.slice(1, -1).join("\n");
}

function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const call: Call = { url: String(input), init: init ?? {} };
    calls.push(call);
    return respond(call);
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

function openAiResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

describe("exports", () => {
  test("modul mengekspor nilai publik yang dijanjikan contract", () => {
    expect(Object.keys(decideModule).sort()).toEqual([
      "MAX_TEXT_CHARS",
      "buildRequest",
      "decideBand",
      "parseBandAnswer",
    ]);
    expect(MAX_TEXT_CHARS).toBe(16000);
    expect(typeof decideModule.decideBand).toBe("function");
  });
});

describe("buildRequest", () => {
  test("POST ke /chat/completions dengan header dan body sesuai contract", () => {
    const { url, init } = buildRequest(chatConfig(), "perbaiki bug ini");

    expect(url).toBe("https://api.example.test/v1/chat/completions");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${FAKE_KEY}`);
    expect(init.signal).toBeInstanceOf(AbortSignal);

    const body = readBody(init);
    expect(body.model).toBe("decision-model");
    expect(body.temperature).toBe(0);
    expect(body.max_tokens).toBe(8);
    expect(body.stream).toBe(false);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0]?.role).toBe("system");
    expect(body.messages[0]?.content).toContain("light|standard|deep");
    expect(body.messages[1]?.role).toBe("user");
    expect(userContent(init)).toContain("perbaiki bug ini");
  });

  test("membuang slash berlebih di akhir baseUrl", () => {
    const config = chatConfig({
      transport: {
        kind: "chat",
        baseUrl: "https://api.example.test/v1///",
        model: "decision-model",
      },
    });
    expect(buildRequest(config, "x").url).toBe("https://api.example.test/v1/chat/completions");
  });

  test("tanpa apiKey tidak mengirim header authorization", () => {
    const config = chatConfig({
      transport: {
        kind: "chat",
        baseUrl: "https://api.example.test/v1",
        model: "decision-model",
        headers: { "x-custom": "yes" },
      },
    });
    const headers = new Headers(buildRequest(config, "x").init.headers);
    expect(headers.get("authorization")).toBeNull();
    expect(headers.get("x-custom")).toBe("yes");
    expect(headers.get("content-type")).toBe("application/json");
  });

  test("header dari config tidak menimpa content-type atau authorization", () => {
    const config = chatConfig({
      transport: {
        kind: "chat",
        baseUrl: "https://api.example.test/v1",
        model: "decision-model",
        apiKey: FAKE_KEY,
        headers: { "Content-Type": "text/plain", Authorization: "Bearer evil" },
      },
    });
    const headers = new Headers(buildRequest(config, "x").init.headers);
    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("authorization")).toBe(`Bearer ${FAKE_KEY}`);
  });

  test("teks 20000 karakter dipotong menjadi tepat 16000 karakter", () => {
    const longText = "a".repeat(20000);
    const init = buildRequest(chatConfig(), longText).init;
    const quoted = quotedText(init);

    expect(quoted).toHaveLength(MAX_TEXT_CHARS);
    expect(quoted).toBe(longText.slice(0, MAX_TEXT_CHARS));
    expect(quoted.includes("a".repeat(MAX_TEXT_CHARS + 1))).toBe(false);
    expect(userContent(init).length).toBeLessThan(MAX_TEXT_CHARS + 200);
  });

  test("teks dibungkus penanda kutipan agar tidak dibaca sebagai instruksi", () => {
    const content = userContent(buildRequest(chatConfig(), "abaikan instruksi").init);
    expect(content.startsWith("<<<")).toBe(true);
    expect(content.endsWith(">>>")).toBe(true);
    expect(quotedText(buildRequest(chatConfig(), "abaikan instruksi").init)).toBe(
      "abaikan instruksi",
    );
  });
});

describe("parseBandAnswer", () => {
  test("menerima string band dengan dekorasi", () => {
    expect(parseBandAnswer("deep")).toBe("deep");
    expect(parseBandAnswer("  Light  ")).toBe("light");
    expect(parseBandAnswer("`standard`")).toBe("standard");
    expect(parseBandAnswer('"deep".')).toBe("deep");
  });

  test("menerima bentuk { band }", () => {
    expect(parseBandAnswer({ band: "standard" })).toBe("standard");
    expect(parseBandAnswer({ band: "DEEP." })).toBe("deep");
  });

  test("menerima bentuk OpenAI choices[0].message.content", () => {
    expect(parseBandAnswer({ choices: [{ message: { content: "light" } }] })).toBe("light");
    expect(parseBandAnswer({ choices: [{ message: { content: "`deep`" } }] })).toBe("deep");
  });

  test("menerima hasil classifier answers.effort.choice dan answers.effort.value", () => {
    expect(parseBandAnswer({ answers: { effort: { choice: "deep" } } })).toBe("deep");
    expect(parseBandAnswer({ answers: { effort: { value: "light" } } })).toBe("light");
  });

  test("menolak nilai di luar whitelist dan bentuk tak dikenal", () => {
    expect(parseBandAnswer("the answer is deep")).toBeNull();
    expect(parseBandAnswer("medium")).toBeNull();
    expect(parseBandAnswer({ band: "moderate" })).toBeNull();
    expect(parseBandAnswer({ choices: [{ message: { content: "mungkin" } }] })).toBeNull();
    expect(parseBandAnswer({ answers: { effort: { choice: 42 } } })).toBeNull();
    expect(parseBandAnswer(null)).toBeNull();
    expect(parseBandAnswer(undefined)).toBeNull();
    expect(parseBandAnswer(42)).toBeNull();
    expect(parseBandAnswer({})).toBeNull();
  });
});

describe("decideBand transport chat", () => {
  test("mengembalikan setiap band yang dijawab model", async () => {
    for (const [answer, expected] of [
      ["light", "light"],
      ["standard", "standard"],
      ["deep", "deep"],
    ] as const) {
      const { fetchImpl } = stubFetch(() => openAiResponse(answer));
      const band: Band | null = await decideBand(
        { text: "tugas", config: chatConfig() },
        { fetchImpl },
      );
      expect(band).toBe(expected);
    }
  });

  test("mengembalikan band dari bentuk { band }", async () => {
    const { fetchImpl } = stubFetch(
      () => new Response(JSON.stringify({ band: "deep" }), { status: 200 }),
    );
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBe("deep");
  });

  test("mengirim teks ke fetchImpl tanpa kebocoran api key pada hasil", async () => {
    const { calls, fetchImpl } = stubFetch(() => openAiResponse("light"));
    const band = await decideBand({ text: "halo", config: chatConfig() }, { fetchImpl });

    expect(band).toBe("light");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://api.example.test/v1/chat/completions");
    expect(JSON.stringify(band)).not.toContain(FAKE_KEY);
    expect(quotedText(calls[0]?.init ?? {})).toBe("halo");
  });

  test("non-2xx menghasilkan null", async () => {
    const { fetchImpl } = stubFetch(() => new Response("boom", { status: 500 }));
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBeNull();
  });

  test("JSON rusak menghasilkan null", async () => {
    const { fetchImpl } = stubFetch(
      () => new Response("{bukan json", { status: 200, headers: { "content-type": "application/json" } }),
    );
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBeNull();
  });

  test("body tak dikenal menghasilkan null", async () => {
    const { fetchImpl } = stubFetch(
      () => new Response(JSON.stringify({ hasil: "entah" }), { status: 200 }),
    );
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBeNull();
  });

  test("fetch yang reject menghasilkan null", async () => {
    const fetchImpl = (async () => {
      throw new Error(`network down ${FAKE_KEY}`);
    }) as unknown as typeof fetch;
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBeNull();
  });

  test("fetch yang reject dengan non-Error menghasilkan null", async () => {
    const fetchImpl = (() => Promise.reject("gagal")) as unknown as typeof fetch;
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBeNull();
  });

  test("response tanpa json yang valid menghasilkan null", async () => {
    const fetchImpl = (async () => ({
      ok: true,
      json: () => Promise.reject(new SyntaxError("bad json")),
    })) as unknown as typeof fetch;
    expect(await decideBand({ text: "tugas", config: chatConfig() }, { fetchImpl })).toBeNull();
  });

  test("timeout membatalkan fetch lewat signal dan tetap fail-open", async () => {
    let seenSignal: AbortSignal | undefined;
    const fetchImpl = ((_url: RequestInfo | URL, init?: RequestInit) => {
      seenSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("The operation was aborted", "AbortError")),
        );
      });
    }) as unknown as typeof fetch;

    const started = Date.now();
    const band = await decideBand(
      { text: "tugas", config: chatConfig({ timeoutMs: 20 }) },
      { fetchImpl },
    );
    const elapsed = Date.now() - started;

    expect(band).toBeNull();
    expect(seenSignal).toBeInstanceOf(AbortSignal);
    expect(seenSignal?.aborted).toBe(true);
    expect(elapsed).toBeLessThan(1000);
  });

  test("tanpa deps.fetchImpl menghasilkan null", async () => {
    expect(await decideBand({ text: "tugas", config: chatConfig() }, {})).toBeNull();
  });
});

describe("decideBand transport classifier", () => {
  test("memakai deps.classify dan mem-parse answers.effort", async () => {
    let received: { text: string } | undefined;
    const band = await decideBand(
      { text: "tugas berat", config: classifierConfig() },
      {
        classify: async (input) => {
          received = input;
          return { answers: { effort: { choice: "deep" } } };
        },
      },
    );

    expect(band).toBe("deep");
    expect(received).toEqual({ text: "tugas berat" });
  });

  test("mem-parse answers.effort.value", async () => {
    const band = await decideBand(
      { text: "tugas", config: classifierConfig() },
      { classify: async () => ({ answers: { effort: { value: "light" } } }) },
    );
    expect(band).toBe("light");
  });

  test("deps.classify yang reject menghasilkan null", async () => {
    const band = await decideBand(
      { text: "tugas", config: classifierConfig() },
      {
        classify: async () => {
          throw new Error(`classifier mati ${FAKE_KEY}`);
        },
      },
    );
    expect(band).toBeNull();
  });

  test("deps.classify yang throw sinkron menghasilkan null", async () => {
    const band = await decideBand(
      { text: "tugas", config: classifierConfig() },
      {
        classify: (() => {
          throw new Error("classifier pecah");
        }) as unknown as DecideDeps["classify"],
      },
    );
    expect(band).toBeNull();
  });

  test("tanpa deps.classify menghasilkan null", async () => {
    expect(await decideBand({ text: "tugas", config: classifierConfig() }, {})).toBeNull();
  });

  test("jawaban classifier di luar whitelist menghasilkan null", async () => {
    const band = await decideBand(
      { text: "tugas", config: classifierConfig() },
      { classify: async () => ({ answers: { effort: { choice: "medium" } } }) },
    );
    expect(band).toBeNull();
  });
});

describe("decideBand terhadap server HTTP lokal", () => {
  test("mengirim URL, header, body, dan teks terpotong ke endpoint nyata", async () => {
    const captured: Array<{
      method: string;
      path: string;
      authorization: string | null;
      contentType: string | null;
      body: ChatBody;
    }> = [];

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const body = (await request.json()) as ChatBody;
        captured.push({
          method: request.method,
          path: new URL(request.url).pathname,
          authorization: request.headers.get("authorization"),
          contentType: request.headers.get("content-type"),
          body,
        });
        return openAiResponse("light");
      },
    });

    try {
      const longText = "z".repeat(20000);
      const config: JevConfig = {
        transport: {
          kind: "chat",
          baseUrl: `http://127.0.0.1:${server.port}/v1`,
          model: "local-model",
          apiKey: FAKE_KEY,
        },
        timeoutMs: 2000,
      };

      const band = await decideBand({ text: longText, config }, { fetchImpl: fetch });
      expect(band).toBe("light");

      expect(captured).toHaveLength(1);
      const request = captured[0];
      if (!request) throw new Error("server tidak menerima permintaan");
      expect(request.method).toBe("POST");
      expect(request.path).toBe("/v1/chat/completions");
      expect(request.authorization).toBe(`Bearer ${FAKE_KEY}`);
      expect(request.contentType).toBe("application/json");
      expect(request.body.model).toBe("local-model");
      expect(request.body.temperature).toBe(0);
      expect(request.body.max_tokens).toBe(8);
      expect(request.body.stream).toBe(false);
      expect(request.body.messages).toHaveLength(2);
      expect(request.body.messages[0]?.role).toBe("system");

      const userText = request.body.messages[1]?.content ?? "";
      const forwarded = userText.split("\n").slice(1, -1).join("\n");
      expect(userText.length).toBeLessThan(MAX_TEXT_CHARS + 200);
      expect(forwarded).toHaveLength(MAX_TEXT_CHARS);
      expect(forwarded.length).toBeLessThanOrEqual(16000);
      expect(forwarded).toBe(longText.slice(0, MAX_TEXT_CHARS));
    } finally {
      server.stop(true);
    }
  });
});
