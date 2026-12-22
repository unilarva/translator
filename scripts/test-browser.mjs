// SPDX-FileCopyrightText: 2026 Lari Natri <lari.natri@iki.fi>
// SPDX-License-Identifier: Apache-2.0

/**
 * Package-private runner for browser smoke tests against a fresh tarball install.
 * @packageDocumentation
 * @module test-browser
 * @author Lari Natri
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { docker: { type: "boolean" }, tarball: { type: "string" } },
});
const engines = ["chromium", "firefox", "webkit"];
if (positionals.length > 1 || (positionals.length && !engines.includes(positionals[0]))) {
  throw new Error("Usage: test-browser.mjs [--docker] [--tarball FILE] [chromium|firefox|webkit]");
}
const engineList = (positionals.length ? positionals : engines).join(",");
const packageDir = resolve(import.meta.dirname, "..");
const testDir = join(packageDir, "tests/browser");

/** Uses the npm executable that invoked this script, including a locally selected npm version. */
function npm(args, cwd, stdio = "inherit") {
  const cli = process.env.npm_execpath;
  return execFileSync(cli ? process.execPath : "npm", cli ? [cli, ...args] : args, {
    cwd,
    stdio,
    encoding: "utf8",
  });
}

const temporary = mkdtempSync(join(realpathSync(tmpdir()), "translator-browser-"));
try {
  let tarball = values.tarball && resolve(values.tarball);
  if (!tarball) {
    npm(["run", "build"], packageDir);
    // This is an independent gate. A CI candidate has already run prepack validation.
    const packed = JSON.parse(
      npm(
        [
          "pack",
          "--workspaces=false",
          "--ignore-scripts",
          "--json",
          "--pack-destination",
          temporary,
        ],
        packageDir,
        ["ignore", "pipe", "inherit"],
      ),
    );
    // npm may return an array or an object keyed by package name in a workspace.
    const candidates = Array.isArray(packed) ? packed : Object.values(packed ?? {});
    const [candidate] = candidates;
    const { name } = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
    if (
      candidates.length !== 1 ||
      candidate?.name !== name ||
      typeof candidate.filename !== "string" ||
      !candidate.filename
    ) {
      throw new Error(`npm pack must produce one tarball for ${name}`);
    }
    tarball = join(temporary, candidate.filename);
  }

  const consumer = join(temporary, "consumer");
  mkdirSync(consumer);
  writeFileSync(join(consumer, "package.json"), '{"private":true,"type":"module"}\n');
  npm(
    [
      "install",
      "--offline",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--package-lock=false",
      tarball,
    ],
    consumer,
  );

  let result;
  if (values.docker) {
    const manifest = fileURLToPath(import.meta.resolve("playwright/package.json"));
    const version = JSON.parse(readFileSync(manifest, "utf8")).version;
    const core = createRequire(manifest).resolve("playwright-core/package.json");
    // Only the tests, installed consumer and Playwright's JS packages cross the container boundary.
    result = spawnSync(
      "docker",
      [
        "run",
        "--rm",
        "--init",
        "--network=none",
        "--shm-size=256m",
        "-v",
        `${consumer}:/consumer:ro`,
        "-v",
        `${testDir}:/work/tests:ro`,
        "-v",
        `${dirname(manifest)}:/work/node_modules/playwright:ro`,
        "-v",
        `${dirname(core)}:/work/node_modules/playwright-core:ro`,
        "-e",
        "TRANSLATOR_BROWSER_CONSUMER=/consumer",
        "-e",
        `TRANSLATOR_BROWSER_ENGINES=${engineList}`,
        `mcr.microsoft.com/playwright:v${version}-noble`,
        "node",
        "--test",
        "/work/tests/qualification.test.mjs",
      ],
      { stdio: "inherit" },
    );
  } else {
    result = spawnSync(process.execPath, ["--test", join(testDir, "qualification.test.mjs")], {
      stdio: "inherit",
      env: {
        ...process.env,
        TRANSLATOR_BROWSER_CONSUMER: consumer,
        TRANSLATOR_BROWSER_ENGINES: engineList,
      },
    });
  }
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
