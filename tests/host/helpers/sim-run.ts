// Run the C sampler against the simulated target (build/nfsim) and give the
// host tests real recordings plus a folder of matching ELF files.
// `make test` builds build/nfsim and build/nflwrite before the node tests.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { simElves } from "./sim-elf.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

export function buildTool(name: "nfsim" | "nflwrite"): string {
  const p = join(repo, "build", name);
  if (!existsSync(p)) throw new Error(`${p} is missing: run \`make -C <repo> test\`, which builds it first`);
  return p;
}

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `ntoflame-${prefix}-`));
}

// Records with nfsim and returns the file path. args are nfsim options
// without -o, e.g. ["-s", "spin", "--mode", "cpu", "-n", "5000"].
export function recordSim(args: string[], dir = tempDir("sim"), name = "run.nfl"): string {
  const out = join(dir, name);
  execFileSync(buildTool("nfsim"), [...args, "-o", out], { stdio: ["ignore", "ignore", "pipe"] });
  return out;
}

export function readSim(args: string[]): Uint8Array {
  return readFileSync(recordSim(args));
}

let binDir: string | null = null;

// A folder holding nftarget and libc.so.6 built to match nfl_sim.h.
export function simBinDir(): string {
  if (binDir !== null) return binDir;
  const dir = tempDir("simbin");
  const e = simElves();
  writeFileSync(join(dir, basename(e.exePath)), e.exe);
  writeFileSync(join(dir, basename(e.libcPath)), e.libc);
  binDir = dir;
  return dir;
}
