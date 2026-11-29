// Fails when the C and TypeScript halves of the NFL1 contract drift apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as fmt from "../../host/src/format.ts";

const headerPath = fileURLToPath(new URL("../../target/include/nfl_format.h", import.meta.url));
const header = readFileSync(headerPath, "utf8");

function cDefines(src: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of src.matchAll(/^#define\s+(NFL_[A-Z0-9_]+)\s+(\S+)/gm)) {
    out.set(m[1]!, m[2]!);
  }
  return out;
}

function cValue(raw: string): number | string {
  if (raw.startsWith('"')) return raw.slice(1, -1);
  return Number.parseInt(raw.replace(/u$/i, ""), raw.startsWith("0x") ? 16 : 10);
}

const defines = cDefines(header);
const tsExports = fmt as unknown as Record<string, unknown>;

test("every C define has an equal TypeScript export", () => {
  assert.ok(defines.size >= 40, `expected at least 40 defines, found ${defines.size}`);
  for (const [name, raw] of defines) {
    if (name === "NFL_FORMAT_H") continue;
    assert.ok(name in tsExports, `${name} is missing from host/src/format.ts`);
    assert.equal(tsExports[name], cValue(raw), `${name} differs`);
  }
});

test("every TypeScript constant exists in the C header", () => {
  for (const name of Object.keys(tsExports)) {
    if (!name.startsWith("NFL_")) continue;
    assert.ok(defines.has(name), `${name} is missing from nfl_format.h`);
  }
});

test("every state code has a leaf label entry", () => {
  for (let st = 0; st < fmt.NFL_ST_COUNT; st++) {
    assert.ok(st in fmt.LEAF_LABELS, `state ${st} has no leaf label`);
  }
  assert.equal(fmt.LEAF_LABELS[fmt.NFL_ST_RUNNING], null);
  assert.match(fmt.LEAF_LABELS[fmt.NFL_ST_REPLY] ?? "", /\{server\}/);
});

test("every state code has a short name", () => {
  assert.equal(fmt.STATE_NAMES.length, fmt.NFL_ST_COUNT);
  assert.equal(fmt.STATE_NAMES[fmt.NFL_ST_REPLY], "REPLY");
});
