// Grades one accuracy run (scripts/qnx-accuracy.sh) against the pass rules in
// docs/design.md section 6.1. Reads the report JSON and the per-thread folded
// stacks in the given folder and prints a Markdown table, one row per rule.
//
//   node scripts/grade-accuracy.ts evidence/accuracy/2cpu
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { wilson } from "../host/src/stats.ts";
import type { ReportData } from "../host/src/types.ts";

const dir = process.argv[2];
if (dir === undefined) {
  process.stderr.write("usage: grade-accuracy.ts DIR\n");
  process.exit(2);
}

interface Line {
  tid: string;
  frames: string[]; // outermost first, the wait leaf (if any) last
  n: number;
}

function folded(name: string): Line[] | null {
  const p = join(dir!, `${name}.folded.txt`);
  if (!existsSync(p)) return null;
  const out: Line[] = [];
  for (const raw of readFileSync(p, "utf8").split("\n")) {
    const cut = raw.lastIndexOf(" ");
    if (cut < 0) continue;
    const [tid = "", ...frames] = raw.slice(0, cut).split(";");
    out.push({ tid, frames, n: Number(raw.slice(cut + 1)) });
  }
  return out;
}

function reportOf(name: string): ReportData | null {
  const p = join(dir!, `${name}.report.json`);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as ReportData) : null;
}

const sum = (ls: Line[]): number => ls.reduce((a, l) => a + l.n, 0);
const pct = (x: number): string => `${(100 * x).toFixed(1)}%`;
const range = (k: number, n: number): string => {
  const w = wilson(k, n);
  return `${pct(w.est)} (95% range ${pct(w.lo)} to ${pct(w.hi)}; ${k} of ${n} samples)`;
};

const rows: string[] = [];
const row = (pass: boolean | null, rule: string, measured: string, file: string): void => {
  rows.push(`| ${pass === null ? "MISSING" : pass ? "PASS" : "FAIL"} | ${rule} | ${measured} | \`${file}\` |`);
};

// Run health, quoted with every result: the shares mean less if many ticks were lost.
function health(name: string): string {
  const r = reportOf(name);
  if (!r) return "";
  return ` Agent: ${r.samples} samples, ${pct(r.dropShare)} of ticks skipped, ${pct(r.samplerCpuShare)} of one CPU, ${r.flagCounts.truncated} stacks cut short.`;
}

// 1. spin: 70% in spin_a. CPU mode counts only running samples, which is the claim.
{
  const r = reportOf("spin-cpu");
  const a = r?.topTotal.find((x) => x.name === "spin_a");
  if (!r || !a) row(null, "spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70%", "no spin_a row", "spin-cpu.report.json");
  else {
    const e = a.totalShare;
    const ok = Math.abs(e.est - 0.7) <= 0.03 && e.lo <= 0.7 && 0.7 <= e.hi;
    row(ok, "spin: `spin_a` share within 3 points of 70%, and the 95% range contains 70%",
      `${pct(e.est)} (95% range ${pct(e.lo)} to ${pct(e.hi)}; ${a.total} of ${r.samples} samples).${health("spin-cpu")}`, "spin-cpu.report.json");
  }
}

// 2. reply: the client thread is REPLY-blocked on its own process under client_call.
{
  const ls = folded("reply-wall");
  const rule = "reply: at least 90% of the client thread's samples are `[REPLY: waiting on nftarget]` under `client_call`";
  if (!ls) row(null, rule, "no folded file", "reply-wall.folded.txt");
  else {
    const clientTids = new Set(ls.filter((l) => l.frames.includes("client_call")).map((l) => l.tid));
    const client = ls.filter((l) => clientTids.has(l.tid));
    const hit = client.filter((l) => l.frames.includes("client_call") && l.frames.at(-1) === "[REPLY: waiting on nftarget]");
    const n = sum(client);
    const k = sum(hit);
    row(n > 0 && k / n >= 0.9, rule, `${n > 0 ? range(k, n) : "no client samples"}.${health("reply-wall")}`, "reply-wall.folded.txt");
  }
}

// 3. libc: mutex waits show under libc_work, and worker stacks reach worker_main.
{
  const ls = folded("libc-wall");
  const ruleA = "libc: `[MUTEX: ...]` leaves appear under `libc_work`";
  const ruleB = "libc: at least 95% of worker-thread samples reach `worker_main`";
  if (!ls) {
    row(null, ruleA, "no folded file", "libc-wall.folded.txt");
    row(null, ruleB, "no folded file", "libc-wall.folded.txt");
  } else {
    const workers = ls.filter((l) => !/\btid 1\)?$/.test(l.tid)); // tid 1 is main; labels are "tid N" or "name (tid N)"
    const n = sum(workers);
    const mutex = workers.filter((l) => l.frames.includes("libc_work") && (l.frames.at(-1) ?? "").startsWith("[MUTEX"));
    const reach = workers.filter((l) => l.frames.includes("worker_main"));
    row(sum(mutex) > 0, ruleA, n > 0 ? range(sum(mutex), n) : "no worker samples", "libc-wall.folded.txt");
    row(n > 0 && sum(reach) / n >= 0.95, ruleB, `${n > 0 ? range(sum(reach), n) : "no worker samples"}.${health("libc-wall")}`, "libc-wall.folded.txt");
  }
}

// 4. fsync: the wait leaf under fsync_work names the filesystem server.
{
  const ls = folded("fsync-wall");
  const rule = "fsync: wait leaves under `fsync_work` name the filesystem server process";
  if (!ls) row(null, rule, "no folded file", "fsync-wall.folded.txt");
  else {
    const workers = ls.filter((l) => l.frames.includes("worker_main"));
    const n = sum(workers);
    const byLeaf = new Map<string, number>();
    for (const l of workers) {
      const leaf = l.frames.at(-1) ?? "";
      if (l.frames.includes("fsync_work") && /^\[(REPLY|SEND): /.test(leaf)) byLeaf.set(leaf, (byLeaf.get(leaf) ?? 0) + l.n);
    }
    const named = [...byLeaf].filter(([leaf]) => !/ pid -?\d+\]$/.test(leaf)).sort((a, b) => b[1] - a[1]);
    const text = named.map(([leaf, k]) => `\`${leaf}\` ${range(k, n)}`).join("; ");
    row(named.length > 0, rule, `${text || "no named server leaf"}.${health("fsync-wall")}`, "fsync-wall.folded.txt");
  }
}

// 5. contend: two threads that never block share one CPU. The truth is the
// kernel's own CPU clock for each thread, printed by nftarget when it stops.
{
  const ls = folded("contend-wall");
  const p = join(dir, "contend-wall.truth.txt");
  const m = existsSync(p) ? /running_1 ([\d.]+) running_2 ([\d.]+) running_both ([\d.]+)/.exec(readFileSync(p, "utf8")) : null;
  const rule = "contend: RUNNING share of two threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5";
  if (!ls || !m) row(null, rule, "no folded file or no truth line", "contend-wall.folded.txt");
  else {
    const workers = ls.filter((l) => l.frames.includes("contend_work"));
    const running = (x: Line[]): number => sum(x.filter((l) => !(l.frames.at(-1) ?? "").startsWith("[")));
    const tids = [...new Set(workers.map((l) => l.tid))].sort();
    const per = tids.map((t) => workers.filter((l) => l.tid === t));
    const n = sum(workers);
    const k = running(workers);
    const truthBoth = Number(m[3]);
    const truthEach = [Number(m[1]), Number(m[2])];
    const each = per.map((x) => (sum(x) > 0 ? running(x) / sum(x) : 0));
    const ok = n > 0 && tids.length === 2 && Math.abs(k / n - truthBoth) <= 0.03 &&
      each.every((e, i) => Math.abs(e - (truthEach[i] ?? 0)) <= 0.05);
    row(ok, rule,
      `${n > 0 ? range(k, n) : "no worker samples"} RUNNING, the rest READY; the threads' own clocks say ${pct(truthBoth)}. ` +
        `Per thread: ${each.map((e, i) => `${pct(e)} measured against ${pct(truthEach[i] ?? 0)}`).join(", ")}.${health("contend-wall")}`,
      "contend-wall.folded.txt");
  }
}

// 6. contend3: three threads that never block share one CPU. Same grading as 5,
// with three threads: the case where the agent's choice among several
// candidates in one tick matters most.
{
  const ls = folded("contend3-wall");
  const p = join(dir, "contend3-wall.truth.txt");
  const m = existsSync(p)
    ? /running_1 ([\d.]+) running_2 ([\d.]+) running_3 ([\d.]+) running_all ([\d.]+)/.exec(readFileSync(p, "utf8"))
    : null;
  const rule = "contend3: RUNNING share of three threads that share one CPU within 3 points of the threads' own CPU clocks, and each thread within 5";
  if (!ls || !m) row(null, rule, "no folded file or no truth line", "contend3-wall.folded.txt");
  else {
    const workers = ls.filter((l) => l.frames.includes("contend_work"));
    const running = (x: Line[]): number => sum(x.filter((l) => !(l.frames.at(-1) ?? "").startsWith("[")));
    const tids = [...new Set(workers.map((l) => l.tid))].sort();
    const per = tids.map((t) => workers.filter((l) => l.tid === t));
    const n = sum(workers);
    const k = running(workers);
    const truthAll = Number(m[4]);
    const truthEach = [Number(m[1]), Number(m[2]), Number(m[3])];
    const each = per.map((x) => (sum(x) > 0 ? running(x) / sum(x) : 0));
    const ok = n > 0 && tids.length === 3 && Math.abs(k / n - truthAll) <= 0.03 &&
      each.every((e, i) => Math.abs(e - (truthEach[i] ?? 0)) <= 0.05);
    row(ok, rule,
      `${n > 0 ? range(k, n) : "no worker samples"} RUNNING, the rest READY; the threads' own clocks say ${pct(truthAll)}. ` +
        `Per thread: ${each.map((e, i) => `${pct(e)} measured against ${pct(truthEach[i] ?? 0)}`).join(", ")}.${health("contend3-wall")}`,
      "contend3-wall.folded.txt");
  }
}

const setup = existsSync(join(dir, "setup.txt")) ? readFileSync(join(dir, "setup.txt"), "utf8").trim() : "";
process.stdout.write(
  `# Accuracy run: ${dir.replaceAll("\\", "/").split("/").filter(Boolean).slice(-2).join("/")}\n\n` +
    "Planted workloads (`probes/nftarget.c`) recorded on QNX 8.0 by the real agent and graded by\n" +
    "`scripts/grade-accuracy.ts` against the rules in `docs/design.md` section 6.1. Shares only.\n\n" +
    (setup === "" ? "" : "```\n" + setup + "\n```\n\n") +
    "| Result | Rule | Measured | File |\n|---|---|---|---|\n" +
    rows.join("\n") +
    "\n",
);
