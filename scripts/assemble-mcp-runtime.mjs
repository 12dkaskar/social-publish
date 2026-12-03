#!/usr/bin/env node
/**
 * Assembles a Linux-ready MCP runtime directory (no API secrets on disk).
 * Usage: node scripts/assemble-mcp-runtime.mjs <outputDir>
 * Run after: npm run build -w @social-publish/contracts -w @social-publish/publish-mcp
 */
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const outDir = resolve(process.argv[2] ?? join(repoRoot, "mcp-runtime-bundle"));

const FORBIDDEN_IN_BUNDLE = [
  ".env",
  ".env.local",
  ".env.production",
  "LINKEDIN_ACCESS_TOKEN",
  "DATABASE_URL",
  "APPROVAL_API_KEY",
  "ADMIN_API_TOKEN",
];

async function copyWorkspacePackage(name, fromRel) {
  const src = join(repoRoot, fromRel);
  const dest = join(outDir, fromRel);
  await mkdir(dirname(dest), { recursive: true });
  await cp(join(src, "package.json"), join(dest, "package.json"));
  await cp(join(src, "dist"), join(dest, "dist"), { recursive: true });
}

async function main() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });

  await copyWorkspacePackage("@social-publish/contracts", "packages/contracts");
  await copyWorkspacePackage("@social-publish/publish-mcp", "apps/publish-mcp");

  const rootPkg = {
    name: "social-publish-mcp-runtime",
    private: true,
    type: "module",
    dependencies: {
      "@modelcontextprotocol/sdk": "^1.11.0",
      "@social-publish/contracts": "file:./packages/contracts",
      "@social-publish/publish-mcp": "file:./apps/publish-mcp",
      zod: "^3.24.1",
    },
  };
  await writeFile(join(outDir, "package.json"), JSON.stringify(rootPkg, null, 2));

  await writeFile(
    join(outDir, "README.md"),
    [
      "# social-publish MCP runtime (read-only mount)",
      "",
      "Hermes injects `MCP_SERVICE_TOKEN` and `PUBLISH_API_URL` at runtime.",
      "This bundle must not contain LinkedIn tokens, database URLs, or approval keys.",
      "",
      "Entry: `node apps/publish-mcp/dist/index.js`",
      "Working directory: this directory.",
    ].join("\n"),
  );

  await writeFile(
    join(outDir, "hermes-mcp.env.example"),
    "# Copy keys into Hermes config env — do not commit secrets.\nPUBLISH_API_URL=http://publish-api:8090\n# MCP_SERVICE_TOKEN injected via Hermes ${env:PUBLISH_MCP_SERVICE_TOKEN}\n",
  );

  const install = spawnSync("npm", ["install", "--omit=dev", "--no-audit", "--no-fund"], {
    cwd: outDir,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (install.status !== 0) {
    process.exit(install.status ?? 1);
  }

  for (const label of FORBIDDEN_IN_BUNDLE) {
    if (label.startsWith(".")) {
      try {
        await readFile(join(outDir, label));
        console.error(`Forbidden file in bundle: ${label}`);
        process.exit(1);
      } catch {
        /* absent — good */
      }
    }
  }

  const tree = await readFile(join(outDir, "README.md"), "utf8");
  for (const secret of FORBIDDEN_IN_BUNDLE.filter((s) => !s.startsWith("."))) {
    if (tree.includes(secret)) {
      console.error(`Forbidden string in bundle docs: ${secret}`);
      process.exit(1);
    }
  }

  console.log(`MCP runtime bundle written to ${outDir}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});