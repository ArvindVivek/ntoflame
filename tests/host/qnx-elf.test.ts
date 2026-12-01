// Host tests against real QNX output (review item N4). Every other symbolizer
// test uses ELF files built on the Mac; QNX's toolchain can differ in the
// details that break symbolizers (PIE base, build ids, symbol tables).
//
// tests/fixtures/local/ is gitignored: a QNX binary contains QNX startup code
// and links QNX libc, so it is never committed. scripts/qnx-fixtures.sh makes
// both files from source (qcc and a running guest, about 20 seconds):
//   nftarget      the qcc-built probes/nftarget.c
//   spin.nfl      an agent recording of `nftarget spin` in CPU mode
// Without them each test skips and says so. With NTOFLAME_REQUIRE_QNX_FIXTURES=1
// (`make test-qnx-fixtures`) a missing file is a failure, so that gate cannot
// pass by skipping.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { lookup, parseElf } from "../../host/src/elf.ts";
import { parseNfl } from "../../host/src/nfl-read.ts";
import { report } from "../../host/src/report.ts";
import { buildProfile } from "../../host/src/symbolize.ts";

const local = fileURLToPath(new URL("../fixtures/local/", import.meta.url));
const exe = `${local}nftarget`;
const rec = `${local}spin.nfl`;
const strict = process.env.NTOFLAME_REQUIRE_QNX_FIXTURES === "1";
const missing = (p: string) =>
  !strict && !existsSync(p) && `no ${p.slice(local.length)} in tests/fixtures/local/ (scripts/qnx-fixtures.sh makes it)`;

// probes/nftarget.c's functions with ground truth (see its header comment).
const WORKLOAD = ["spin_a", "spin_b", "worker_main", "fn_end_marker"];

test("a qcc-built nftarget parses, has a build id and its workload symbols", { skip: missing(exe) }, () => {
  const info = parseElf(readFileSync(exe));
  assert.ok(info.type === "exec" || info.type === "dyn", `ELF type ${info.type}`);
  assert.match(info.buildId, /^[0-9a-f]{16,}$/, "qcc emits a GNU build id the agent can match");
  assert.ok(info.loads.some((l) => (l.flags & 1) !== 0), "an executable PT_LOAD");
  for (const name of WORKLOAD) {
    const s = info.symbols.find((x) => x.name === name);
    assert.ok(s !== undefined, `${name} is in the symbol table`);
    assert.equal(lookup(info, s.addr)?.sym.name, name);
  }
});

test("a QNX recording of the spin workload symbolizes to spin_a about 70%", { skip: missing(rec) || missing(exe) }, () => {
  const prof = buildProfile(parseNfl(readFileSync(rec)), { source: "spin.nfl", binDirs: [local] });
  const exeMod = prof.modules.find((m) => m.path.endsWith("nftarget"));
  assert.equal(exeMod?.status, "ok", "the build id in the recording matches the local copy");
  const a = report(prof, { top: 50 }).topTotal.find((r) => r.name === "spin_a");
  assert.ok(a !== undefined, "spin_a appears");
  // Same 3-point band as the probe's pass rule (docs/qnx-probes.md, P5).
  assert.ok(Math.abs(a.totalShare.est - 0.7) <= 0.03, `spin_a share ${a.totalShare.est}`);
});
