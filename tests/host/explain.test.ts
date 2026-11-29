// Tests explain: input building, reply parsing, the check against the report, and an end-to-end run on a recorded reply.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AiError } from "../../host/src/ai/client.ts";
import { buildExplainInput, checkSuggestions, explain, parseSuggestions, renderExplain } from "../../host/src/explain.ts";
import type { Suggestion } from "../../host/src/explain.ts";
import { sampleFolded, sampleReport } from "./helpers/sample-report.ts";

const sug = (over: Partial<Suggestion> = {}): Suggestion => ({
  function: "parse_line",
  share: 41.2,
  kind: "cpu",
  why: "why",
  try: "try",
  ...over,
});

// ---- buildExplainInput ----------------------------------------------------

test("buildExplainInput: report tables, wait note and folded stacks are in the text", () => {
  const text = buildExplainInput(sampleReport, sampleFolded);
  assert.match(text, /Profile of tally\.nfl/);
  assert.match(text, /1\. parse_line \(tally\): self 41\.2% \[38\.2-44\.3\], total 55\.0%/);
  assert.match(text, /time blocked in QNX message passing, not CPU/);
  assert.match(text, /\[REPLY: waiting on fs-sim\], caller read_record: 32\.0%/);
  assert.match(text, /main;parse_line 412/);
  assert.match(text, /\(5 of 5;/);
});

test("buildExplainInput: keeps only the most frequent folded lines, highest count first", () => {
  const folded = ["a;x 1", "a;y 50", "a;z 7", "a;w 300"].join("\n");
  const text = buildExplainInput(sampleReport, folded, { maxFoldedLines: 2 });
  assert.match(text, /\(2 of 4;/);
  const tail = text.split("\n").slice(-3, -1);
  assert.deepEqual(tail, ["a;w 300", "a;y 50"]);
  assert.ok(!text.includes("a;x 1"));
});

test("buildExplainInput: default limit is 200 folded lines", () => {
  const folded = Array.from({ length: 250 }, (_, i) => `a;f${i} ${i + 1}`).join("\n");
  const text = buildExplainInput(sampleReport, folded);
  assert.match(text, /\(200 of 250;/);
  assert.ok(text.includes("a;f249 250"));
  assert.ok(!text.includes("a;f0 1\n"));
});

test("buildExplainInput: says so when there are no waits and passes warnings on", () => {
  const text = buildExplainInput({ ...sampleReport, waits: [], warnings: ["libfoo.so was not found"], truncated: true }, "");
  assert.match(text, /\(none\)/);
  assert.match(text, /libfoo\.so was not found/);
  assert.match(text, /cut short/);
});

// ---- parseSuggestions -----------------------------------------------------

const goodJson = JSON.stringify({ suggestions: [sug(), sug({ function: "spin_a", share: 12, kind: "wait" })] });

test("parseSuggestions: plain JSON", () => {
  const out = parseSuggestions(goodJson);
  assert.equal(out.length, 2);
  assert.equal(out[0]!.function, "parse_line");
  assert.equal(out[1]!.kind, "wait");
});

test("parseSuggestions: fenced JSON, with and without a language tag", () => {
  assert.equal(parseSuggestions("```json\n" + goodJson + "\n```").length, 2);
  assert.equal(parseSuggestions("Here you go:\n```\n" + goodJson + "\n```\nDone.").length, 2);
});

test("parseSuggestions: an empty list is fine; more than five are cut to the first five", () => {
  assert.deepEqual(parseSuggestions('{"suggestions":[]}'), []);
  const seven = JSON.stringify({ suggestions: Array.from({ length: 7 }, (_, i) => sug({ function: `f${i}` })) });
  const out = parseSuggestions(seven);
  assert.equal(out.length, 5);
  assert.equal(out[4]!.function, "f4");
});

test("parseSuggestions: anything else is BAD_RESPONSE", () => {
  const bad = (e: unknown) => e instanceof AiError && e.code === "BAD_RESPONSE";
  assert.throws(() => parseSuggestions("I think you should optimize parse_line."), bad);
  assert.throws(() => parseSuggestions("{broken"), bad);
  assert.throws(() => parseSuggestions('{"results":[]}'), bad);
  assert.throws(() => parseSuggestions('{"suggestions":"none"}'), bad);
  assert.throws(() => parseSuggestions('{"suggestions":[{"function":"f","share":"41","kind":"cpu","why":"w","try":"t"}]}'), bad);
  assert.throws(() => parseSuggestions('{"suggestions":[{"function":"f","share":4,"kind":"io","why":"w","try":"t"}]}'), bad);
  assert.throws(() => parseSuggestions('{"suggestions":[{"function":"f","share":4,"kind":"cpu","why":"w"}]}'), bad);
  assert.throws(() => parseSuggestions('{"suggestions":[null]}'), bad);
});

// ---- checkSuggestions -----------------------------------------------------

test("checkSuggestions: keeps a cpu suggestion that matches self share, total share or a 1-point rounding", () => {
  const { kept, dropped } = checkSuggestions(
    [sug(), sug({ share: 55 }), sug({ share: 41 }), sug({ share: 42.1 })],
    sampleReport,
  );
  assert.equal(kept.length, 4);
  assert.equal(dropped.length, 0);
});

test("checkSuggestions: keeps a wait suggestion by label or by caller", () => {
  const { kept, dropped } = checkSuggestions(
    [
      sug({ kind: "wait", function: "[REPLY: waiting on fs-sim]", share: 32 }),
      sug({ kind: "wait", function: "read_record", share: 32.4 }),
    ],
    sampleReport,
  );
  assert.equal(kept.length, 2);
  assert.equal(dropped.length, 0);
});

test("checkSuggestions: drops an unknown function with a plain reason", () => {
  const { kept, dropped } = checkSuggestions([sug({ function: "compute_checksum", share: 9 })], sampleReport);
  assert.equal(kept.length, 0);
  assert.equal(dropped[0]!.reason, 'Not in the profile: "compute_checksum" is not one of the functions in the report.');
});

test("checkSuggestions: drops a share more than 1 point off and says what the report gives", () => {
  const { kept, dropped } = checkSuggestions([sug({ share: 30 })], sampleReport);
  assert.equal(kept.length, 0);
  assert.equal(dropped[0]!.reason, 'The report gives "parse_line" 41.2% self and 55.0% total, not 30.0%.');
  // Just past the line: 41.2 + 1.01 is out, 41.2 + 1.0 is in.
  assert.equal(checkSuggestions([sug({ share: 42.3 })], sampleReport).kept.length, 0);
  assert.equal(checkSuggestions([sug({ share: 42.2 })], sampleReport).kept.length, 1);
});

test("checkSuggestions: kind must match where the name appears", () => {
  const asWait = checkSuggestions([sug({ kind: "wait", function: "parse_line", share: 41.2 })], sampleReport);
  assert.equal(asWait.kept.length, 0);
  assert.match(asWait.dropped[0]!.reason, /not a wait label or a caller of a wait/);
  const asCpu = checkSuggestions([sug({ kind: "cpu", function: "[REPLY: waiting on fs-sim]", share: 32 })], sampleReport);
  assert.equal(asCpu.kept.length, 0);
});

test("checkSuggestions: a wrong wait share is dropped", () => {
  const { dropped } = checkSuggestions([sug({ kind: "wait", function: "read_record", share: 60 })], sampleReport);
  assert.equal(dropped[0]!.reason, 'The report gives the wait on "read_record" 32.0%, not 60.0%.');
});

// ---- explain, end to end in replay mode ------------------------------------

test("explain: replay with the recorded reply keeps three suggestions and drops the invented one", async () => {
  const res = await explain(sampleReport, sampleFolded);
  assert.equal(res.promptId, "explain.v1");
  assert.equal(res.model, "claude-opus-5-5");
  assert.equal(res.origin, "replay");
  assert.deepEqual(
    res.kept.map((s) => s.function),
    ["parse_line", "[REPLY: waiting on fs-sim]", "spin_a"],
  );
  assert.equal(res.dropped.length, 1);
  assert.equal(res.dropped[0]!.s.function, "compute_checksum");
});

test("explain: a changed report has no recorded reply, and the error names the file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ntoflame-explain-"));
  try {
    await assert.rejects(explain(sampleReport, sampleFolded, { repliesDir: dir }), (e: unknown) => {
      return e instanceof AiError && e.code === "NO_REPLY" && /explain\.v1-[0-9a-f]{16}\.json/.test(e.message);
    });
    await assert.rejects(explain(sampleReport, "other;stack 1\n"), (e: unknown) => e instanceof AiError && e.code === "NO_REPLY");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("renderExplain: prompt id and model first, kept suggestions, then the left-out section", async () => {
  const text = renderExplain(await explain(sampleReport, sampleFolded));
  const lines = text.split("\n");
  assert.equal(lines[0], "explain.v1 | claude-opus-5-5 | recorded reply");
  assert.match(text, /the Why and Try lines are Claude's ideas and were not checked/);
  assert.match(
    text,
    /1\. parse_line \(41\.2%, cpu, checked against the report\)\n {3}Why \(Claude, not checked\): .*\n {3}Try \(Claude, not checked\): /,
  );
  assert.match(text, /2\. \[REPLY: waiting on fs-sim\] \(32\.0%, waiting, checked against the report\)/);
  assert.match(
    text,
    /Left out \(these did not match the report\):\n- compute_checksum \(9\.0%\): Not in the profile: "compute_checksum" is not one of the functions in the report\./,
  );
});

test("renderExplain escapes control characters in the model's strings", () => {
  const evil = { function: "f\x1b[2J", share: 10, kind: "cpu" as const, why: "line one\nline two\x07", try: "a\x9bb" };
  const text = renderExplain({
    promptId: "explain.v1",
    model: "m\x1b]0;x\x07",
    origin: "live",
    kept: [evil],
    dropped: [{ s: evil, reason: 'Not in the profile: "f\x1b[2J"' }],
  });
  assert.doesNotMatch(text, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/, "only newlines survive");
  assert.match(text, /1\. f\\x1b\[2J \(10\.0%/);
  assert.match(text, /Why \(Claude, not checked\): line one line two\\x07\n/, "the model's line break becomes a space");
  assert.match(text, /Try \(Claude, not checked\): a\\x9bb\n/);
  assert.match(text, /^explain\.v1 \| m\\x1b\]0;x\\x07 \| live\n/);
});

test("renderExplain: nothing kept, nothing dropped", () => {
  const text = renderExplain({ promptId: "explain.v1", model: "m", origin: "live", kept: [], dropped: [] });
  assert.match(text, /^explain\.v1 \| m \| live\n/);
  assert.match(text, /No suggestions passed the check/);
  assert.ok(!text.includes("Left out"));
});
