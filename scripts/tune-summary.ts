// Sums up tune sessions by arm (docs/tune.md, "the ablation").
//
//   node scripts/tune-summary.ts DIR PREFIX_A PREFIX_B
//
// Reads every DIR/<PREFIX>*.jsonl session log and the DIR/<same name>.tally.c
// beside it. For each session: how many of the four seeded issues were fixed
// (an issue counts when the function it lives in differs from the original
// in the session's final, accepted source), and the session's whole speedup
// (the product of the accepted ratios). For each arm: the mean of both with a
// seeded bootstrap 95% interval over its sessions. With six sessions an arm
// this is evidence, not proof.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rng } from "../host/src/stats.ts";

const [dir = "", ...prefixes] = process.argv.slice(2);
if (dir === "" || prefixes.length === 0) {
  console.error("usage: node scripts/tune-summary.ts DIR PREFIX [PREFIX ...]");
  process.exit(2);
}
const original = readFileSync(fileURLToPath(new URL("../demo/tally/tally.c", import.meta.url)), "utf8");

// The text of one function: from its first line to the first line that is just "}".
function fn(src: string, head: string): string {
  const i = src.indexOf(head);
  if (i < 0) return "";
  const j = src.indexOf("\n}\n", i);
  return src.slice(i, j < 0 ? src.length : j);
}
const ISSUES: [string, string[]][] = [
  ["linear search (find_group)", ["static struct group *find_group("]],
  ["bubble sort (sort_groups)", ["static void sort_groups("]],
  ["sscanf (number)", ["static long number("]],
  ["rescan and copy (field, add_record)", ["static char *field(", "static int add_record("]],
];

interface Row { name: string; found: string[]; speedup: number; experiments: number; accepted: number }

function load(name: string): Row {
  const log = readFileSync(join(dir, `${name}.jsonl`), "utf8").trim().split("\n").filter((l) => l !== "")
    .map((l) => JSON.parse(l) as { decision: string; ratio: { est: number } | null });
  const final = readFileSync(join(dir, `${name}.tally.c`), "utf8");
  const found = ISSUES.filter(([, heads]) => heads.some((h) => fn(final, h) !== fn(original, h))).map(([n]) => n);
  const acc = log.filter((e) => e.decision === "accepted");
  return { name, found, speedup: acc.reduce((p, e) => p * (e.ratio?.est ?? 1), 1), experiments: log.length, accepted: acc.length };
}

function meanCi(xs: number[], seed: number): string {
  const mean = (a: number[]): number => a.reduce((s, x) => s + x, 0) / a.length;
  if (xs.length < 2) return `${mean(xs).toFixed(2)} (one session: no interval)`;
  const rand = rng(seed);
  const ms: number[] = [];
  for (let i = 0; i < 10000; i++) ms.push(mean(xs.map(() => xs[Math.floor(rand() * xs.length)]!)));
  ms.sort((a, b) => a - b);
  return `${mean(xs).toFixed(2)} (95% ${ms[250]!.toFixed(2)} to ${ms[9749]!.toFixed(2)})`;
}

for (const p of prefixes) {
  const names = readdirSync(dir).filter((f) => f.startsWith(p) && f.endsWith(".jsonl")).map((f) => f.slice(0, -6)).sort();
  const rows = names.map(load);
  console.log(`arm ${p}: ${rows.length} sessions`);
  for (const r of rows) {
    console.log(`  ${r.name}: ${r.accepted} of ${r.experiments} patches accepted, ${r.found.length} of 4 seeded issues fixed` +
      `${r.found.length > 0 ? ` (${r.found.join("; ")})` : ""}, whole speedup ${r.speedup.toFixed(2)}`);
  }
  if (rows.length > 0) {
    console.log(`  seeded issues fixed per session, mean: ${meanCi(rows.map((r) => r.found.length), 1)}`);
    console.log(`  whole speedup per session, mean: ${meanCi(rows.map((r) => r.speedup), 2)}`);
  }
}
