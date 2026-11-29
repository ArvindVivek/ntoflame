// M2.10: the command line end to end, from a simulated recording to every
// output, plus help and the friendly errors.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { replyKey } from "../../host/src/ai/client.ts";
import { main, stem, unsafeForCmd, viewerCommand } from "../../host/src/cli.ts";
import { buildExplainInput } from "../../host/src/explain.ts";
import { fold } from "../../host/src/fold.ts";
import { report } from "../../host/src/report.ts";
import type { Profile } from "../../host/src/types.ts";
import { buildNfl } from "./helpers/nfl-build.ts";
import { recordSim, simBinDir, tempDir } from "./helpers/sim-run.ts";

interface Run {
  code: number;
  out: string;
  err: string;
}

async function cli(...argv: string[]): Promise<Run> {
  let out = "";
  let err = "";
  const code = await main(argv, {
    stdout: (s) => (out += s),
    stderr: (s) => (err += s),
    openViewer: async () => false,
  });
  return { code, out, err };
}

const dir = tempDir("cli");
const nfl = recordSim(["-s", "mixed", "-n", "1500"], dir, "mixed.nfl");
const bin = ["--bin", simBinDir()];

test("one recording to profile, folded stacks, speedscope, svg and report", async () => {
  const sym = await cli("symbolize", nfl, ...bin);
  assert.equal(sym.code, 0, sym.err);
  const symPath = join(dir, "mixed.sym.json");
  const prof = JSON.parse(readFileSync(symPath, "utf8")) as Profile;
  assert.equal(prof.format, "ntoflame-profile/1");
  assert.ok(prof.modules.every((m) => m.status === "ok"));

  // The saved profile and the raw recording give the same folded text.
  const fromNfl = await cli("fold", nfl, ...bin);
  const fromSym = await cli("fold", symPath);
  assert.equal(fromNfl.code, 0);
  assert.equal(fromNfl.out, fromSym.out);
  assert.ok(fromSym.out.includes("client_call;MsgSend;[REPLY: waiting on fs-sim] "), fromSym.out);

  const view = await cli("view", symPath);
  assert.equal(view.code, 0);
  const ss = JSON.parse(readFileSync(join(dir, "mixed.speedscope.json"), "utf8")) as { profiles: unknown[] };
  assert.equal(ss.profiles.length, 2, "one speedscope profile per thread");
  assert.match(view.err, /speedscope is not installed/);

  const svg = await cli("svg", symPath);
  assert.equal(svg.code, 0);
  assert.match(readFileSync(join(dir, "mixed.svg"), "utf8"), /^<svg|^<\?xml/);

  const html = join(dir, "mixed.html");
  const rep = await cli("report", symPath, "--html", html);
  assert.equal(rep.code, 0);
  assert.match(rep.out, /spin_a/);
  assert.match(rep.out, /REPLY: waiting on fs-sim/);
  const page = readFileSync(html, "utf8");
  assert.match(page, /<svg/, "the report embeds the flame graph");

  const json = await cli("report", symPath, "--json", "--top", "3");
  assert.equal((JSON.parse(json.out) as { topTotal: unknown[] }).topTotal.length, 3);
});

test("diff of two runs of the same program finds no clear change", async () => {
  const b = recordSim(["-s", "mixed", "-n", "1500", "--seed", "2"], dir, "mixed2.nfl");
  const d = await cli("diff", nfl, b, ...bin, "--json");
  assert.equal(d.code, 0, d.err);
  const rows = (JSON.parse(d.out) as { rows: { significant: boolean }[] }).rows;
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => !r.significant), "same script, different tick seed: nothing changed");
});

test("explain replays a recorded reply and checks it against the report", async () => {
  const replies = tempDir("replies");
  const prof = JSON.parse(readFileSync(join(dir, "mixed.sym.json"), "utf8")) as Profile;
  const r = report(prof);
  const system = readFileSync(fileURLToPath(new URL("../../host/prompts/explain.v1.md", import.meta.url)), "utf8");
  const key = replyKey({ prompt: "explain", version: "v1", system, input: buildExplainInput(r, fold(prof)) });
  const spinA = r.topTotal.find((f) => f.name === "spin_a");
  assert.ok(spinA !== undefined);
  const share = Math.round(spinA.totalShare.est * 1000) / 10;
  const text = JSON.stringify({
    suggestions: [
      { function: "spin_a", share, kind: "cpu", why: "test reply", try: "test" },
      { function: "not_in_report", share: 12, kind: "cpu", why: "test reply", try: "test" },
    ],
  });
  writeFileSync(join(replies, `${key}.json`), JSON.stringify({ promptId: "explain.v1", model: "test-reply", text }));

  const ok = await cli("explain", join(dir, "mixed.sym.json"), "--replies", replies);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /^explain\.v1 \| test-reply \| recorded reply/, "prompt version on the first line");
  assert.match(ok.out, /1\. spin_a/);
  assert.match(ok.out, /Left out[\s\S]*not_in_report/);

  const miss = await cli("explain", join(dir, "mixed.sym.json"), "--replies", tempDir("empty"));
  assert.equal(miss.code, 1);
  assert.match(miss.err, /No recorded reply[\s\S]*--live/);
});

test("help, usage errors and bad files give plain messages, not stack traces", async () => {
  const help = await cli("--help");
  assert.equal(help.code, 0);
  for (const c of ["record", "symbolize", "report", "svg", "view", "fold", "diff", "explain"]) {
    assert.match(help.out, new RegExp(`^  ${c} `, "m"), `help lists ${c}`);
  }
  assert.equal((await cli()).code, 2);

  const unknown = await cli("frobnicate");
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /unknown command "frobnicate".*--help/);

  const badOpt = await cli("fold", nfl, "--colour");
  assert.equal(badOpt.code, 2);
  assert.match(badOpt.err, /unknown option --colour/);

  const missing = await cli("report", join(dir, "nope.nfl"));
  assert.equal(missing.code, 1);
  assert.match(missing.err, /No such file: .*nope\.nfl/);

  const junk = join(dir, "junk.nfl");
  writeFileSync(junk, "definitely not a recording");
  const bad = await cli("report", junk);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /not a readable ntoflame recording \(BAD_MAGIC/);

  // On the Windows host qnxsdp-env sets QNX_TARGET, which would act as a sysroot.
  const noBins = await withQnxTarget(undefined, () => cli("fold", nfl));
  assert.equal(noBins.code, 0, "missing binaries still give a profile, with addresses as offsets");
  assert.match(noBins.out, /nftarget\+0x/);
});

async function withQnxTarget<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const saved = process.env.QNX_TARGET;
  if (value === undefined) delete process.env.QNX_TARGET;
  else process.env.QNX_TARGET = value;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.QNX_TARGET;
    else process.env.QNX_TARGET = saved;
  }
}

test("QNX_TARGET is the sysroot when --sysroot is not given", async () => {
  const root = tempDir("sysroot");
  const lib = join(root, "x86_64", "lib");
  mkdirSync(lib, { recursive: true });
  for (const f of readdirSync(simBinDir())) copyFileSync(join(simBinDir(), f), join(lib, f));

  const viaEnv = await withQnxTarget(root, () => cli("fold", nfl));
  assert.equal(viaEnv.code, 0, viaEnv.err);
  assert.doesNotMatch(viaEnv.out, /\+0x/, "every frame has a name");
  assert.equal(viaEnv.out, (await cli("fold", nfl, ...bin)).out);

  // An explicit --sysroot wins over the environment.
  const empty = tempDir("sysroot-empty");
  const flag = await withQnxTarget(root, () => cli("fold", nfl, "--sysroot", empty));
  assert.match(flag.out, /nftarget\+0x/);
});

test("record passes agent options through and copies the recording back", async () => {
  // The fake ssh runs the remote command with a local sh, so the "target" is a
  // temp folder and the agent is a script that writes its -o file.
  const log = join(dir, "ssh.log");
  const fake = fileURLToPath(new URL("./helpers/fake-ssh.mjs", import.meta.url));
  const target = tempDir("target");
  const out = join(dir, "rec.nfl");
  const agent = join(dir, "agent-bin");
  writeFileSync(agent, '#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && printf NFL1 > "$2"; shift; done\necho "agent: done" >&2\n');
  process.env.FAKE_SSH_LOG = log;
  const remoteOut = join(target, "out.nfl");
  const r = await cli(
    "record", "qnx-guest", "-p", "4242", "-o", out, "--ssh", fake, "--agent", agent,
    "--remote-agent", join(target, "agent"), "--remote-out", remoteOut,
    "-r", "997", "--mode", "cpu", "--ready", "--tid", "2", "3",
  );
  delete process.env.FAKE_SSH_LOG;
  assert.equal(r.code, 0, r.err);
  assert.equal(readFileSync(out, "utf8"), "NFL1", "the recording came back");
  assert.match(r.err, /agent: done[\s\S]*Saved the recording to/, "the agent's summary is shown");
  const calls = readFileSync(log, "utf8");
  assert.ok(calls.includes(`'-p' '4242' '-o' '${remoteOut}' '-r' '997' '--mode' 'cpu' '--ready' '--tid' '2' '3'`), calls);
});

test("escape sequences from the target's stderr and module paths reach the terminal escaped", async () => {
  const fake = fileURLToPath(new URL("./helpers/fake-ssh.mjs", import.meta.url));
  const target = tempDir("esc-target");
  const raw = /[\x00-\x09\x0b-\x1f\x7f-\x9f]/;
  const rec = async (script: string) => {
    const agent = join(dir, "esc-agent");
    writeFileSync(agent, script);
    return cli(
      "record", "qnx-guest", "-p", "1", "-o", join(dir, "esc.nfl"), "--ssh", fake, "--agent", agent,
      "--remote-agent", join(target, "agent"), "--remote-out", join(target, "o.nfl"),
    );
  };
  // A summary on success, and a RemoteError's stderr through friendly() on failure.
  const ok = await rec('#!/bin/sh\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && printf NFL1 > "$2"; shift; done\nprintf "done\\033[2J\\n" >&2\n');
  assert.equal(ok.code, 0, ok.err);
  assert.doesNotMatch(ok.err, raw);
  assert.match(ok.err, /done\\x1b\[2J\n/);
  const bad = await rec('#!/bin/sh\nprintf "boom\\033]0;owned\\007\\n" >&2\nexit 3\n');
  assert.equal(bad.code, 1);
  assert.doesNotMatch(bad.err, raw);
  assert.match(bad.err, /boom\\x1b\]0;owned\\x07/);

  // A module path from the recording, in symbolize's notes (no such file here, so "missing").
  const evil = join(dir, "esc-module.nfl");
  writeFileSync(
    evil,
    buildNfl({
      records: [
        { type: "module", m: { vaddr: 0x1000n, size: 0x1000n, path: "/proc/boot/lib\x1b[2J.so" } },
        { type: "sample", s: { tNs: 1, tid: 1, state: 0, frames: [0x1010n] } },
        { type: "end", ticks: 1, samples: 1, elapsedNs: 5 },
      ],
    }),
  );
  const sym = await cli("symbolize", evil, "-o", join(dir, "esc.sym.json"));
  assert.equal(sym.code, 0, sym.err);
  assert.doesNotMatch(sym.err, raw);
  assert.match(sym.err, /note: \/proc\/boot\/lib\\x1b\[2J\.so: missing/);
});

test("the viewer never uses a shell and, on Windows, never runs a speedscope from the current folder", () => {
  const win = viewerCommand("C:\\Users\\me\\run.speedscope.json", "win32");
  assert.equal(win.command, "cmd.exe");
  assert.deepEqual(win.args, ["/d", "/c", "speedscope", '"C:\\Users\\me\\run.speedscope.json"']);
  assert.equal(win.options.shell, undefined);
  assert.equal(win.options.cwd, homedir());
  assert.equal((win.options.env as NodeJS.ProcessEnv)["NoDefaultCurrentDirectoryInExePath"], "1");
  const mac = viewerCommand("/Users/me/run.speedscope.json", "darwin");
  assert.equal(mac.command, "speedscope");
  assert.equal(mac.options.shell, undefined);
  assert.equal(mac.options.cwd, homedir());
});

test("stem drops either extension", () => {
  assert.equal(stem("a/run.nfl"), "a/run");
  assert.equal(stem("a/run.sym.json"), "a/run");
});

test("the installed entry point runs with no warnings on stderr", () => {
  const entry = fileURLToPath(new URL("../../host/bin/ntoflame.ts", import.meta.url));
  const res = spawnSync(entry, ["--version"], { encoding: "utf8" });
  assert.equal(res.status, 0);
  assert.match(res.stdout, /^\d+\.\d+\.\d+\n$/);
  assert.equal(res.stderr, "");
});

test("unsafeForCmd flags every character cmd.exe treats as syntax", () => {
  for (const c of ["&", "|", "<", ">", "^", "%", "!", '"', "(", ")", "\n", "\r"]) {
    assert.ok(unsafeForCmd(`C:\\out\\a${c}b.json`), JSON.stringify(c));
  }
  assert.ok(!unsafeForCmd("C:\\Users\\me\\My Profiles\\run-1.speedscope.json"), "spaces are fine once quoted");
});

test("view on Windows refuses to auto-open a path cmd.exe would misread, and prints it", async () => {
  const sub = join(dir, "a&calc");
  mkdirSync(sub, { recursive: true });
  const o = join(sub, "x.speedscope.json");
  let opened = 0;
  const run = async (platform: NodeJS.Platform) => {
    let err = "";
    const code = await main(["view", nfl, ...bin, "-o", o], {
      stdout: () => {},
      stderr: (s) => (err += s),
      platform,
      openViewer: async () => (opened++, true),
    });
    return { code, err };
  };
  const win = await run("win32");
  assert.equal(win.code, 0, win.err);
  assert.equal(opened, 0, "the viewer was not started");
  assert.match(win.err, /Not opening speedscope automatically/);
  assert.ok(win.err.includes(`Open it yourself: ${o}\n`));
  assert.ok(readFileSync(o, "utf8").length > 0, "the file is still written");
  const mac = await run("darwin");
  assert.equal(mac.code, 0, mac.err);
  assert.equal(opened, 1, "elsewhere no shell is involved, so it opens");
});
