// M3.2: scripts/fetch-sources.sh pins SQLite by version and SHA3-256. The
// script itself downloads, so it is not run here; this checks the pins are
// well formed and, when the sources have been fetched, that they still match.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const script = readFileSync(`${repo}scripts/fetch-sources.sh`, "utf8");
const pin = (name: string): string => {
  const m = new RegExp(`^${name}=(\\S+)$`, "m").exec(script);
  assert.ok(m?.[1] !== undefined, `${name} is set`);
  return m[1];
};

test("the script pins a version and two SHA3-256 hashes", () => {
  assert.match(pin("SQLITE_VERSION"), /^3\.\d+\.\d+$/);
  const [maj, min, patch] = pin("SQLITE_VERSION").split(".").map(Number);
  assert.equal(pin("SQLITE_ZIP"), `sqlite-amalgamation-${maj}${String(min).padStart(2, "0")}${String(patch).padStart(2, "0")}00.zip`);
  assert.match(pin("SQLITE_SHA3"), /^[0-9a-f]{64}$/);
  assert.match(pin("SPEEDTEST_SHA3"), /^[0-9a-f]{64}$/);
  assert.match(script, /ci=version-\$SQLITE_VERSION/, "speedtest1.c comes from the same version as the amalgamation");
});

const dir = `${repo}third_party/sqlite`;
test("fetched sources match the pins", { skip: process.env.NTOFLAME_REQUIRE_QNX_FIXTURES !== "1" && !existsSync(`${dir}/speedtest1.c`) && "run scripts/fetch-sources.sh first" }, () => {
  const sha3 = createHash("sha3-256").update(readFileSync(`${dir}/speedtest1.c`)).digest("hex");
  assert.equal(sha3, pin("SPEEDTEST_SHA3"));
  assert.equal(readFileSync(`${dir}/VERSION`, "utf8").trim(), pin("SQLITE_VERSION"));
  assert.match(readFileSync(`${dir}/sqlite3.h`, "utf8"), new RegExp(`#define SQLITE_VERSION\\s+"${pin("SQLITE_VERSION").replaceAll(".", "\\.")}"`));
});
