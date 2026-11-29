import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  NFL_SF_BRIDGED,
  NFL_SF_TRUNCATED,
  NFL_ST_REPLY,
  NFL_ST_SEM,
} from "../../host/src/format.ts";
import { renderReportHtml } from "../../host/src/html.ts";
import { renderReportText, report } from "../../host/src/report.ts";
import { wilson } from "../../host/src/stats.ts";
import { buildProfile, repeat } from "./helpers/profile-build.ts";

const goldenDir = fileURLToPath(new URL("../fixtures/golden/", import.meta.url));

// Compares against tests/fixtures/golden/<name>. Run with UPDATE_GOLDEN=1 to rewrite, then review the diff.
function golden(name: string, actual: string): void {
  const path = goldenDir + name;
  if (process.env["UPDATE_GOLDEN"] === "1") {
    mkdirSync(goldenDir, { recursive: true });
    writeFileSync(path, actual);
  }
  assert.equal(actual, readFileSync(path, "utf8"), `${name} differs from the golden file`);
}

const MAIN = ["main", "worker_main"];

function busyWallProfile() {
  return buildProfile(
    [
      ...repeat(500, [...MAIN, "spin_a"], { tid: 2 }),
      ...repeat(200, [...MAIN, "spin_b"], { tid: 2 }),
      ...repeat(100, [...MAIN, "recurse", "recurse", "recurse"], { tid: 3, flags: NFL_SF_BRIDGED }),
      ...repeat(100, [...MAIN, "write@libc.so.6", "[REPLY: waiting on fs-sim]"], { tid: 3, state: NFL_ST_REPLY }),
      ...repeat(50, [...MAIN, "[SEM: waiting on a semaphore]"], { tid: 1, state: NFL_ST_SEM }),
      ...repeat(50, ["main", "memcpy+0x1a2f@libc.so.6"], { tid: 1, flags: NFL_SF_TRUNCATED }),
    ],
    {
      source: "demo.nfl",
      hz: 499,
      threads: { "1": "main", "2": "worker", "3": "io_helper" },
      modules: [
        { path: "/proc/boot/libc.so.6", file: null, status: "missing" },
        { path: "/usr/bin/demo", file: "/sysroot/usr/bin/demo", status: "mismatch" },
      ],
      end: { ticks: 1000, dropped: 30, elapsedNs: 2_004_000_000, samplerCpuNs: 6_012_000 },
    },
  );
}

test("report counts self, total and recursion once", () => {
  const r = report(busyWallProfile());
  assert.equal(r.samples, 1000);
  const byName = new Map(r.topTotal.map((f) => [f.name, f]));
  assert.equal(byName.get("main")?.total, 1000);
  assert.equal(byName.get("main")?.self, 0);
  assert.equal(byName.get("worker_main")?.total, 950);
  assert.equal(byName.get("spin_a")?.self, 500);
  assert.equal(byName.get("recurse")?.total, 100, "recursion counts once per sample");
  assert.equal(byName.get("recurse")?.self, 100);
  assert.equal(byName.get("memcpy+0x1a2f")?.self, 50, "unresolved frames count as functions");
  // Waiting samples charge their self time to the function that was waiting, not to the label.
  assert.equal(byName.get("write")?.self, 100);
  assert.equal(byName.get("worker_main")?.self, 50);
  assert.ok(![...byName.keys()].some((k) => k.startsWith("[")), "leaf labels are not functions");
});

test("report shares carry Wilson intervals over all samples", () => {
  const r = report(busyWallProfile());
  const spinA = r.topSelf.find((f) => f.name === "spin_a")!;
  assert.deepEqual(spinA.selfShare, wilson(500, 1000));
  assert.deepEqual(spinA.totalShare, wilson(500, 1000));
});

test("report orders by count then name, and honors top", () => {
  const r = report(busyWallProfile());
  assert.deepEqual(
    r.topSelf.map((f) => f.name),
    ["spin_a", "spin_b", "recurse", "write", "memcpy+0x1a2f", "worker_main"],
  );
  // write ties recurse at 100 and memcpy ties worker_main at 50: name ascending breaks both.
  assert.deepEqual(r.topSelf.map((f) => f.self), [500, 200, 100, 100, 50, 50]);
  assert.equal(report(busyWallProfile(), { top: 2 }).topTotal.length, 2);
});

test("report groups waits by label and caller, and states and threads by count", () => {
  const r = report(busyWallProfile());
  assert.deepEqual(
    r.waits.map((w) => [w.label, w.caller, w.samples]),
    [
      ["[REPLY: waiting on fs-sim]", "write", 100],
      ["[SEM: waiting on a semaphore]", "worker_main", 50],
    ],
  );
  assert.deepEqual(r.states.map((s) => [s.state, s.samples]), [["RUNNING", 850], ["REPLY", 100], ["SEM", 50]]);
  assert.deepEqual(r.threads.map((t) => [t.tid, t.name, t.samples]), [
    [2, "worker", 700],
    [3, "io_helper", 200],
    [1, "main", 100],
  ]);
});

test("report health numbers come from the END record", () => {
  const r = report(busyWallProfile());
  assert.equal(r.durationS, 2.004);
  assert.equal(r.dropped, 30);
  assert.equal(r.dropShare, 30 / 1030);
  assert.equal(r.samplerCpuShare, 6_012_000 / 2_004_000_000);
  assert.equal(r.flagCounts.bridged, 100);
  assert.equal(r.flagCounts.truncated, 50);
  assert.equal(r.flagCounts.held, 0);
});

test("report without an END record uses the last sample time and warns", () => {
  const p = buildProfile(repeat(10, ["main", "f"]), { end: null, hz: 10 });
  const r = report(p);
  assert.equal(r.durationS, 0.9);
  assert.equal(r.dropped, 0);
  assert.equal(r.dropShare, 0);
  assert.equal(r.samplerCpuShare, 0);
  assert.equal(r.truncated, true);
  assert.deepEqual(r.warnings, ["The run did not finish cleanly, so the end of the recording may be missing."]);
});

test("report warnings: drops over 1%, module problems, cpu mode", () => {
  const r = report(busyWallProfile());
  assert.deepEqual(r.warnings, [
    "30 of 1,030 sampling ticks (2.9%) were dropped, so the numbers below rest on fewer samples than planned.",
    "No symbols for libc.so.6, frames show as offsets.",
    "demo did not match the build on the target, so its function names may be wrong.",
  ]);

  const quiet = buildProfile(repeat(100, ["main", "f"]), {
    mode: "cpu",
    end: { ticks: 1000, dropped: 10 }, // 0.99% of ticks: under the 1% warning line
    modules: [
      { path: "/lib/liba.so", file: null, status: "nobuildid" },
      { path: "/lib/libb.so", file: "/x/libb.so", status: "forced" },
      { path: "/lib/libc.so", file: "/x/libc.so", status: "ok" },
    ],
  });
  const w = report(quiet).warnings;
  assert.equal(w.length, 3);
  assert.match(w[0]!, /^liba\.so has no build ID/);
  assert.match(w[1]!, /^libb\.so did not match the build on the target/);
  assert.match(w[2]!, /only time on the CPU, so time spent blocked or waiting is not shown/);
});

test("report of an empty profile does not divide by zero", () => {
  const r = report(buildProfile([], { end: { ticks: 0, elapsedNs: 0 } }));
  assert.equal(r.samples, 0);
  assert.equal(r.topSelf.length, 0);
  assert.equal(r.samplerCpuShare, 0);
  assert.equal(r.dropShare, 0);
  assert.ok(renderReportText(r).includes("Nothing to show."));
});

test("text report matches the golden file for a busy wall-clock run", () => {
  const text = renderReportText(report(busyWallProfile()));
  golden("report-wall.txt", text);
});

test("text report matches the golden file for a truncated CPU run", () => {
  const p = buildProfile(
    [
      ...repeat(60, ["main", "compute"]),
      ...repeat(40, ["main", "a_function_with_a_very_long_name_".repeat(4) + "end@a_module_with_a_long_name.so"]),
    ],
    { source: "cpu run.nfl", mode: "cpu", hz: 100, end: null },
  );
  golden("report-cpu-truncated.txt", renderReportText(report(p)));
});

test("names from the target cannot put control characters into the text or HTML report", () => {
  const esc = "\x1b[2J";
  const prof = buildProfile(
    [
      ...repeat(60, ["main", `evil${esc}fn@lib${esc}.so`], { tid: 1 }),
      ...repeat(40, ["main", `caller${esc}`, `[REPLY: waiting on srv${esc}]`], { tid: 2, state: NFL_ST_REPLY }),
    ],
    {
      source: `run${esc}.nfl`,
      hz: 499,
      threads: { "1": `thread${esc}\x9b31m`, "2": "ok" },
      modules: [{ path: `/proc/boot/lib${esc}.so`, file: null, status: "missing" }],
    },
  );
  const r = report(prof);
  const text = renderReportText(r);
  assert.doesNotMatch(text, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/, "only the line breaks are raw");
  assert.match(text, /thread\\x1b\[2J\\x9b31m/, "the thread name shows its escape as text");
  assert.match(text, /evil\\x1b\[2Jfn/);
  assert.match(text, /\[REPLY: waiting on srv\\x1b\[2J\]  in caller\\x1b\[2J/);
  assert.match(text, /ntoflame report for run\\x1b\[2J\.nfl/);
  assert.match(text, /No symbols for lib\\x1b\[2J\.so/);
  const html = renderReportHtml(r);
  assert.doesNotMatch(html, /\x1b|\x9b/, "the HTML report has no raw escape either");
});

test("text report fits in 100 columns", () => {
  for (const line of renderReportText(report(busyWallProfile())).split("\n")) {
    assert.ok(line.length <= 100, `line is ${line.length} columns: ${line}`);
  }
});
