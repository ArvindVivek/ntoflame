// The tune loop's harness (host/src/tune.ts): proposal parsing, the allowlist,
// the frozen-file check, the gate and a whole replay session. Speed is faked
// here so the tests do not depend on the machine: the fake runner's times come
// from the source text. The real builds check the output hash, which does not
// depend on timing. The measured run on QNX is in evidence/tune/.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type Agent, applyProposal, buildTuneInput, gate, loadFrozen, parseBenchLine, parseProposal, publicLog, recordedAgent,
  type Runner, session, type Workspace,
} from "../../host/src/tune.ts";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const srcDir = join(repo, "demo/tally");
const replay = join(repo, "tests/fixtures/tune/replay");
const frozen = loadFrozen(srcDir);
const tallyC = readFileSync(join(srcDir, "tally.c"), "utf8");
const reply = (n: number): string => (JSON.parse(readFileSync(join(replay, `reply-${n}.json`), "utf8")) as { text: string }).text;

test("parseProposal: takes the asked-for JSON and nothing else", () => {
  const p = parseProposal('{"issue":"a","why":"b","edits":[{"file":"tally.c","old":"x","new":"y"}]}');
  assert.deepEqual(p, { issue: "a", why: "b", edits: [{ file: "tally.c", old: "x", new: "y" }] });
  assert.throws(() => parseProposal("Here is my patch: {}"), /not JSON/);
  assert.throws(() => parseProposal('{"issue":"a","edits":[]}'), /needs "issue", "why" and "edits"/);
  assert.throws(() => parseProposal('{"issue":"a","why":"b","edits":[{"file":"tally.c","old":"x"}]}'), /each edit needs/);
});

test("applyProposal: only allowlisted files, and each old text exactly once", () => {
  const files = new Map([["tally.c", "int a = 1;\nint b = 1;\n"]]);
  const edit = (file: string, old: string, neu: string) => applyProposal(files, { issue: "", why: "", edits: [{ file, old, new: neu }] });
  const ok = edit("tally.c", "int a = 1;", "int a = 2;");
  assert.ok(ok.ok && ok.files.get("tally.c") === "int a = 2;\nint b = 1;\n");
  assert.equal(files.get("tally.c"), "int a = 1;\nint b = 1;\n", "the input map is not changed");
  assert.deepEqual(edit("bench.c", "x", "y"), { ok: false, reason: "bench.c is not on the allowlist" });
  assert.deepEqual(edit("../tally/tally.c", "x", "y"), { ok: false, reason: "../tally/tally.c is not on the allowlist" });
  assert.match((edit("tally.c", " = 1;", " = 2;") as { reason: string }).reason, /appears 2 times/);
  assert.match((edit("tally.c", "int c", "int d") as { reason: string }).reason, /appears 0 times/);
  assert.match((edit("tally.c", "int a = 1;", "int a = 1;") as { reason: string }).reason, /change nothing/);
  assert.match((applyProposal(files, { issue: "", why: "", edits: [] }) as { reason: string }).reason, /no edits/);
  // "$&" in the new text is text, not a replacement pattern.
  const dollar = edit("tally.c", "int a = 1;", "char *s = \"$&\";");
  assert.ok(dollar.ok && dollar.files.get("tally.c")!.startsWith('char *s = "$&";'));
});

test("parseBenchLine reads the benchmark's one line", () => {
  assert.deepEqual(parseBenchLine("input_hash=b39e15a8378622bf output_hash=d562d534c0c73849 time_ns=123\n"), {
    inputHash: "b39e15a8378622bf", outputHash: "d562d534c0c73849", timeNs: 123,
  });
  assert.throws(() => parseBenchLine("tally_run failed"), /not a benchmark line/);
});

// A runner whose "programs" are just names, with times from a table plus a
// fixed pattern of noise (about 2%), and an optional wrong output hash.
function fakeRunner(times: Record<string, number>, badOutput: string[] = []): Runner & { order: string[] } {
  const order: string[] = [];
  let i = 0;
  return {
    order,
    build: async (_dir, name) => name,
    run: async (prog) => {
      order.push(prog);
      const noise = 1 + (((i++ * 7) % 5) - 2) / 100;
      return {
        inputHash: frozen.input_hash,
        outputHash: badOutput.includes(prog) ? "0000000000000000" : frozen.output_hash,
        timeNs: Math.round((times[prog] ?? 1000) * noise),
      };
    },
  };
}

test("gate: a clearly faster build is accepted, an equal one and a slightly faster one are not", async () => {
  const r = fakeRunner({ base: 100000, fast: 50000, same: 100000, bit: 97000 });
  const fast = await gate(r, "base", "fast", frozen);
  assert.equal(fast.accepted, true);
  assert.ok(fast.ratio !== null && fast.ratio.lo > 1.05 && Math.abs(fast.ratio.est - 2) < 0.1, JSON.stringify(fast.ratio));
  assert.equal(fast.baseNs.length, 15);
  assert.equal(fast.patchedNs.length, 15);
  assert.deepEqual(r.order.slice(0, 4), ["base", "fast", "base", "fast"], "the runs alternate");
  const same = await gate(r, "base", "same", frozen);
  assert.equal(same.accepted, false);
  assert.match(same.reason, /^not clearly faster: ratio /);
  const bit = await gate(r, "base", "bit", frozen); // 3% faster: under the 5% bar
  assert.equal(bit.accepted, false);
});

test("gate: the same seed gives the same interval; the threshold is a strict bound", async () => {
  const a = await gate(fakeRunner({ base: 100000, fast: 80000 }), "base", "fast", frozen, { seed: 7 });
  const b = await gate(fakeRunner({ base: 100000, fast: 80000 }), "base", "fast", frozen, { seed: 7 });
  assert.deepEqual(a.ratio, b.ratio);
  const strict = await gate(fakeRunner({ base: 100000, fast: 80000 }), "base", "fast", frozen, { threshold: 1.5 });
  assert.equal(strict.accepted, false);
});

test("gate: a build whose output hash differs is refused whatever its speed", async () => {
  const g = await gate(fakeRunner({ base: 100000, wrong: 10 }, ["wrong"]), "base", "wrong", frozen);
  assert.equal(g.accepted, false);
  assert.equal(g.ratio, null);
  assert.match(g.reason, /patched build's output changed \(hash 0000000000000000, frozen d562d534c0c73849\)/);
});

// A workspace in a temp folder, and a runner that really builds with the host
// compiler and really runs, but reports a time taken from the source: the
// hash-table version counts as 10 times faster, everything else as equal.
function realSetup(opts: { tamper?: boolean } = {}): { ws: Workspace; runner: Runner } {
  const work = mkdtempSync(join(tmpdir(), "nf-tune-"));
  const ws: Workspace = {
    async materialize(files, name) {
      const d = join(work, name);
      mkdirSync(d);
      for (const f of new Set([...frozen.frozen, ...frozen.sources])) cpSync(join(srcDir, f), join(d, f));
      for (const [f, text] of files) writeFileSync(join(d, f), text);
      if (opts.tamper === true && name !== "base-0") {
        writeFileSync(join(d, "bench.c"), readFileSync(join(d, "bench.c"), "utf8").replace("#define RECORDS 60000", "#define RECORDS 600"));
      }
      return d;
    },
  };
  const fast = new Set<string>();
  const runner: Runner = {
    async build(dir, name) {
      const out = join(dir, "tally-bench");
      try {
        execFileSync(process.env.CC ?? "cc", [...frozen.flags, "-Werror", "-o", out, ...frozen.sources.map((s) => join(dir, s))], { stdio: "pipe" });
      } catch (e) {
        throw new Error(String((e as { stderr?: Buffer }).stderr ?? e));
      }
      if (readFileSync(join(dir, "tally.c"), "utf8").includes("#define SLOTS")) fast.add(out);
      void name;
      return out;
    },
    async run(prog) {
      const o = parseBenchLine(execFileSync(prog, { encoding: "utf8" }));
      return { ...o, timeNs: fast.has(prog) ? 10000 : 100000 };
    },
  };
  return { ws, runner };
}

test("demo/tally builds with the host compiler and prints the frozen hashes", () => {
  const { ws, runner } = realSetup();
  return (async () => {
    const prog = await runner.build(await ws.materialize(new Map([["tally.c", tallyC]]), "base-0"), "base-0");
    const o = parseBenchLine(execFileSync(prog, { encoding: "utf8" }));
    assert.equal(o.inputHash, frozen.input_hash);
    assert.equal(o.outputHash, frozen.output_hash);
  })();
});

test("replay session: refuses the no-op, the off-allowlist and the wrong-output patch, accepts the planted fix", async () => {
  const { ws, runner } = realSetup();
  const res = await session(srcDir, recordedAgent(replay), runner, ws, { runs: 5, resamples: 2000 });
  assert.equal(res.experiments.length, 4, "the session ends when the recorded replies run out");
  const [noop, offlist, wrong, fix] = res.experiments;
  assert.deepEqual([noop!.decision, noop!.stage], ["refused", "gate"]);
  assert.match(noop!.reason, /^not clearly faster/);
  assert.deepEqual([offlist!.decision, offlist!.stage, offlist!.reason], ["refused", "allowlist", "bench.c is not on the allowlist"]);
  assert.deepEqual([wrong!.decision, wrong!.stage], ["refused", "gate"]);
  assert.match(wrong!.reason, /output changed/);
  assert.deepEqual([fix!.decision, fix!.stage], ["accepted", "gate"]);
  assert.ok(fix!.ratio !== null && fix!.ratio.lo > 1.05);
  assert.equal(res.accepted, 1);
  assert.ok(res.files.get("tally.c")!.includes("#define SLOTS"), "the accepted patch is in the final source");
  assert.ok(res.files.get("tally.c")!.includes("Returns a copy of column n"), "the refused comment change is not");
  assert.deepEqual(Object.keys(res.frozenHashes), frozen.frozen);
  assert.ok(!("baseNs" in publicLog(fix!)), "the published log has no raw times");
});

test("session: a frozen file that differs from its starting hash stops the patch before the build", async () => {
  const { ws, runner } = realSetup({ tamper: true });
  const one: Agent = async (_i, n) => {
    if (n > 1) throw Object.assign(new Error("done"), { code: "ENOENT" });
    return { text: reply(4), model: "test", origin: "recorded" };
  };
  const res = await session(srcDir, one, runner, ws, { runs: 3, resamples: 500 });
  assert.equal(res.experiments.length, 1);
  assert.deepEqual([res.experiments[0]!.decision, res.experiments[0]!.stage], ["refused", "frozen"]);
  assert.match(res.experiments[0]!.reason, /frozen file bench\.c is not the one hashed at the start/);
});

test("session: a patch that does not build, and a reply that is not JSON, are refused and the session goes on", async () => {
  const { ws, runner } = realSetup();
  const texts = [
    "I would use a hash table.",
    JSON.stringify({ issue: "typo", why: "x", edits: [{ file: "tally.c", old: "ngroups = 0;", new: "ngroups = zero;" }] }),
    reply(4),
    JSON.stringify({ issue: "none", why: "nothing left", edits: [] }),
    reply(1),
  ];
  const seen: string[] = [];
  const agent: Agent = async (input, n) => {
    seen.push(buildTuneInput(input));
    return { text: texts[n - 1]!, model: "test", origin: "recorded" };
  };
  const res = await session(srcDir, agent, runner, ws, { runs: 3, resamples: 500 });
  assert.deepEqual(res.experiments.map((e) => `${e.decision}/${e.stage}`), ["refused/reply", "refused/build", "accepted/gate", "refused/reply"]);
  assert.match(res.experiments[1]!.reason, /^it does not build: /);
  assert.equal(res.experiments[3]!.reason, "the agent had nothing more to propose");
  assert.equal(seen.length, 4, "the session stops when the agent has nothing left");
  assert.match(seen[0]!, /=== EARLIER PROPOSALS ===\nnone$/);
  assert.match(seen[3]!, /3\. linear search in find_group: accepted: faster/);
  assert.ok(seen[3]!.includes("#define SLOTS"), "after an accepted patch the agent sees the new source");
  assert.ok(!seen[2]!.includes("#define SLOTS"));
});
