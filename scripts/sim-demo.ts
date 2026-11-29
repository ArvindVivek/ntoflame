// Make a set of recordings from the simulated target, plus ELF files that match
// it, so every ntoflame command can be tried on a Mac with no QNX system:
//
//   make demo        (builds build/nfsim, then runs this script)
//   node host/bin/ntoflame.ts report build/demo/spin-cpu.nfl --bin build/demo/bin
//
// Usage: node scripts/sim-demo.ts [OUT_DIR]   (default build/demo)
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { simElves } from "../tests/host/helpers/sim-elf.ts";

const repo = fileURLToPath(new URL("..", import.meta.url));
const out = resolve(process.argv[2] ?? join(repo, "build", "demo"));
const nfsim = join(repo, "build", "nfsim");

// 5,000 ticks is 10 s at 499 Hz: enough samples that the 95% ranges in the
// report are about plus or minus 1.3 points at a 70% share.
const TICKS = "5000";

const RUNS: { file: string; args: string[] }[] = [
  { file: "spin-cpu.nfl", args: ["-s", "spin", "--mode", "cpu"] },
  { file: "spin-wall.nfl", args: ["-s", "spin"] },
  { file: "spin-wall-seed2.nfl", args: ["-s", "spin", "--seed", "2"] },
  { file: "mixed-wall.nfl", args: ["-s", "mixed"] },
  { file: "reply-wall.nfl", args: ["-s", "reply"] },
  { file: "fsync-wall.nfl", args: ["-s", "fsync"] },
  { file: "libc-wall.nfl", args: ["-s", "libc"] },
];

const elves = simElves();
mkdirSync(join(out, "bin"), { recursive: true });
writeFileSync(join(out, "bin", basename(elves.exePath)), elves.exe);
writeFileSync(join(out, "bin", basename(elves.libcPath)), elves.libc);
for (const r of RUNS) {
  execFileSync(nfsim, [...r.args, "-n", TICKS, "-o", join(out, r.file)], { stdio: ["ignore", "ignore", "inherit"] });
}
console.log(`Wrote ${RUNS.length} recordings and their binaries to ${out}`);
