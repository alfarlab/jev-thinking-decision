import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

interface Manifest {
  name?: string;
  type?: string;
  pi?: { extensions?: string[] };
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
}

const manifest: Manifest = JSON.parse(
  readFileSync(join(projectRoot, "package.json"), "utf8"),
) as Manifest;

describe("package.json manifest contract", () => {
  test("has the package name", () => {
    expect(manifest.name).toBe("jev-thinking-decision");
  });

  test("is an ES module package", () => {
    expect(manifest.type).toBe("module");
  });

  test("declares both pi packages as peer dependencies with a wildcard range", () => {
    const peers = manifest.peerDependencies ?? {};
    expect(peers["@earendil-works/pi-ai"]).toBe("*");
    expect(peers["@earendil-works/pi-coding-agent"]).toBe("*");
  });

  test("keeps @earendil-works packages out of dependencies", () => {
    const dependencies = Object.keys(manifest.dependencies ?? {});
    const leaked = dependencies.filter((name) => name.startsWith("@earendil-works/"));
    expect(leaked).toEqual([]);
  });

  test("registers the extension entry point", () => {
    expect(manifest.pi?.extensions?.[0]).toBe("./extensions/jev-decision.ts");
  });
});
