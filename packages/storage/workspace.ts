import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, lstatSync, existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { check } from "../core/protocol.js";

export function repository(root: string) {
  const path = execFileSync("git",["-C",root,"rev-parse","--path-format=absolute","--git-common-dir"],{encoding:"utf8"}).trim();
  return realpathSync.native(path);
}

export function inspect(root: string) {
  const git = (...args: string[]) => execFileSync("git", ["-C",root,...args], { encoding:"utf8", maxBuffer: 32*1024*1024 });
  check(realpathSync.native(git("rev-parse","--show-toplevel").trim()) === realpathSync.native(root), "REPOSITORY_ROOT_REQUIRED");
  check(!git("ls-files","-u"), "MERGE_CONFLICT");
  const paths = git("ls-files","-z","--cached","--others","--exclude-standard").split("\0").filter(Boolean);
  const files: Record<string,string> = Object.create(null);
  for (const p of paths) {
    const file = join(root,p);
    if (!existsSync(file)) continue;
    check(lstatSync(file).isFile(), "UNSUPPORTED_FILE");
    files[p] = createHash("sha256").update(readFileSync(file)).digest("hex");
  }
  return files;
}
export function delta(before: Record<string,string>, after: Record<string,string>) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(p => before[p] !== after[p]).sort();
}
