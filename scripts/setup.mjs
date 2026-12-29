// No project imports: this entry point must work on a fresh clone.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { delimiter, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const [major, minor] = process.versions.node.split(".").map(Number);
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const version = /^pnpm@(\d+\.\d+\.\d+)$/.exec(pkg.packageManager)?.[1];
const windows = process.platform === "win32";
const env = { ...process.env };
const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
env[pathKey] = dirname(process.execPath) + delimiter + (env[pathKey] || "");

function execute(command, args = [], probe = false) {
  // On Windows the system package managers are .cmd launchers. Their arguments
  // are fixed here, never taken from arbitrary shell input.
  const shim = windows && (command === "npm" || command === "pnpm");
  const cmd = shim ? process.env.ComSpec || "cmd.exe" : command;
  const params = shim ? ["/d", "/c", command + ".cmd", ...args] : args;
  const result = spawnSync(cmd, params, {
    env,
    stdio: probe ? "pipe" : "inherit",
    encoding: "utf8",
    windowsHide: true,
  });
  if (probe) return result.status === 0 ? result.stdout.trim() : undefined;
  if (result.status !== 0) throw new Error(command + " failed: " + (result.error?.message || result.status));
}

function packageManager() {
  if (!version) throw new Error("Expected an exact pnpm version in package.json");
  const local = ".peerflow/tools/" + version;
  const bin = resolve(local, "node_modules/pnpm/bin/pnpm.mjs");
  const invoke = (args) => execute(process.execPath, [bin, ...args]);
  if (existsSync(bin) && execute(process.execPath, [bin, "--version"], true) === version) return invoke;
  if (execute("pnpm", ["--version"], true) === version) return (args) => execute("pnpm", args);
  if (!execute("npm", ["--version"], true))
    throw new Error("Install Node.js with npm or " + pkg.packageManager);
  console.log("Installing " + pkg.packageManager + " locally under .peerflow/");
  execute("npm", [
    "install",
    "--prefix",
    local,
    "--ignore-scripts",
    "--no-fund",
    "--no-audit",
    "--package-lock=false",
    "--no-save",
    pkg.packageManager,
  ]);
  if (execute(process.execPath, [bin, "--version"], true) !== version)
    throw new Error("pnpm version mismatch");
  return invoke;
}

function prepareCeriumSource() {
  const checkout = ".peerflow/cerium-0.25.0";
  const revision = "1d86e2fd89436819fc0038fae7514350da2af9a7";
  mkdirSync(".peerflow", { recursive: true });
  if (!existsSync(checkout)) {
    execute("git", [
      "clone",
      "--depth",
      "1",
      "--single-branch",
      "--branch",
      "v0.25.0",
      "https://github.com/CeriumHQ/cerium.git",
      checkout,
    ]);
  }
  if (
    execute("git", ["-C", checkout, "rev-parse", "HEAD"], true) !== revision ||
    execute("git", ["-C", checkout, "status", "--porcelain"], true) !== ""
  ) {
    throw new Error("Expected a clean Cerium v0.25.0 checkout. Existing files left untouched: " + checkout);
  }
  console.log(
    "Cerium source verified. Desktop app and signed-in CLIs are separate prerequisites for live tests.",
  );
}

try {
  if (major < 24 || (major === 24 && minor < 11)) throw new Error("Node.js 24.11+ is required");
  if (!execute("git", ["--version"], true))
    throw new Error("Git is required. Install Git and reopen your terminal.");
  if (!existsSync("pnpm-lock.yaml")) throw new Error("pnpm-lock.yaml is missing. Restore it from Git.");
  const pnpm = packageManager();
  pnpm(["install", "--frozen-lockfile", "--ignore-scripts", "--prod=false"]);
  pnpm(["run", "check"]);
  pnpm(["run", "test"]);
  execute(process.execPath, ["scripts/config.mjs", "--generate"]);
  if (process.argv.includes("--cerium")) prepareCeriumSource();
  console.log("PeerFlow ready. Rebuild on edits with npm run dev or pnpm run dev.");
  if (process.argv.includes("--demo")) execute(process.execPath, ["scripts/demo.mjs"]);
} catch (error) {
  console.error("PeerFlow setup failed:", error.message);
  process.exitCode = 1;
}
