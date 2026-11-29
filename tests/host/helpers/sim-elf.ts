// ELF files that match the simulated target in target/include/nfl_sim.h, so a
// stream recorded by build/nfsim can be symbolized on the Mac. Addresses, paths,
// build ids and symbol names are read from the header itself: one source of
// truth for both sides.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildElf } from "./elf-build.ts";

const simHeader = fileURLToPath(new URL("../../../target/include/nfl_sim.h", import.meta.url));

export interface SimDefines {
  num: (name: string) => bigint;
  str: (name: string) => string;
}

export function simDefines(text = readFileSync(simHeader, "utf8")): SimDefines {
  const defs = new Map<string, string>();
  for (const m of text.matchAll(/^#define\s+(NFL_SIM_\w+)\s+(.+?)\s*(?:\/\*.*)?$/gm)) {
    defs.set(m[1] ?? "", (m[2] ?? "").trim());
  }
  const raw = (name: string): string => {
    const v = defs.get(name);
    if (v === undefined) throw new Error(`nfl_sim.h has no ${name}`);
    return v;
  };
  return {
    num: (name) => BigInt(raw(name).replace(/u?ll$|u$/i, "")),
    str: (name) => {
      const v = raw(name);
      if (!v.startsWith('"') || !v.endsWith('"')) throw new Error(`${name} is not a string`);
      return v.slice(1, -1);
    },
  };
}

// The define for each symbol, in the order of NFL_SIM_*_SYMBOLS.
const EXE_FNS = ["_START", "MAIN", "WORKER_MAIN", "SPIN_A", "SPIN_B", "CLIENT_CALL", "LIBC_WORK", "FSYNC_WORK", "SERVER_MAIN"];
const LIBC_FNS = ["THREAD_START", "MSGSEND", "MSGRECEIVE", "MUTEX_LOCK", "WRITE", "FSYNC", "PTHREAD_JOIN"];

export interface SimElves {
  exePath: string; // as recorded on the target
  libcPath: string;
  exe: Uint8Array;
  libc: Uint8Array;
}

export function simElves(d: SimDefines = simDefines()): SimElves {
  const size = d.num("NFL_SIM_FN_SIZE");
  const names = (list: string): string[] => d.str(list).split(" ");
  const exeNames = names("NFL_SIM_EXE_SYMBOLS");
  const libcNames = names("NFL_SIM_LIBC_SYMBOLS");
  if (exeNames.length !== EXE_FNS.length || libcNames.length !== LIBC_FNS.length) {
    throw new Error("nfl_sim.h symbol lists and address defines disagree");
  }
  const load = d.num("NFL_SIM_LIBC_LOAD");
  const libcOffset = d.num("NFL_SIM_LIBC_OFFSET");
  const exe = buildElf({
    type: "exec",
    loads: [{ vaddr: d.num("NFL_SIM_EXE_VADDR"), offset: d.num("NFL_SIM_EXE_OFFSET"), size: d.num("NFL_SIM_EXE_SIZE"), flags: 5 }],
    symbols: exeNames.map((name, i) => ({ name, addr: d.num(`NFL_SIM_FN_${EXE_FNS[i]}`), size, global: true })),
    buildId: d.str("NFL_SIM_EXE_BUILD_ID"),
    withSymtab: true,
  });
  // libc is PIE: ELF addresses are runtime addresses minus the load base, and
  // its text PT_LOAD has p_vaddr == p_offset (see nfl_sim.h).
  const libc = buildElf({
    type: "dyn",
    loads: [{ vaddr: libcOffset, offset: libcOffset, size: d.num("NFL_SIM_LIBC_SIZE"), flags: 5 }],
    symbols: libcNames.map((name, i) => ({ name, addr: d.num(`NFL_SIM_LIBC_${LIBC_FNS[i]}`) - load, size, global: true })),
    buildId: d.str("NFL_SIM_LIBC_BUILD_ID"),
    withDynsym: true,
  });
  return { exePath: d.str("NFL_SIM_EXE_PATH"), libcPath: d.str("NFL_SIM_LIBC_PATH"), exe, libc };
}
