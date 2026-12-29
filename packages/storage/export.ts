import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync, lstatSync } from "node:fs";
import { dirname } from "node:path";
import { check } from "../core/protocol.js";

export function exportSpec(file: string, content: string, expected = "new") {
  mkdirSync(dirname(file), { recursive: true });
  const digest = () => {
    if (!existsSync(file)) return "new";
    check(lstatSync(file).isFile(), "INVALID_TARGET");
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  };
  const next = createHash("sha256").update(content).digest("hex");
  if (digest() === next) return next;
  const tmp = file + "." + randomUUID();
  writeFileSync(tmp, content, { flag: "wx" });
  try {
    check(digest() === expected, "SPEC_FILE_CHANGED");
    renameSync(tmp, file);
    return next;
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
}
