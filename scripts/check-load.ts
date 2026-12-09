/**
 * Bukti otomatis bahwa pi benar-benar memuat entry plugin lewat resource
 * loader SDK.
 *
 * Skrip ini membuat agentDir sementara, sehingga tidak membaca atau menulis
 * ~/.pi/agent, tidak memanggil model, dan tidak membuat AgentSession. Exit 1
 * bila path entry tidak muncul di `extensions` atau ada error yang menyebut
 * jev-decision.
 */

import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAgentSessionServices } from "@earendil-works/pi-coding-agent";

const ENTRY_PATH = new URL("../extensions/jev-decision.ts", import.meta.url).pathname;
const MENTION = "jev-decision";

function report(
  services: Awaited<ReturnType<typeof createAgentSessionServices>>,
  entryPaths: string[],
): boolean {
  const result = services.resourceLoader.getExtensions();
  const warnings = result.warnings ?? [];

  console.log(`entry: ${ENTRY_PATH}`);
  for (const extension of result.extensions) {
    console.log(`loaded: ${extension.path}`);
  }
  for (const error of result.errors) {
    console.log(`error: ${error.path}: ${error.error}`);
  }
  for (const warning of warnings) {
    console.log(`warning: ${warning.path}: ${warning.warning}`);
  }
  for (const diagnostic of services.diagnostics) {
    console.log(`diagnostic [${diagnostic.type}]: ${diagnostic.message}`);
  }

  const matched = result.extensions.some(
    (extension) =>
      entryPaths.includes(extension.path) || entryPaths.includes(extension.resolvedPath),
  );
  const failed = result.errors.some(
    (error) => error.path.includes(MENTION) || error.error.includes(MENTION),
  );

  if (!matched) {
    console.log(`FAIL: ${ENTRY_PATH} tidak ada di extensions`);
  }
  if (failed) {
    console.log(`FAIL: ada error untuk ${MENTION}`);
  }
  return matched && !failed;
}

async function main(): Promise<number> {
  const entryPaths = [ENTRY_PATH, await realpath(ENTRY_PATH)];
  const agentDir = await mkdtemp(join(tmpdir(), "jev-check-load-"));
  try {
    const services = await createAgentSessionServices({
      cwd: "/tmp",
      agentDir,
      resourceLoaderOptions: { additionalExtensionPaths: [ENTRY_PATH] },
    });
    const ok = report(services, entryPaths);
    console.log(ok ? "OK: entry termuat tanpa error" : "FAIL: entry tidak termuat bersih");
    return ok ? 0 : 1;
  } finally {
    await rm(agentDir, { recursive: true, force: true });
  }
}

process.exit(await main());
