// Runs one tune session on demo/tally (docs/tune.md).
//
//   node scripts/tune.ts --target local|qnx (--replies DIR | --live) [options]
//
//   --replies DIR        play back reply-1.json, reply-2.json, ... (no key, no network)
//   --live               ask the API (needs ANTHROPIC_API_KEY); one call per experiment
//   --save-replies DIR   with --live: write each reply there so the session can be replayed
//   --model M            with --live
//   --arm profile|source what the agent sees: the ntoflame profile of the current
//                        version and the source, or the source only (default source;
//                        profile needs --target qnx)
//   --experiments N      default 8
//   --runs N             runs per side in each comparison, default 15
//   --seed N             bootstrap seed, default 1
//   --out DIR            default evidence/tune
//   --name NAME          names the log files, default "session"
//
// Writes OUT/NAME.txt (the gate log), OUT/NAME.jsonl (the same as data) and
// OUT/NAME.tally.c (the source at the end). Run times are not published:
// they go to evidence/raw/tune/NAME.times.jsonl, which is gitignored. The log
// has only the ratio between two builds of this demo program.
//
// For --target qnx: the SDP environment loaded and a running guest; settings
// NTOFLAME_HOST, NTOFLAME_PORT, NTOFLAME_KEY, NTOFLAME_RDIR as in
// scripts/qnx-accuracy.sh. The exit code is 0 when the session ran, whatever
// was accepted.
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Remote } from "../host/src/remote.ts";
import {
  type ExperimentLog, liveAgent, loadFrozen, parseBenchLine, publicLog, recordedAgent, type Runner, session, type Workspace,
} from "../host/src/tune.ts";

const exec = promisify(execFile);
const repo = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const opt = (name: string, dflt?: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const has = (name: string): boolean => args.includes(name);
const target = opt("--target", "local")!;
const arm = opt("--arm", "source")!;
const name = opt("--name", "session")!;
const outDir = resolve(opt("--out", join(repo, "evidence/tune"))!);
const rawDir = join(repo, "evidence/raw/tune");
const replies = opt("--replies");
if ((replies === undefined) === !has("--live") || !["local", "qnx"].includes(target) || !["profile", "source"].includes(arm)) {
  console.error("usage: node scripts/tune.ts --target local|qnx (--replies DIR | --live) [options]; see the top of this file");
  process.exit(2);
}
if (arm === "profile" && target !== "qnx") {
  console.error("--arm profile needs --target qnx: the profile is recorded by the ntoflame agent on the target");
  process.exit(2);
}

const srcDir = join(repo, "demo/tally");
const frozen = loadFrozen(srcDir);
const work = join(repo, "build/tune", name);
rmSync(work, { recursive: true, force: true });
mkdirSync(join(work, "bin"), { recursive: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(rawDir, { recursive: true });

const ws: Workspace = {
  async materialize(files, n) {
    const d = join(work, "src", n);
    mkdirSync(d, { recursive: true });
    for (const f of new Set([...frozen.frozen, ...frozen.sources])) cpSync(join(srcDir, f), join(d, f));
    for (const [f, text] of files) writeFileSync(join(d, f), text);
    return d;
  },
};

async function compile(cc: string[], dir: string, n: string): Promise<string> {
  const out = join(work, "bin", n);
  try {
    await exec(cc[0]!, [...cc.slice(1), ...frozen.flags, "-Werror", "-o", out, ...frozen.sources.map((s) => join(dir, s))]);
  } catch (e) {
    throw new Error(String((e as { stderr?: string }).stderr ?? e).trim());
  }
  return out;
}

const local: Runner = {
  build: (dir, n) => compile([process.env.CC ?? "cc"], dir, n),
  run: async (prog) => parseBenchLine((await exec(prog)).stdout),
};

const [user, host] = (process.env.NTOFLAME_HOST ?? "root@127.0.0.1").split("@") as [string, string];
const port = process.env.NTOFLAME_PORT ?? "2301";
const key = process.env.NTOFLAME_KEY ?? `${homedir()}/.ssh/id_ed25519`;
const rdir = `${process.env.NTOFLAME_RDIR ?? "/data/nf"}/tune`;
const r = new Remote({ host, user, port: Number(port), identity: key, sshOptions: ["BatchMode=yes", "LogLevel=ERROR"] });
const text = (b: Uint8Array): string => Buffer.from(b).toString("utf8");

const qnx: Runner = {
  async build(dir, n) {
    const out = await compile(["qcc", "-Vgcc_ntox86_64"], dir, n);
    await r.run(["mkdir", "-p", rdir]);
    await r.push(out, `${rdir}/${n}`, "755");
    return `${rdir}/${n}`;
  },
  async run(prog) {
    const res = await r.run([prog]);
    if (res.code !== 0) throw new Error(`exit ${res.code}: ${res.stderr.trim()}`);
    return parseBenchLine(text(res.stdout));
  },
};

// The profile arm: run the current build in a loop on the target, record it
// in CPU mode with the ntoflame agent, and give the agent the text report.
async function profile(prog: string): Promise<string> {
  const base = prog.slice(prog.lastIndexOf("/") + 1);
  const start = await r.runCommand(`(${prog} --loop 12 > /dev/null 2>&1 &); sleep 1; pidin -F '%a %N' | grep '${base}' | head -1`);
  const pid = text(start.stdout).trim().split(/\s+/)[0] ?? "";
  if (!/^\d+$/.test(pid)) throw new Error(`could not start ${prog} for profiling`);
  const nfl = join(work, `${base}.nfl`);
  const nf = ["--disable-warning=ExperimentalWarning", join(repo, "host/bin/ntoflame.ts")];
  await exec("node", [...nf, "record", `${user}@${host}`, "--port", port, "-i", key, "-p", pid, "-d", "8", "--mode", "cpu",
    "--agent", join(repo, "build/qnx/ntoflame-agent"), "-o", nfl]);
  await r.runCommand(`slay -f ${base} > /dev/null 2>&1`);
  const rep = await exec("node", [...nf, "report", nfl, "--bin", join(work, "bin"), "--top", "12"]);
  writeFileSync(join(outDir, `${name}.profile-${base}.txt`), rep.stdout);
  return rep.stdout;
}

const live = has("--live");
const saveDir = opt("--save-replies");
if (saveDir !== undefined) mkdirSync(saveDir, { recursive: true });
const agent = live ? liveAgent({ ...(opt("--model") !== undefined ? { model: opt("--model")! } : {}) }, saveDir) : recordedAgent(resolve(replies!));

const lines: string[] = [];
const say = (s: string): void => {
  lines.push(s);
  console.log(s);
};
const git = (await exec("git", ["-C", repo, "rev-parse", "--short", "HEAD"])).stdout.trim();
say(`tune session "${name}" on demo/tally`);
say(`target: ${target}${target === "qnx" ? ` (${text((await r.run(["uname", "-a"])).stdout).trim()})` : ""}`);
say(`agent: ${live ? "live API" : `recorded replies from ${replies}`}; sees: ${arm === "profile" ? "source and ntoflame profile" : "source only"}`);
say(`rule: keep a patch only if the 95% lower bound of median(baseline time) / median(patched time) is above 1.05`);
say(`      (${opt("--runs", "15")} alternating runs per side, 10,000 bootstrap resamples, seed ${opt("--seed", "1")}), and every run prints`);
say(`      input hash ${frozen.input_hash} and output hash ${frozen.output_hash}`);
say(`repo: ${git}; date: ${new Date().toISOString().slice(0, 19)}Z`);
say("");

const raw: string[] = [];
const data: string[] = [];
const onExperiment = (e: ExperimentLog): void => {
  const ratio = e.ratio === null ? "" : ` [ratio ${e.ratio.est.toFixed(3)}, 95% ${e.ratio.lo.toFixed(3)} to ${e.ratio.hi.toFixed(3)}, ${e.runs}+${e.runs} runs]`;
  say(`${String(e.n).padStart(2)}. ${e.decision.toUpperCase()} at the ${e.stage} step: ${e.issue || "(no issue named)"}`);
  say(`    ${e.reason}${e.stage === "gate" && e.ratio !== null ? "" : ratio}`);
  data.push(JSON.stringify(publicLog(e)));
  raw.push(JSON.stringify({ n: e.n, baseNs: e.baseNs, patchedNs: e.patchedNs }));
};

const res = await session(srcDir, agent, target === "qnx" ? qnx : local, ws, {
  experiments: Number(opt("--experiments", "8")),
  runs: Number(opt("--runs", "15")),
  seed: Number(opt("--seed", "1")),
  ...(arm === "profile" ? { profile } : {}),
  onExperiment,
});
say("");
say(`frozen files, sha256 at the start: ${Object.entries(res.frozenHashes).map(([f, h]) => `${f} ${h.slice(0, 16)}`).join(", ")}`);
say(`RESULT ${res.experiments.length} experiments, ${res.accepted} accepted, ${res.experiments.length - res.accepted} refused`);
writeFileSync(join(outDir, `${name}.txt`), lines.join("\n") + "\n");
writeFileSync(join(outDir, `${name}.jsonl`), data.join("\n") + "\n");
writeFileSync(join(outDir, `${name}.tally.c`), res.files.get("tally.c") ?? readFileSync(join(srcDir, "tally.c"), "utf8"));
writeFileSync(join(rawDir, `${name}.times.jsonl`), raw.join("\n") + "\n");
if (target === "qnx") await r.run(["rm", "-rf", rdir]);
