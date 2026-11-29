// Single-file HTML report.
//
// One self-contained page: no network requests of any kind (no CDN, no web fonts, no images),
// so it opens from a USB stick or an air-gapped lab machine and looks the same. The only
// script on the page is the one inside the embedded flame graph.
//
// Visual language shared with the flame graph (svg.ts): warm bars are time on a CPU, hatched
// blue-gray bars are time spent blocked.
import { escapeXml } from "./svg.ts";
import type { Estimate, FunctionRow, ModuleResolution, ModuleStatus, ReportData } from "./types.ts";

export interface HtmlOptions {
  svg?: string;
  title?: string;
}

// ---- Tuning constants ----------------------------------------------------

const MAX_FUNCTION_ROWS = 20; // past the top 20 the shares are small and the table stops being a summary
const MAX_WAIT_ROWS = 20; // same reasoning for the list of blocking calls
const MAX_THREAD_ROWS = 32; // enough for every thread of a typical embedded process without a wall of rows

// ---- Colors --------------------------------------------------------------

export interface ReportTheme {
  bg: string; // page
  surface: string; // cards
  ink: string;
  muted: string;
  line: string; // borders and table rules
  track: string; // empty part of a share bar
  warm: string; // share bar: on a CPU
  cool: string; // share bar: blocked
  coolLine: string; // hatch on a blocked bar
  // The 95% range mark straddles the end of a bar, half on the fill and half on the empty
  // track, and no single color stands out on both. So it is a core with a thin edge in the
  // opposite tone: one of the two always shows.
  mark: string;
  markEdge: string;
  noteBg: string; // "things to know" card
  noteLine: string;
  okInk: string;
  okBg: string;
  warnInk: string;
  warnBg: string;
}

// Text pairs are checked for contrast in tests/host/html.test.ts.
export const REPORT_THEMES: { light: ReportTheme; dark: ReportTheme } = {
  light: {
    bg: "#f5f1ea",
    surface: "#fffdf9",
    ink: "#26201a",
    muted: "#665c52",
    line: "#e4dbcf",
    track: "#efe8dd",
    warm: "#f2a56e",
    cool: "#b4c4d5",
    coolLine: "#c4d1de",
    mark: "#3b2b1d",
    markEdge: "#fffdf9",
    noteBg: "#fcf4e1",
    noteLine: "#e3c170",
    okInk: "#2a6339",
    okBg: "#e3f0e4",
    warnInk: "#7d4a00",
    warnBg: "#faecc9",
  },
  dark: {
    bg: "#151210",
    surface: "#1e1a17",
    ink: "#efe8df",
    muted: "#aaa094",
    line: "#352e27",
    track: "#2c2621",
    warm: "#e39558",
    cool: "#8296ab",
    coolLine: "#8fa2b6",
    mark: "#fff4e6",
    markEdge: "#171310",
    noteBg: "#2a2314",
    noteLine: "#6f5720",
    okInk: "#a5dbb1",
    okBg: "#1f3325",
    warnInk: "#f2cd82",
    warnBg: "#3a2d12",
  },
};

function themeVars(t: ReportTheme): string {
  return (
    `--bg:${t.bg};--surface:${t.surface};--ink:${t.ink};--muted:${t.muted};--line:${t.line};--track:${t.track};` +
    `--warm:${t.warm};--cool:${t.cool};--cool-line:${t.coolLine};--mark:${t.mark};--mark-edge:${t.markEdge};` +
    `--note-bg:${t.noteBg};--note-line:${t.noteLine};--ok-ink:${t.okInk};--ok-bg:${t.okBg};` +
    `--warn-ink:${t.warnInk};--warn-bg:${t.warnBg};--nfl-bg:${t.surface}`
  );
}

const CSS = `
:root{${themeVars(REPORT_THEMES.light)}}
@media (prefers-color-scheme:dark){:root{${themeVars(REPORT_THEMES.dark)}}}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{max-width:1120px;margin:0 auto;padding:36px 24px 56px}
h1,h2,p,dl,dd,ul{margin:0}
ul{padding:0;list-style:none}
a{color:inherit}
.eyebrow{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
h1{font-size:28px;line-height:1.2;font-weight:650;margin-top:4px;overflow-wrap:anywhere}
.lede{color:var(--muted);margin-top:6px;max-width:70ch}
.tiles{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:24px}
.tile,.card{background:var(--surface);border:1px solid var(--line);border-radius:12px}
.tile{padding:14px 16px}
.tile dt{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.tile dd{font-size:22px;line-height:1.3;font-weight:600;margin-top:2px}
.tile p{font-size:13px;line-height:1.4;color:var(--muted);margin-top:4px}
.dot{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:var(--ok-ink);vertical-align:1px}
.dot.warn{background:var(--warn-ink)}
.card{margin-top:16px;padding:22px 24px}
.split-card h2{font-size:15px}
.split{display:flex;height:22px;margin-top:12px;border-radius:6px;overflow:hidden;background:var(--track)}
.split span{display:block;height:100%}
.split .run,.key.run,.bar.warm i{background:var(--warm)}
.split .wait,.key.wait,.bar.cool i{background:repeating-linear-gradient(45deg,var(--cool) 0 4px,var(--cool-line) 4px 6px)}
.split .wait{margin-left:2px}
.split-key{display:flex;flex-wrap:wrap;gap:6px 28px;margin-top:10px;font-size:14px}
.split-key strong{font-variant-numeric:tabular-nums}
.key{display:inline-block;width:12px;height:12px;border-radius:3px;margin-right:8px;vertical-align:-1px}
.notes{background:var(--note-bg);border-color:var(--note-line)}
.notes h2{display:flex;align-items:center;gap:10px}
.notes svg{flex:none;color:var(--warn-ink)}
.notes ul{margin-top:10px}
.notes li{position:relative;padding-left:18px;margin-top:6px}
.notes li::before{content:"";position:absolute;left:4px;top:.68em;width:5px;height:5px;border-radius:50%;background:var(--warn-ink)}
nav{display:flex;flex-wrap:wrap;gap:4px 18px;margin-top:20px;font-size:14px}
nav a{color:var(--muted);text-decoration:none;border-bottom:1px solid var(--line);padding-bottom:1px}
nav a:hover{color:var(--ink);border-color:var(--muted)}
h2{font-size:19px;line-height:1.3;font-weight:650}
.intro{color:var(--muted);margin-top:4px;max-width:78ch}
.how{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px 28px;margin-top:16px;padding:14px 16px;border-radius:8px;background:var(--bg);font-size:13.5px;line-height:1.5}
.how dt{font-weight:650}
.how dd{color:var(--muted)}
.quiet{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.flame{padding:8px 0 20px;overflow:hidden}
.flame .graph{margin:0 8px}
.flame svg{display:block;width:100%}
.flame .nfl-title{font-size:19px;font-weight:650}
.flame .intro{margin:6px 24px 0;font-size:13.5px}
table{width:100%;border-collapse:collapse;margin-top:16px;font-size:14px}
thead th,thead td{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);text-align:left;padding:0 12px 8px 0;border-bottom:1px solid var(--line);white-space:nowrap}
tbody th,tbody td{padding:10px 12px 10px 0;border-bottom:1px solid var(--line);vertical-align:middle;text-align:left;font-weight:400}
tbody tr:last-child th,tbody tr:last-child td{border-bottom:0}
thead th.num,td.num{text-align:right;padding-right:0}
td.num,td.range,.pct{font-variant-numeric:tabular-nums;white-space:nowrap}
td.range{color:var(--muted)}
col.c-share{width:36%}
col.c-range{width:150px}
col.c-num{width:96px}
.name{overflow-wrap:anywhere}
.mono{font:13px/1.45 ui-monospace,SFMono-Regular,"SF Mono",Menlo,Consolas,"Liberation Mono",monospace}
.sub{font-size:12.5px;line-height:1.4;color:var(--muted);overflow-wrap:anywhere}
.shares .name{margin-right:10px}
.mods .name,.mods .sub{display:block}
.mods .pill{margin-bottom:4px}
.share{display:flex;align-items:center;gap:12px}
.pct{flex:none;width:48px;text-align:right;font-weight:600}
.bar{position:relative;flex:1;min-width:40px;height:10px;border-radius:5px;background:var(--track);overflow:hidden}
.bar i{position:absolute;left:0;top:0;bottom:0;border-radius:5px}
.bar b{position:absolute;top:3px;height:4px;min-width:2px;border-radius:2px;background:var(--mark);box-shadow:0 0 0 1px var(--mark-edge)}
.pill{display:inline-block;padding:1px 10px;border-radius:999px;font-size:12.5px;font-weight:600;white-space:nowrap;color:var(--warn-ink);background:var(--warn-bg)}
.pill.ok{color:var(--ok-ink);background:var(--ok-bg)}
.more,.empty{color:var(--muted);font-size:13.5px;margin-top:12px}
.facts{display:grid;grid-template-columns:minmax(120px,max-content) 1fr;gap:8px 24px;margin-top:14px}
.facts dt{color:var(--muted)}
footer{margin-top:28px;color:var(--muted);font-size:13px;text-align:center}
@media (max-width:900px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr))}.how{grid-template-columns:1fr}}
@media (max-width:640px){
main{padding:24px 16px 40px}
h1{font-size:23px}
.card{padding:18px 16px}
.flame{padding:4px 0 16px}
.flame .graph{margin:0}
.flame .intro{margin:6px 16px 0}
.tile dd{font-size:19px}
table,tbody,tr{display:block}
colgroup{display:none}
thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
tbody tr{display:grid;grid-template-columns:1fr auto;gap:4px 12px;padding:12px 0;border-bottom:1px solid var(--line)}
tbody tr:last-child{border-bottom:0}
tbody th,tbody td{display:block;padding:0;border:0}
tbody th,td.wide{grid-column:1/-1}
td.range::before{content:"95% range: "}
td.count::after{content:" samples"}
td.num{text-align:right;color:var(--muted)}
.facts{grid-template-columns:1fr;gap:2px}
.facts dd{margin-bottom:8px}
}
`.trim();

// ---- Text ----------------------------------------------------------------

const esc = escapeXml;

function pct(share: number): string {
  const safe = Number.isFinite(share) ? Math.min(Math.max(share, 0), 1) : 0;
  return `${(safe * 100).toFixed(1)}%`;
}

function int(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ",");
}

function plural(n: number, one: string, many: string): string {
  return `${int(n)} ${n === 1 ? one : many}`;
}

function duration(seconds: number): string {
  if (!(seconds > 0)) return "0 s";
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  if (seconds < 120) return `${seconds.toFixed(1)} s`;
  return `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

// Plain-English meaning of each STATE_NAMES entry (format.ts).
const STATE_HELP: Readonly<Record<string, string>> = {
  UNKNOWN: "The state could not be read",
  RUNNING: "Running on a CPU",
  READY: "Ready to run, waiting for a free CPU",
  SEND: "Sent a message, waiting for the server to pick it up",
  RECEIVE: "Idle, waiting for a message to arrive",
  REPLY: "Waiting for a server to answer its message",
  MUTEX: "Waiting for a lock that another thread holds",
  CONDVAR: "Waiting for another thread to signal a condition",
  SEM: "Waiting on a semaphore",
  SLEEP: "Sleeping on a timer",
  JOIN: "Waiting for another thread to exit",
  SIGWAIT: "Waiting for a signal",
  INTR: "Waiting for a hardware interrupt",
  WAITPAGE: "Waiting for memory to be made available",
  STOPPED: "Stopped, for example by a debugger",
  RWLOCK: "Waiting for a reader/writer lock",
  MQUEUE: "Waiting on a message queue",
  OTHER: "Another kind of wait",
};

const MODULE_STATUS: Readonly<Record<ModuleStatus, { label: string; ok: boolean; text: string }>> = {
  ok: { label: "Names found", ok: true, text: "The local file is the same build that ran on the target." },
  missing: { label: "No local file", ok: false, text: "No copy was found on this machine, so its frames show as addresses." },
  mismatch: {
    label: "Different build",
    ok: false,
    text: "The local file is not the build that ran, so it was not used. Its frames show as addresses.",
  },
  forced: { label: "Used anyway", ok: false, text: "The local file is a different build but was used on request. Names may be wrong." },
  nobuildid: { label: "Not checked", ok: false, text: "There was no build ID to compare, so the names may be wrong." },
};

// ---- Pieces --------------------------------------------------------------

interface ShareRow {
  name: string;
  sub: string;
  mono: boolean;
  share: number;
  range: Estimate | null; // null when the row has no interval (threads)
  samples: number;
  tone: "warm" | "cool";
}

function bar(share: number, range: Estimate | null, tone: "warm" | "cool"): string {
  const clamp = (x: number): number => Math.min(Math.max(Number.isFinite(x) ? x : 0, 0), 1);
  const lo = range ? clamp(range.lo) : 0;
  const hi = range ? clamp(range.hi) : 0;
  const mark = range ? `<b style="left:${(lo * 100).toFixed(1)}%;width:${((hi - lo) * 100).toFixed(1)}%"></b>` : "";
  return (
    `<div class="share"><span class="pct">${pct(share)}</span>` +
    `<span class="bar ${tone}"><i style="width:${(clamp(share) * 100).toFixed(1)}%"></i>${mark}</span></div>`
  );
}

function shareTable(head: [string, string], rows: ShareRow[], withRange: boolean): string {
  const body = rows.map((r) => {
    const sub = r.sub ? `<span class="sub">${esc(r.sub)}</span>` : "";
    // Without a range the column stays, empty, so the bars line up with every other table.
    const range = withRange && r.range ? `<td class="range">${pct(r.range.lo)} to ${pct(r.range.hi)}</td>` : `<td></td>`;
    return (
      `<tr><th scope="row"><span class="name${r.mono ? " mono" : ""}">${esc(r.name)}</span>${sub}</th>` +
      `<td class="wide">${bar(r.share, r.range, r.tone)}</td>${range}<td class="num count">${int(r.samples)}</td></tr>`
    );
  });
  return (
    `<table class="shares"><colgroup><col><col class="c-share"><col class="c-range"><col class="c-num"></colgroup>` +
    `<thead><tr><th scope="col">${esc(head[0])}</th><th scope="col">${esc(head[1])}</th>` +
    `${withRange ? `<th scope="col">95% range</th>` : `<td></td>`}<th scope="col" class="num">Samples</th></tr></thead>` +
    `<tbody>\n${body.join("\n")}\n</tbody></table>`
  );
}

function capped<T>(rows: readonly T[], max: number, what: string): { rows: T[]; note: string } {
  if (rows.length <= max) return { rows: [...rows], note: "" };
  return { rows: rows.slice(0, max), note: `<p class="more">Showing the top ${max} of ${int(rows.length)} ${esc(what)}.</p>` };
}

function functionRows(rows: readonly FunctionRow[], which: "total" | "self"): ShareRow[] {
  return rows.map((f) => ({
    name: f.name,
    sub: f.module,
    mono: true,
    share: which === "total" ? f.totalShare.est : f.selfShare.est,
    range: which === "total" ? f.totalShare : f.selfShare,
    samples: which === "total" ? f.total : f.self,
    tone: "warm",
  }));
}

function section(id: string, title: string, intro: string, body: string): string {
  return `<section class="card" id="${id}">\n<h2>${esc(title)}</h2>\n<p class="intro">${intro}</p>\n${body}\n</section>`;
}

// A plain shape, not an emoji: a ring with an "i", drawn in the current text color.
const INFO_GLYPH =
  `<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="8.25" fill="none" ` +
  `stroke="currentColor" stroke-width="1.5"/><circle cx="10" cy="6.4" r="1.1" fill="currentColor"/>` +
  `<rect x="9.1" y="8.9" width="1.8" height="5.6" rx=".9" fill="currentColor"/></svg>`;

function recordingFacts(r: ReportData): string {
  const facts: [string, string][] = [];
  facts.push(["Finished", r.truncated ? "No. The end of the recording is missing." : "Yes, cleanly."]);
  facts.push(["Planned rate", `About ${int(r.hz)} samples per second for each thread.`]);
  // With no end-of-run summary the drop and cost counters were never written: say so rather
  // than print zeros that look like a clean run.
  if (r.truncated && r.dropped === 0 && r.samplerCpuShare === 0) {
    facts.push(["Dropped samples", "Unknown, because the summary at the end of the recording is missing."]);
    facts.push(["Sampler cost", "Unknown, for the same reason."]);
  } else {
    facts.push([
      "Dropped samples",
      r.dropped > 0
        ? `${plural(r.dropped, "planned sample was", "planned samples were")} skipped (${pct(r.dropShare)} of all planned samples), usually because the sampler fell behind.`
        : "None.",
    ]);
    facts.push(["Sampler cost", `The sampler itself used ${pct(r.samplerCpuShare)} of one CPU.`]);
  }
  const fc = r.flagCounts;
  const notes: [number, string][] = [
    [fc.truncated, "had a stack cut short, so outer callers may be missing"],
    [fc.ipinval, "had no usable stack because the thread's instruction address was invalid"],
    [fc.bridged, "had one caller guessed from the top of the stack (used for leaf functions)"],
    [fc.scanned, "were rebuilt by scanning the stack, so they are approximate"],
    [fc.held, "were taken while the thread was paused briefly, for an exact read"],
    [fc.reused, "reused the previous stack because the thread was still blocked in the same place"],
  ];
  for (const [n, text] of notes) {
    if (n > 0) facts.push(["Stack note", `${plural(n, "sample", "samples")} ${text}.`]);
  }
  return `<dl class="facts">\n${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("\n")}\n</dl>`;
}

function modulesTable(modules: readonly ModuleResolution[]): string {
  const rows = modules.map((m) => {
    const s = MODULE_STATUS[m.status] ?? MODULE_STATUS.missing;
    const name = basename(m.path);
    const path = name !== m.path ? `<span class="sub mono">${esc(m.path)}</span>` : "";
    const file = m.file ? `<span class="sub mono">Local file: ${esc(m.file)}</span>` : "";
    return (
      `<tr><th scope="row"><span class="name mono">${esc(name)}</span>${path}</th>` +
      `<td class="wide"><span class="pill${s.ok ? " ok" : ""}">${esc(s.label)}</span>` +
      `<span class="sub">${esc(s.text)}</span>${file}</td></tr>`
    );
  });
  return (
    `<table class="mods"><colgroup><col style="width:42%"><col></colgroup><thead><tr><th scope="col">Module</th>` +
    `<th scope="col">Function names</th></tr></thead><tbody>\n${rows.join("\n")}\n</tbody></table>`
  );
}

// ---- Page ----------------------------------------------------------------

export function renderReportHtml(r: ReportData, opts: HtmlOptions = {}): string {
  const title = opts.title ?? `Profile of ${r.source || "a recording"}`;
  const wall = r.mode === "wall";
  const total = r.samples;
  const share = (n: number): number => (total > 0 ? n / total : 0);

  // Summary tiles.
  const issues = r.warnings.length;
  const healthNote = [
    r.truncated ? "The recording was cut short" : "Finished cleanly",
    r.dropped > 0 ? `${pct(r.dropShare)} of planned samples dropped` : "nothing dropped",
  ].join(", ");
  const tiles =
    `<dl class="tiles">\n` +
    `<div class="tile"><dt>Mode</dt><dd>${wall ? "Wall-clock" : "CPU only"}</dd><p>${
      wall ? "Counts time spent waiting as well as time on a CPU." : "Counts only time on a CPU. Waiting is not recorded."
    }</p></div>\n` +
    `<div class="tile"><dt>Length</dt><dd>${duration(r.durationS)}</dd><p>Process ${esc(String(r.pid))} on the target.</p></div>\n` +
    `<div class="tile"><dt>Samples</dt><dd>${int(total)}</dd><p>A sample is one look at what a thread was doing. About ${int(r.hz)} were planned per second.</p></div>\n` +
    `<div class="tile"><dt>Run health</dt><dd><span class="dot${issues || r.truncated ? " warn" : ""}"></span>${
      issues ? plural(issues, "note", "notes") : r.truncated ? "Cut short" : "Clean run"
    }</dd><p>${esc(healthNote)}. <a href="#recording">Details</a></p></div>\n` +
    `</dl>`;

  // Running against not running, straight from the thread states.
  const running = r.states.find((s) => s.state === "RUNNING")?.samples ?? 0;
  const split =
    wall && total > 0 && r.states.length > 0
      ? `<section class="card split-card" id="split">\n<h2>Where the time went</h2>\n` +
        `<div class="split" role="img" aria-label="${pct(share(running))} running on a CPU, ${pct(share(total - running))} not running">` +
        `<span class="run" style="width:${(share(running) * 100).toFixed(1)}%"></span>` +
        `<span class="wait" style="flex:1"></span></div>\n` +
        `<p class="split-key"><span><span class="key run"></span>Running on a CPU <strong>${pct(share(running))}</strong></span>` +
        `<span><span class="key wait"></span>Not running: blocked, waiting or sleeping <strong>${pct(share(total - running))}</strong></span></p>\n</section>`
      : "";

  const notes =
    issues > 0
      ? `<section class="card notes" id="notes">\n<h2>${INFO_GLYPH}Things to know about this recording</h2>\n<ul>\n` +
        `${r.warnings.map((w) => `<li>${esc(w)}</li>`).join("\n")}\n</ul>\n</section>`
      : "";

  // The graph draws its own title, so the section heading is kept for screen readers and the
  // outline only; showing both would say "Flame graph" twice.
  const flame = opts.svg
    ? `<section class="card flame" id="flame">\n<h2 class="quiet">Flame graph</h2>\n` +
      // The XML declaration is only valid at the start of a file, so it is dropped here.
      `<div class="graph">${opts.svg.replace(/^\s*<\?xml[^>]*\?>\s*/, "").trimEnd()}</div>\n` +
      `<p class="intro">The whole recording in one picture. Warm boxes are code running on a CPU, colored by the module it ` +
      `belongs to. Hatched blue-gray boxes are time a thread spent blocked, drawn on top of the call that was waiting.</p>\n</section>`
    : "";

  const how =
    `<dl class="how">\n` +
    `<div><dt>Share</dt><dd>Percent of all samples. The bar shows the same number.</dd></div>\n` +
    `<div><dt>95% range</dt><dd>If the program were recorded again, the true share would fall inside this range about ` +
    `19 times out of 20. A wide range means too few samples to be sure. The small mark near the end of each bar shows it.</dd></div>\n` +
    `<div><dt>Samples</dt><dd>The raw count behind the share.</dd></div>\n</dl>`;

  const byTotal = capped(r.topTotal, MAX_FUNCTION_ROWS, "functions");
  const totalSection = section(
    "total",
    "Top functions by total time",
    `<strong>Total</strong>: share of samples where this function was anywhere on the stack, so it includes everything it called. ` +
      `Start here to find the expensive parts of the program.`,
    how +
      (byTotal.rows.length > 0
        ? shareTable(["Function", "Total"], functionRows(byTotal.rows, "total"), true) + byTotal.note
        : `<p class="empty">No functions were recorded.</p>`),
  );

  const bySelf = capped(r.topSelf, MAX_FUNCTION_ROWS, "functions");
  const selfSection = section(
    "self",
    "Top functions by self time",
    `<strong>Self</strong>: share of samples where this function was the innermost one, either running its own code or ` +
      `waiting in a call it made. This is where the time is actually spent.`,
    bySelf.rows.length > 0
      ? shareTable(["Function", "Self"], functionRows(bySelf.rows, "self"), true) + bySelf.note
      : `<p class="empty">No functions were recorded.</p>`,
  );

  const waits = capped(r.waits, MAX_WAIT_ROWS, "waits");
  const waitSection = section(
    "waiting",
    "Time spent waiting",
    wall
      ? `Share of samples where a thread was blocked: not using a CPU, waiting for something else. Each row says what the ` +
          `thread was waiting for and which function was waiting. A CPU-only profiler cannot see any of this.`
      : `This was a CPU-only recording, which skips threads that are blocked. Record in wall-clock mode to see where a program waits.`,
    waits.rows.length > 0
      ? shareTable(
          ["Waiting for", "Share"],
          waits.rows.map((w) => ({
            name: w.label,
            sub: w.caller ? `in ${w.caller}` : "",
            mono: true,
            share: w.share.est,
            range: w.share,
            samples: w.samples,
            tone: "cool",
          })),
          true,
        ) + waits.note
      : `<p class="empty">${wall ? "No blocked time was seen in this recording." : "Nothing to show."}</p>`,
  );

  const stateSection = section(
    "states",
    "What the threads were doing",
    `Share of samples spent in each thread state. A state is what the QNX kernel says a thread is doing at that moment.`,
    r.states.length > 0
      ? shareTable(
          ["State", "Share"],
          r.states.map((s) => ({
            name: s.state,
            sub: STATE_HELP[s.state] ?? "",
            mono: false,
            share: s.share.est,
            range: s.share,
            samples: s.samples,
            tone: s.state === "RUNNING" ? "warm" : "cool",
          })),
          true,
        )
      : `<p class="empty">No samples were recorded.</p>`,
  );

  const threads = capped(r.threads, MAX_THREAD_ROWS, "threads");
  const threadSection = section(
    "threads",
    "Threads",
    `How many samples came from each thread, and its share of all samples.`,
    threads.rows.length > 0
      ? shareTable(
          ["Thread", "Share"],
          threads.rows.map((t) => ({
            name: t.name || `thread ${t.tid}`,
            sub: t.name ? `thread ${t.tid}` : "",
            mono: false,
            share: share(t.samples),
            range: null,
            samples: t.samples,
            tone: "warm",
          })),
          false,
        ) + threads.note
      : `<p class="empty">No threads were recorded.</p>`,
  );

  const moduleSection = section(
    "modules",
    "Modules and function names",
    `A module is the program itself or a shared library it loaded. Function names come from a copy of each module on this ` +
      `machine, and only if it is the same build that ran on the target.`,
    r.modules.length > 0 ? modulesTable(r.modules) : `<p class="empty">No modules were recorded.</p>`,
  );

  const recordingSection = section(
    "recording",
    "How the recording went",
    `Facts about the run itself, so you can judge how far to trust the numbers above.`,
    recordingFacts(r),
  );

  const links: [string, string][] = [];
  if (flame) links.push(["flame", "Flame graph"]);
  links.push(["total", "Total time"], ["self", "Self time"], ["waiting", "Waiting"], ["states", "States"]);
  links.push(["threads", "Threads"], ["modules", "Modules"], ["recording", "Recording"]);

  return [
    `<!doctype html>`,
    `<html lang="en">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1">`,
    `<meta name="color-scheme" content="light dark">`,
    `<title>${esc(title)}</title>`,
    `<style>${CSS}</style>`,
    `</head>`,
    `<body>`,
    `<main>`,
    `<header>`,
    `<p class="eyebrow">ntoflame profile report</p>`,
    `<h1>${esc(title)}</h1>`,
    `<p class="lede">Recorded from process ${esc(String(r.pid))} into ${esc(r.source || "a recording")}: ` +
      `${plural(total, "sample", "samples")} over ${duration(r.durationS)}.</p>`,
    tiles,
    `<nav aria-label="Sections">${links.map(([id, text]) => `<a href="#${id}">${text}</a>`).join("")}</nav>`,
    `</header>`,
    notes,
    split,
    flame,
    totalSection,
    selfSection,
    waitSection,
    stateSection,
    threadSection,
    moduleSection,
    recordingSection,
    `<footer>Made by ntoflame. This page is one file with nothing to download, so it works offline.</footer>`,
    `</main>`,
    `</body>`,
    `</html>`,
    ``,
  ]
    .filter((part, i, all) => part !== "" || i === all.length - 1)
    .join("\n");
}
