import { resolve } from "node:path";
import { ReviewStore } from "../dist/storage/sqlite.js";
import { exportSpec } from "../dist/storage/export.js";
const [db, actor, sessionId, version, file = "docs/PROJECT_SPEC.md", expected] = process.argv.slice(2);
const store = new ReviewStore(resolve(db));
try {
  const { markdown } = store.run(actor, "get_committed_spec", { sessionId, version: Number(version) });
  console.log(exportSpec(resolve(file), markdown, expected));
} finally { store.close(); }
