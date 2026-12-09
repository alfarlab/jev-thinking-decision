import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as configFileModule from "../src/config-file.ts";
import {
  configFilePath,
  generateConfigFile,
  readConfigFile,
  renderConfigTemplate,
  resolveConfigFile,
} from "../src/config-file.ts";
import { CONFIG_FILE_NAME } from "../src/config.ts";

const TEMPLATE = `{
  "model": "",
  "baseUrl": "",
  "apiKey": "",
  "timeoutMs": 3000
}
`;

const VALID = {
  model: "oc/jev-1.13-free",
  baseUrl: "https://router.example.test/v1",
  apiKey: "sk-test-fake",
  timeoutMs: 2500,
};

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jev-config-file-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("exports", () => {
  test("modul mengekspor fungsi filesystem yang dijanjikan", () => {
    expect(Object.keys(configFileModule).sort()).toEqual([
      "configFilePath",
      "generateConfigFile",
      "readConfigFile",
      "renderConfigTemplate",
      "resolveConfigFile",
    ]);
  });
});

describe("configFilePath", () => {
  test("menggabungkan agentDir dengan nama file konfigurasi", () => {
    expect(configFilePath("/home/u/.pi/agent")).toBe(join("/home/u/.pi/agent", CONFIG_FILE_NAME));
    expect(configFilePath("/home/u/.pi/agent")).toEndWith("jev-thinking-decision.json");
  });
});

describe("renderConfigTemplate", () => {
  test("empat key, indentasi 2 spasi, newline di akhir", () => {
    expect(renderConfigTemplate()).toBe(TEMPLATE);
    expect(JSON.parse(renderConfigTemplate())).toEqual({
      model: "",
      baseUrl: "",
      apiKey: "",
      timeoutMs: 3000,
    });
  });
});

describe("generateConfigFile", () => {
  test("membuat direktori induk dan menulis template", async () => {
    const path = join(dir, "nested", "deeper", CONFIG_FILE_NAME);
    expect(await generateConfigFile(path)).toBe(true);
    expect(await readFile(path, "utf8")).toBe(TEMPLATE);
  });

  test("tidak pernah menimpa file yang sudah ada", async () => {
    const path = configFilePath(dir);
    const existing = `${JSON.stringify({ ...VALID }, null, 2)}\n`;
    await writeFile(path, existing, "utf8");

    expect(await generateConfigFile(path)).toBe(false);
    expect(await readFile(path, "utf8")).toBe(existing);
  });

  test("dipanggil dua kali hanya menulis sekali", async () => {
    const path = configFilePath(dir);
    expect(await generateConfigFile(path)).toBe(true);
    expect(await generateConfigFile(path)).toBe(false);
  });
});

describe("readConfigFile", () => {
  test("membaca nilai JSON yang valid", async () => {
    const path = configFilePath(dir);
    await writeFile(path, JSON.stringify(VALID), "utf8");
    const result = await readConfigFile(path);
    expect(result).toEqual({ ok: true, values: VALID });
  });

  test("JSON rusak adalah error yang menyebut path", async () => {
    const path = configFilePath(dir);
    await writeFile(path, "{bukan json", "utf8");
    const result = await readConfigFile(path);
    if (result.ok) throw new Error("seharusnya error");
    expect(result.error).toBe(`File ${path} bukan JSON yang valid`);
  });

  test("array dan root non-objek dianggap JSON tidak valid", async () => {
    const path = configFilePath(dir);
    for (const raw of ["[]", "[1,2]", "null", '"teks"', "42", "true"]) {
      await writeFile(path, raw, "utf8");
      const result = await readConfigFile(path);
      if (result.ok) throw new Error(`seharusnya error untuk ${raw}`);
      expect(result.error).toBe(`File ${path} bukan JSON yang valid`);
    }
  });

  test("file tidak ada adalah error yang menyebut path", async () => {
    const path = join(dir, "hilang", CONFIG_FILE_NAME);
    const result = await readConfigFile(path);
    if (result.ok) throw new Error("seharusnya error");
    expect(result.error).toContain(path);
    expect(result.error).toContain("tidak ditemukan");
  });
});

describe("resolveConfigFile", () => {
  test("file valid menghasilkan konfigurasi transport systemone", async () => {
    const path = configFilePath(dir);
    await writeFile(path, JSON.stringify(VALID), "utf8");
    const result = await resolveConfigFile(path);
    if (!result.ok) throw new Error(result.error);
    expect(result.config).toEqual({
      transport: {
        kind: "systemone",
        baseUrl: "https://router.example.test/v1",
        model: "oc/jev-1.13-free",
        apiKey: "sk-test-fake",
      },
      timeoutMs: 2500,
    });
  });

  test("file template kosong menghasilkan pesan kosong dengan path", async () => {
    const path = configFilePath(dir);
    await generateConfigFile(path);
    const result = await resolveConfigFile(path);
    if (result.ok) throw new Error("seharusnya error");
    expect(result.error).toContain("Konfigurasi Jev kosong");
    expect(result.error).toContain(path);
  });

  test("baseUrl invalid diteruskan sebagai error konfigurasi", async () => {
    const path = configFilePath(dir);
    await writeFile(path, JSON.stringify({ ...VALID, baseUrl: "bukan-url" }), "utf8");
    const result = await resolveConfigFile(path);
    if (result.ok) throw new Error("seharusnya error");
    expect(result.error).toContain('"baseUrl"');
    expect(result.error).not.toContain("sk-test-fake");
  });
});
