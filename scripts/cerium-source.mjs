import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

// Load only a known Cerium source release. The external dependencies may be
// installed in the checkout or provided by the matching desktop application.
export function loadCerium(caller, checkout, appFolder) {
  const local = ".peerflow/cerium-0.25.0";
  const dir = resolve(checkout ?? (existsSync(local) ? local : "../cerium-0.25.0"));
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
  assert.equal(
    git("rev-parse", "HEAD"),
    "1d86e2fd89436819fc0038fae7514350da2af9a7",
    "Expected Cerium v0.25.0",
  );
  assert.equal(git("status", "--porcelain"), "", "Use a clean Cerium checkout");
  const app =
    appFolder ??
    process.env.PEERFLOW_CERIUM_APP ??
    join(process.env.LOCALAPPDATA ?? "", "Programs", "Cerium", "resources", "app");
  const deps = existsSync(join(dir, "node_modules", "effect")) ? dir : app;
  if (deps === app)
    assert.equal(JSON.parse(readFileSync(join(app, "package.json"), "utf8")).version, "0.25.0");
  const base = pathToFileURL(join(deps, "package.json")).href;
  const source = (path) => pathToFileURL(join(dir, "packages", path)).href;
  registerHooks({
    resolve(name, context, next) {
      // Load just the required submodule, avoiding the desktop build's optional Redis driver.
      if (name === "@effect/platform-node") {
        const part =
          context.parentURL === source("bus/src/server.ts")
            ? "NodeHttpServer"
            : context.parentURL === source("orchestrator/test/fakes.ts")
              ? "NodeServices"
              : null;
        if (part) {
          const url = next("@effect/platform-node/" + part, { ...context, parentURL: base }).url;
          const code = "export * as " + part + " from " + JSON.stringify(url);
          return { shortCircuit: true, url: "data:text/javascript," + encodeURIComponent(code) };
        }
      }
      if (name.startsWith("@cerium/")) {
        const [, pkg, file = "index"] = name.split("/");
        return { shortCircuit: true, url: source(pkg + "/src/" + file + ".ts") };
      }
      if (
        !/^(?:[a-z]+:|\.|\/)/i.test(name) &&
        (context.parentURL === caller || context.parentURL?.startsWith(source("")))
      ) {
        return next(name, { ...context, parentURL: base });
      }
      return next(name, context);
    },
  });
  return { dir, source };
}
