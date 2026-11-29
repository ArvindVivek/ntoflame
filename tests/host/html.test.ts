// HTML report: sections, escaping, offline guarantee and golden files.
// Regenerate the golden files after an intended change with:
//   UPDATE_GOLDEN=1 node --test tests/host/html.test.ts
// report-demo.html embeds tests/fixtures/golden/flame-demo.svg, so regenerate that one first
// (tests/host/svg.test.ts) when the flame graph changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { REPORT_THEMES, renderReportHtml } from "../../host/src/html.ts";
import type { Estimate, FunctionRow, ReportData } from "../../host/src/types.ts";

// ---- Fixtures ------------------------------------------------------------

// Wilson 95% interval, so the hand-built rows carry believable ranges.
function est(k: number, n: number): Estimate {
  const z = 1.96;
  const p = k / n;
  const center = p + (z * z) / (2 * n);
  const half = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const denom = 1 + (z * z) / n;
  return { est: p, lo: Math.max(0, (center - half) / denom), hi: Math.min(1, (center + half) / denom) };
}

const N = 1000;

function fn(name: string, module: string, self: number, total: number): FunctionRow {
  return { name, module, self, total, selfShare: est(self, N), totalShare: est(total, N) };
}

const LIBC = "libc.so.6";
const functions: FunctionRow[] = [
  fn("_start", "ioheavy", 0, 610),
  fn("main", "ioheavy", 0, 610),
  fn("run_queries", "ioheavy", 0, 610),
  fn("MsgSendv", LIBC, 440, 440),
  fn("writer_main", "ioheavy", 0, 390),
  fn("read_block", "ioheavy", 0, 300),
  fn("flush_log", "ioheavy", 0, 270),
  fn("read", LIBC, 0, 260),
  fn("write", LIBC, 0, 180),
  fn("parse_row", "ioheavy", 140, 140),
  fn("pthread_cond_wait", LIBC, 120, 120),
  fn("hash_key", "ioheavy", 90, 90),
  fn("lock_cache", "ioheavy", 0, 80),
  fn("pthread_mutex_lock", LIBC, 80, 80),
  fn("format_line", "ioheavy", 70, 70),
  fn("memcpy", LIBC, 40, 40),
  fn("libc.so.6+0x1a2f", LIBC, 20, 20),
];

// The same run as the flame graph golden: a main thread that parses and reads, a writer
// thread that mostly waits on the file system server.
const demo: ReportData = {
  source: "ioheavy.nfl",
  mode: "wall",
  pid: 4242,
  hz: 499,
  samples: N,
  durationS: 2.03,
  truncated: false,
  dropped: 12,
  dropShare: 12 / 1012,
  samplerCpuShare: 0.004,
  flagCounts: { held: 360, reused: 590, truncated: 0, bridged: 14, scanned: 0, ipinval: 0 },
  threads: [
    { tid: 1, name: "main", samples: 610 },
    { tid: 2, name: "writer", samples: 390 },
  ],
  states: [
    { state: "REPLY", samples: 440, share: est(440, N) },
    { state: "RUNNING", samples: 360, share: est(360, N) },
    { state: "CONDVAR", samples: 120, share: est(120, N) },
    { state: "MUTEX", samples: 80, share: est(80, N) },
  ],
  topSelf: functions.filter((f) => f.self > 0).sort((a, b) => b.self - a.self),
  topTotal: functions,
  waits: [
    { label: "[REPLY: waiting on fs-sim]", caller: "MsgSendv", samples: 440, share: est(440, N) },
    { label: "[CONDVAR: waiting for a signal]", caller: "pthread_cond_wait", samples: 120, share: est(120, N) },
    { label: "[MUTEX: waiting for a lock]", caller: "pthread_mutex_lock", samples: 80, share: est(80, N) },
  ],
  modules: [
    { path: "/data/ioheavy", file: "build/ioheavy", status: "ok" },
    { path: "/usr/lib/libc.so.6", file: "qnx800/target/qnx/x86_64/usr/lib/libc.so.6", status: "ok" },
    { path: "/usr/lib/libfsclient.so.1", file: null, status: "missing" },
  ],
  warnings: [
    "12 of 1,012 sampling ticks (1.2%) were dropped, so the numbers below rest on fewer samples than planned.",
    "No symbols for libfsclient.so.1, frames show as offsets.",
  ],
};

// A CPU-only run that was cut short: no waits, no end summary, every module status.
const plain: ReportData = {
  source: "spin.nfl",
  mode: "cpu",
  pid: 77,
  hz: 99,
  samples: 200,
  durationS: 0.4,
  truncated: true,
  dropped: 0,
  dropShare: 0,
  samplerCpuShare: 0,
  flagCounts: { held: 0, reused: 0, truncated: 3, bridged: 0, scanned: 5, ipinval: 1 },
  threads: [{ tid: 1, name: "", samples: 200 }],
  states: [{ state: "RUNNING", samples: 200, share: est(200, 200) }],
  topSelf: [
    { name: "spin_a", module: "spin", self: 150, total: 150, selfShare: est(150, 200), totalShare: est(150, 200) },
    { name: "spin_b", module: "spin", self: 50, total: 50, selfShare: est(50, 200), totalShare: est(50, 200) },
  ],
  topTotal: [
    { name: "main", module: "spin", self: 0, total: 200, selfShare: est(0, 200), totalShare: est(200, 200) },
    { name: "spin_a", module: "spin", self: 150, total: 150, selfShare: est(150, 200), totalShare: est(150, 200) },
    { name: "spin_b", module: "spin", self: 50, total: 50, selfShare: est(50, 200), totalShare: est(50, 200) },
  ],
  waits: [],
  modules: [
    { path: "/data/spin", file: "build/spin", status: "forced" },
    { path: "/usr/lib/libm.so.3", file: "sysroot/libm.so.3", status: "mismatch" },
    { path: "libold.so", file: "sysroot/libold.so", status: "nobuildid" },
  ],
  warnings: ["The run did not finish cleanly, so the end of the recording may be missing."],
};

function goldenPath(name: string): string {
  return fileURLToPath(new URL(`../fixtures/golden/${name}`, import.meta.url));
}

function checkGolden(name: string, actual: string): void {
  const path = goldenPath(name);
  if (process.env["UPDATE_GOLDEN"] === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual);
  }
  assert.ok(existsSync(path), `${name} is missing; run with UPDATE_GOLDEN=1 to create it`);
  assert.equal(actual, readFileSync(path, "utf8"));
}

const flameSvg = readFileSync(goldenPath("flame-demo.svg"), "utf8");

// ---- Helpers -------------------------------------------------------------

const VOID = new Set(["meta", "col", "input", "br", "hr", "img", "link"]);

/** Checks that every tag is closed in order. Style and script bodies are skipped as raw text. */
function checkBalanced(html: string): Map<string, number> {
  const counts = new Map<string, number>();
  const stack: string[] = [];
  const body = html
    .replace(/<style>[\s\S]*?<\/style>/g, "<style></style>")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/g, "<script></script>");
  for (const m of body.matchAll(/<(\/?)([A-Za-z][A-Za-z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g)) {
    const name = m[2]!;
    if (m[1] === "/") {
      assert.equal(stack.pop(), name, `</${name}> closes the wrong element near offset ${m.index}`);
    } else {
      counts.set(name, (counts.get(name) ?? 0) + 1);
      if (!VOID.has(name) && !m[3]!.trimEnd().endsWith("/")) stack.push(name);
    }
  }
  assert.deepEqual(stack, [], "every element is closed");
  return counts;
}

function textOf(html: string): string {
  return html
    .replace(/<style>[\s\S]*?<\/style>/g, "")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

function sectionOf(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  assert.ok(start > 0, `section #${id} is missing`);
  const end = html.indexOf("</section>", start);
  return html.slice(start, end);
}

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// ---- Tests ---------------------------------------------------------------

test("the page is one well-formed HTML document", () => {
  for (const html of [renderReportHtml(demo, { svg: flameSvg }), renderReportHtml(demo), renderReportHtml(plain)]) {
    assert.ok(html.startsWith('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">'));
    assert.ok(html.endsWith("</html>\n"));
    const counts = checkBalanced(html);
    assert.equal(counts.get("html"), 1);
    assert.equal(counts.get("main"), 1);
    assert.equal(counts.get("h1"), 1);
    assert.match(html, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
  }
});

test("every section is present, in reading order", () => {
  const html = renderReportHtml(demo, { svg: flameSvg });
  const ids = ["notes", "split", "flame", "total", "self", "waiting", "states", "threads", "modules", "recording"];
  let last = 0;
  for (const id of ids) {
    const at = html.indexOf(`<section class="card`, last);
    assert.ok(at > 0, `section #${id} is missing`);
    assert.match(html.slice(at, at + 80), new RegExp(` id="${id}">`), `expected #${id} next`);
    last = at + 1;
  }
  const text = textOf(html);
  for (const heading of [
    "Things to know about this recording", "Where the time went", "Flame graph", "Top functions by total time",
    "Top functions by self time", "Time spent waiting", "What the threads were doing", "Threads",
    "Modules and function names", "How the recording went",
  ]) {
    assert.ok(text.includes(heading), `heading "${heading}"`);
  }
  // The navigation links point at sections that exist.
  for (const m of html.matchAll(/<a href="#([a-z]+)"/g)) assert.ok(html.includes(` id="${m[1]}"`), `#${m[1]}`);
});

test("the summary says what was profiled, how, for how long, and how the run went", () => {
  const text = textOf(renderReportHtml(demo));
  assert.ok(text.includes("Profile of ioheavy.nfl"));
  assert.ok(text.includes("Recorded from process 4242 into ioheavy.nfl: 1,000 samples over 2.0 s."));
  assert.ok(text.includes("Mode Wall-clock Counts time spent waiting as well as time on a CPU."));
  assert.ok(text.includes("Length 2.0 s"));
  assert.ok(text.includes("Samples 1,000"));
  assert.ok(text.includes("Run health 2 notes Finished cleanly, 1.2% of planned samples dropped. Details"));
  assert.ok(text.includes("Running on a CPU 36.0%"));
  assert.ok(text.includes("Not running: blocked, waiting or sleeping 64.0%"));

  const clean = textOf(renderReportHtml({ ...demo, warnings: [], dropped: 0, dropShare: 0 }));
  assert.ok(clean.includes("Run health Clean run Finished cleanly, nothing dropped."));
  assert.ok(!clean.includes("Things to know"));

  const cpu = textOf(renderReportHtml(plain));
  assert.ok(cpu.includes("Mode CPU only Counts only time on a CPU. Waiting is not recorded."));
  assert.ok(cpu.includes("Length 400 ms"));
  assert.ok(cpu.includes("The recording was cut short"));
  assert.ok(!cpu.includes("Where the time went"), "the running/waiting split only makes sense in wall-clock mode");
});

test("every column is explained in plain English at first use", () => {
  const text = textOf(renderReportHtml(demo));
  assert.ok(text.includes("Total : share of samples where this function was anywhere on the stack"));
  assert.ok(text.includes("Self : share of samples where this function was the innermost one"));
  assert.ok(text.includes("95% range If the program were recorded again, the true share would fall inside this range about 19 times out of 20."));
  assert.ok(text.includes("Samples The raw count behind the share."));
  assert.ok(text.includes("A sample is one look at what a thread was doing."));
  assert.ok(text.includes("A module is the program itself or a shared library it loaded."));
  assert.ok(text.includes("A state is what the QNX kernel says a thread is doing at that moment."));
  const html = renderReportHtml(demo);
  assert.ok(html.indexOf('class="how"') < html.indexOf("<table"), "the explanation comes before the first table");
});

test("function tables show the share, the 95% range in words and the sample count", () => {
  const html = renderReportHtml(demo);
  const total = sectionOf(html, "total");
  assert.ok(total.includes('<span class="name mono">run_queries</span><span class="sub">ioheavy</span>'));
  assert.ok(total.includes('<span class="pct">61.0%</span><span class="bar warm"><i style="width:61.0%"></i><b style="left:57.9%;width:6.0%"></b></span>'));
  assert.ok(total.includes('<td class="range">57.9% to 64.0%</td><td class="num count">610</td>'));
  const self = sectionOf(html, "self");
  assert.ok(self.indexOf("MsgSendv") < self.indexOf("parse_row"));
  assert.ok(!self.includes(">run_queries<"), "functions with no self time are not listed");
  assert.ok(self.includes('<td class="range">41.0% to 47.1%</td><td class="num count">440</td>'));
});

test("waiting time uses the cool blocked style and names the caller", () => {
  const waiting = sectionOf(renderReportHtml(demo), "waiting");
  assert.ok(waiting.includes('<span class="name mono">[REPLY: waiting on fs-sim]</span><span class="sub">in MsgSendv</span>'));
  assert.ok(waiting.includes('<span class="pct">44.0%</span><span class="bar cool">'));
  assert.ok(!waiting.includes('class="bar warm"'));
  assert.ok(waiting.includes("A CPU-only profiler cannot see any of this."));
  const cpu = sectionOf(renderReportHtml(plain), "waiting");
  assert.ok(cpu.includes("This was a CPU-only recording"));
  assert.ok(!cpu.includes("<table"));
});

test("states carry a plain-English meaning; only RUNNING is drawn warm", () => {
  const states = sectionOf(renderReportHtml(demo), "states");
  assert.ok(states.includes('<span class="name">REPLY</span><span class="sub">Waiting for a server to answer its message</span>'));
  assert.ok(states.includes('<span class="name">RUNNING</span><span class="sub">Running on a CPU</span>'));
  assert.equal(states.split('class="bar warm"').length - 1, 1);
  assert.equal(states.split('class="bar cool"').length - 1, 3);
});

test("threads show their share of samples; unnamed threads fall back to the id", () => {
  const threads = sectionOf(renderReportHtml(demo), "threads");
  assert.ok(threads.includes('<span class="name">main</span><span class="sub">thread 1</span>'));
  assert.ok(threads.includes('<span class="pct">61.0%</span>'));
  assert.ok(!threads.includes("95% range"));
  assert.ok(sectionOf(renderReportHtml(plain), "threads").includes('<span class="name">thread 1</span></th>'));
});

test("modules show their symbol status in words", () => {
  const modules = sectionOf(renderReportHtml(demo), "modules");
  assert.ok(modules.includes('<span class="name mono">libc.so.6</span><span class="sub mono">/usr/lib/libc.so.6</span>'));
  assert.ok(modules.includes('<span class="pill ok">Names found</span>'));
  assert.ok(modules.includes('<span class="pill">No local file</span>'));
  assert.ok(modules.includes("Local file: build/ioheavy"));
  const other = sectionOf(renderReportHtml(plain), "modules");
  for (const label of ["Used anyway", "Different build", "Not checked"]) assert.ok(other.includes(`<span class="pill">${label}</span>`));
  assert.ok(other.includes('<span class="name mono">libold.so</span></th>'), "a bare name is not repeated as a path");
});

test("warnings are shown near the top, one per line", () => {
  const html = renderReportHtml(demo);
  const notes = sectionOf(html, "notes");
  assert.equal(notes.split("<li>").length - 1, 2);
  assert.ok(notes.includes("<li>No symbols for libfsclient.so.1, frames show as offsets.</li>"));
  assert.ok(html.indexOf('id="notes"') < html.indexOf('id="total"'));
});

test("the recording section reports drops, sampler cost and stack notes", () => {
  const text = textOf(sectionOf(renderReportHtml(demo), "recording"));
  assert.ok(text.includes("Finished Yes, cleanly."));
  assert.ok(text.includes("12 planned samples were skipped (1.2% of all planned samples)"));
  assert.ok(text.includes("The sampler itself used 0.4% of one CPU."));
  assert.ok(text.includes("360 samples were taken while the thread was paused briefly, for an exact read."));
  assert.ok(text.includes("590 samples reused the previous stack because the thread was still blocked in the same place."));
  assert.ok(!text.includes("cut short"), "zero counts are not listed");

  const cut = textOf(sectionOf(renderReportHtml(plain), "recording"));
  assert.ok(cut.includes("Finished No. The end of the recording is missing."));
  assert.ok(cut.includes("Dropped samples Unknown, because the summary at the end of the recording is missing."));
  assert.ok(cut.includes("1 sample had no usable stack"));
  assert.ok(cut.includes("3 samples had a stack cut short, so outer callers may be missing."));
});

test("all text is escaped", () => {
  const evil = '<script>alert("x")</script>&\'';
  const html = renderReportHtml(
    {
      ...demo,
      source: evil,
      threads: [{ tid: 1, name: evil, samples: 10 }],
      states: [{ state: evil, samples: 10, share: est(10, N) }],
      topSelf: [fn(evil, evil, 10, 10)],
      topTotal: [fn(evil, evil, 10, 10)],
      waits: [{ label: evil, caller: evil, samples: 10, share: est(10, N) }],
      modules: [{ path: `/lib/${evil}`, file: evil, status: "ok" }],
      warnings: [evil],
    },
    { title: evil },
  );
  assert.ok(!html.includes("<script>alert"));
  assert.ok(!html.includes('alert("x")'));
  assert.equal(html.split("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;").length - 1 >= 12, true);
  assert.equal(html.split("<script").length - 1, 0, "no script element without the flame graph");
  checkBalanced(html);
  assert.ok(html.includes("<title>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;</title>"));
});

test("the file asks for nothing from the network", () => {
  for (const html of [renderReportHtml(demo, { svg: flameSvg }), renderReportHtml(plain)]) {
    const withoutNamespaces = html.replace(/\sxmlns="http:\/\/www\.w3\.org\/(2000\/svg|1999\/xhtml)"/g, "");
    assert.ok(!/https?:\/\//i.test(withoutNamespaces), "no http:// or https:// reference");
    assert.ok(!/<(link|img|iframe|object|embed|audio|video|source|base)\b/i.test(html), "no element that loads a resource");
    assert.ok(!/\ssrc\s*=/i.test(html), "no src attribute");
    assert.ok(!/@import|@font-face/i.test(html), "no CSS import or web font");
    for (const m of html.matchAll(/url\(([^)]*)\)/g)) assert.equal(m[1], "#nfl-hatch", "only the in-file hatch pattern is referenced");
    for (const m of html.matchAll(/\shref="([^"]*)"/g)) assert.match(m[1]!, /^#[a-z]+$/, "links stay inside the page");
  }
});

test("the flame graph is embedded inline, without its XML declaration, only when given", () => {
  const withSvg = renderReportHtml(demo, { svg: flameSvg });
  assert.ok(!withSvg.includes("<?xml"));
  assert.equal(withSvg.split('<svg xmlns="http://www.w3.org/2000/svg" class="nfl-flame"').length - 1, 1);
  assert.ok(withSvg.includes('<a href="#flame">Flame graph</a>'));
  assert.ok(sectionOf(withSvg, "flame").includes("Hatched blue-gray boxes are time a thread spent blocked"));
  assert.ok(withSvg.includes("--nfl-bg:"), "the page hands its card color to the graph");

  const without = renderReportHtml(demo);
  assert.ok(!without.includes("nfl-flame"));
  assert.ok(!without.includes('id="flame"'));
  assert.ok(!without.includes('href="#flame"'));
});

test("percentages have exactly one decimal and counts have thousands separators", () => {
  const html = renderReportHtml({ ...demo, samples: 1_234_567 }, { svg: flameSvg });
  const shown = [...html.matchAll(/<span class="pct">([^<]*)<\/span>/g)].map((m) => m[1]!);
  assert.ok(shown.length > 30);
  for (const p of shown) assert.match(p, /^\d{1,3}\.\d%$/);
  for (const m of html.matchAll(/<td class="range">([^<]*)<\/td>/g)) assert.match(m[1]!, /^\d{1,3}\.\d% to \d{1,3}\.\d%$/);
  for (const m of textOf(html.replace(/<svg[\s\S]*<\/svg>/, "")).matchAll(/\d+(?:\.\d+)?%/g)) {
    assert.match(m[0], /^(\d+\.\d|95)%$/, `"${m[0]}" should have one decimal`);
  }
  assert.ok(textOf(html).includes("Samples 1,234,567"));
});

test("long tables are capped with a note", () => {
  const many = Array.from({ length: 45 }, (_, i) => fn(`f${i}`, "app", 45 - i, 45 - i));
  const html = renderReportHtml({ ...demo, topTotal: many, topSelf: many.slice(0, 20) });
  const total = sectionOf(html, "total");
  assert.equal(total.split("<tr><th scope=\"row\">").length - 1, 20);
  assert.ok(total.includes("Showing the top 20 of 45 functions."));
  assert.ok(!sectionOf(html, "self").includes("Showing the top"));
});

test("an empty report still renders every section", () => {
  const empty: ReportData = {
    ...demo, samples: 0, durationS: 0, dropped: 0, dropShare: 0, threads: [], states: [], topSelf: [], topTotal: [],
    waits: [], modules: [], warnings: [],
  };
  const html = renderReportHtml(empty);
  checkBalanced(html);
  for (const id of ["total", "self", "waiting", "states", "threads", "modules", "recording"]) sectionOf(html, id);
  assert.ok(html.includes("No blocked time was seen in this recording."));
  assert.ok(!html.includes("NaN"));
});

test("light and dark themes are both defined and readable", () => {
  const html = renderReportHtml(demo);
  assert.match(html, /@media \(prefers-color-scheme:dark\)\{:root\{--bg:#151210;/);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /@media \(max-width:640px\)/);
  for (const [name, t] of Object.entries(REPORT_THEMES)) {
    for (const bg of [t.bg, t.surface, t.noteBg]) {
      assert.ok(contrast(t.ink, bg) >= 7, `${name}: text on ${bg}`);
      assert.ok(contrast(t.muted, bg) >= 4.5, `${name}: muted text on ${bg} is ${contrast(t.muted, bg).toFixed(2)}`);
    }
    assert.ok(contrast(t.okInk, t.okBg) >= 4.5, `${name}: ok pill`);
    assert.ok(contrast(t.warnInk, t.warnBg) >= 4.5, `${name}: warning pill`);
    // The range mark is a core with an edge in the opposite tone, so one of them stands out
    // on any bar color, and the core stands out on the empty track.
    assert.ok(contrast(t.mark, t.markEdge) >= 10, `${name}: range mark core against its edge`);
    assert.ok(contrast(t.mark, t.track) >= 4.5, `${name}: range mark on the empty track`);
    for (const fill of [t.warm, t.cool, t.coolLine]) {
      assert.ok(Math.max(contrast(t.mark, fill), contrast(t.markEdge, fill)) >= 3, `${name}: range mark on ${fill}`);
    }
  }
});

test("the same input gives the same bytes", () => {
  assert.equal(renderReportHtml(demo, { svg: flameSvg }), renderReportHtml(demo, { svg: flameSvg }));
});

test("golden: wall-clock report with the flame graph", () => {
  checkGolden("report-demo.html", renderReportHtml(demo, { svg: flameSvg }));
});

test("golden: CPU-only report of a run that was cut short", () => {
  checkGolden("report-plain.html", renderReportHtml(plain, { title: "spin before the fix" }));
});
