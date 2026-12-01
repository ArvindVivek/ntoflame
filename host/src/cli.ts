// `ntoflame` command line: argument parsing and dispatch. Every command takes
// either a raw recording (FILE.nfl, symbolized on the fly) or a saved profile
// (FILE.sym.json from `ntoflame symbolize`).
import { spawn } from "node:child_process";
import type { SpawnOptions } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { AiError } from "./ai/client.ts";
import { diff, renderDiffText } from "./diff.ts";
import { ElfError } from "./elf.ts";
import { explain, renderExplain } from "./explain.ts";
import { fold } from "./fold.ts";
import { renderReportHtml } from "./html.ts";
import { NflError, parseNfl } from "./nfl-read.ts";
import { Remote, RemoteError, record } from "./remote.ts";
import { renderReportText, report } from "./report.ts";
import { toSpeedscope } from "./speedscope.ts";
import { toSvg } from "./svg.ts";
import { SymbolizeError, buildProfile } from "./symbolize.ts";
import { safeLines, safeText } from "./text.ts";
import type { Profile } from "./types.ts";

export interface CliIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  // Opens a speedscope file; returns false when no viewer is installed.
  openViewer?: (path: string) => Promise<boolean>;
  // The host OS, injectable so tests can check the Windows path rules on any host.
  platform?: NodeJS.Platform;
}

const pkg = JSON.parse(readFileSync(fileURLToPath(new URL("../../package.json", import.meta.url)), "utf8")) as { version: string };

const HELP = `ntoflame ${pkg.version}: sampling profiler and flame graphs for QNX 8.0 processes.

Usage: ntoflame <command> [options]

Record on the target (over ssh):
  record HOST -p PID [-o OUT.nfl] [--user U] [--port N] [-i KEYFILE]
                [--agent PATH] [--remote-agent PATH] [--remote-out PATH]
                [--ssh PROGRAM] [--ssh-option KEY=VALUE ...] [agent options]
      Copies the agent to the target if it is not there, records, and copies
      the recording back. Agent options are passed through unchanged:
      -r HZ, -d SECONDS, --mode wall|cpu, --ready, --hold auto|always|never,
      --priority N,
      --tid TID ..., --seed N.

Read a recording (FILE is a .nfl recording or a .sym.json profile):
  symbolize FILE.nfl [-o OUT.sym.json]   resolve addresses to function names once
  report FILE [--top N] [--html OUT.html] [--json]
                                         top functions, waits and run health
  svg FILE [-o OUT.svg] [--per-thread]   interactive flame graph
  view FILE [-o OUT.json] [--no-open]    speedscope file, opened in speedscope
  fold FILE [-o OUT.txt] [--per-thread]  folded stacks, one line per stack
  diff A B [--seed N] [--resamples N] [--json]
                                         what changed between two recordings
  explain FILE [--live] [--model M] [--save-reply] [--replies DIR]
                                         suggestions from Claude, each checked
                                         against the report (recorded replies
                                         by default; --live calls the API with
                                         ANTHROPIC_API_KEY)

Finding the binaries (for .nfl input):
  --bin DIR      a folder with the target's executables and libraries (repeatable)
  --sysroot DIR  the QNX target tree (default: $QNX_TARGET when it is set)
  --force        use local files even when their build id differs from the target

  --help, --version
`;

class UsageError extends Error {}

// ---- Argument parsing -------------------------------------------------------

interface Parsed {
  pos: string[];
  flags: Map<string, string[]>;
  rest: string[]; // unknown options, kept in order (only `record` accepts them)
}

// Options that take a value; everything else starting with "-" is a switch.
const VALUE_OPTS = new Set([
  "-o", "-p", "-i", "--bin", "--sysroot", "--top", "--html", "--seed", "--resamples", "--model",
  "--replies", "--user", "--port", "--agent", "--remote-agent", "--remote-out", "--ssh", "--ssh-option", "--title",
]);
const SWITCHES = new Set(["--force", "--json", "--per-thread", "--no-open", "--live", "--save-reply", "--help", "-h", "--version"]);

function parse(args: string[], passThrough: boolean): Parsed {
  const out: Parsed = { pos: [], flags: new Map(), rest: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (VALUE_OPTS.has(a)) {
      const v = args[i + 1];
      if (v === undefined) throw new UsageError(`${a} needs a value`);
      out.flags.set(a, [...(out.flags.get(a) ?? []), v]);
      i++;
    } else if (SWITCHES.has(a)) {
      out.flags.set(a, ["1"]);
    } else if (a.startsWith("-") && a !== "-") {
      if (!passThrough) throw new UsageError(`unknown option ${a}`);
      out.rest.push(a);
      // An agent option's values travel with it (--tid takes several).
      if (a === "--ready") continue;
      while (args[i + 1] !== undefined && !(args[i + 1] ?? "").startsWith("-")) out.rest.push(args[++i] ?? "");
    } else {
      out.pos.push(a);
    }
  }
  return out;
}

const one = (p: Parsed, k: string): string | undefined => p.flags.get(k)?.at(-1);
const has = (p: Parsed, k: string): boolean => p.flags.has(k);

function int(p: Parsed, k: string, min: number): number | undefined {
  const v = one(p, k);
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v) || Number(v) < min) throw new UsageError(`${k} wants a whole number of at least ${min}`);
  return Number(v);
}

function needFiles(p: Parsed, n: number, what: string): string[] {
  if (p.pos.length !== n) throw new UsageError(`expected ${what}`);
  return p.pos;
}

// ---- Loading ----------------------------------------------------------------

// "dir/run.nfl" and "dir/run.sym.json" both give "dir/run".
export function stem(path: string): string {
  return path.replace(/\.sym\.json$/, "").replace(/\.nfl$/, "");
}

function loadProfile(path: string, p: Parsed): Profile {
  const bytes = readFileSync(path);
  if (path.endsWith(".json")) {
    const prof = JSON.parse(bytes.toString("utf8")) as Profile;
    if (prof.format !== "ntoflame-profile/1") throw new UsageError(`${path} is not an ntoflame profile`);
    return prof;
  }
  const file = parseNfl(bytes);
  return buildProfile(file, {
    source: basename(path),
    binDirs: p.flags.get("--bin") ?? [],
    // qnxsdp-env sets QNX_TARGET, so a loaded SDP shell finds libc without flags.
    sysroot: one(p, "--sysroot") ?? (process.env.QNX_TARGET || undefined),
    force: has(p, "--force"),
  });
}

function write(path: string, text: string, io: CliIo, what: string): void {
  writeFileSync(path, text);
  io.stderr(`Wrote ${what} to ${path}\n`);
}

// On Windows the speedscope command is an npm .cmd shim, which only cmd.exe can run,
// and cmd.exe reads these characters (and line breaks) as its own syntax. A path that
// holds any of them is never handed to cmd.exe; the user opens the file by hand.
const CMD_SPECIAL = /[&|<>^%!"()\r\n]/;

/** True when a path is not safe to pass to cmd.exe, even quoted. */
export function unsafeForCmd(path: string): boolean {
  return CMD_SPECIAL.test(path);
}

export interface ViewerCommand {
  command: string;
  args: string[];
  options: SpawnOptions;
}

/**
 * How the viewer is started for an absolute path. Never shell:true. On Windows the
 * path has passed unsafeForCmd, so quoting it is enough for cmd.exe; /d skips AutoRun
 * scripts. cmd.exe also looks for speedscope.cmd in the current folder before PATH,
 * so the child runs from the home folder with NoDefaultCurrentDirectoryInExePath set,
 * which turns that lookup off: a speedscope.cmd planted next to a recording never runs.
 */
export function viewerCommand(path: string, platform: NodeJS.Platform = process.platform): ViewerCommand {
  const base: SpawnOptions = { stdio: "ignore", detached: true, cwd: homedir() };
  if (platform !== "win32") return { command: "speedscope", args: [path], options: base };
  return {
    command: "cmd.exe",
    args: ["/d", "/c", "speedscope", `"${path}"`],
    options: { ...base, windowsVerbatimArguments: true, env: { ...process.env, NoDefaultCurrentDirectoryInExePath: "1" } },
  };
}

function defaultViewer(path: string): Promise<boolean> {
  return new Promise((resolve) => {
    const v = viewerCommand(path);
    const child = spawn(v.command, v.args, v.options);
    child.on("error", () => resolve(false));
    child.on("spawn", () => {
      child.unref();
      resolve(true);
    });
  });
}

// ---- Commands ---------------------------------------------------------------

// --ssh-option KEY=VALUE, repeatable: each becomes `-o KEY=VALUE` for ssh.
function sshOptions(p: Parsed): string[] {
  const all = p.flags.get("--ssh-option") ?? [];
  for (const x of all) {
    if (!/^[A-Za-z][A-Za-z0-9]*=\S/.test(x)) throw new UsageError(`--ssh-option wants KEY=VALUE, got "${x}"`);
  }
  return all;
}

async function cmdRecord(p: Parsed, io: CliIo): Promise<void> {
  const [host] = needFiles(p, 1, "one target host, e.g. ntoflame record root@192.168.56.101 -p 1234");
  const pid = int(p, "-p", 1);
  if (host === undefined || pid === undefined) throw new UsageError("record needs a host and -p PID");
  const r = new Remote({
    host,
    user: one(p, "--user"),
    port: int(p, "--port", 1),
    identity: one(p, "-i"),
    ssh: one(p, "--ssh"),
    sshOptions: sshOptions(p),
  });
  const out = one(p, "-o") ?? `ntoflame-${pid}.nfl`;
  // Without --remote-agent and --remote-out, both live in a fresh private directory
  // on the target that is removed after the run.
  const agentRemote = one(p, "--remote-agent");
  const remoteOut = one(p, "--remote-out");
  const summary = await record(r, {
    agentLocal: one(p, "--agent") ?? "build/qnx/ntoflame-agent",
    ...(agentRemote === undefined ? {} : { agentRemote }),
    pid,
    out,
    ...(remoteOut === undefined ? {} : { remoteOut }),
    agentArgs: p.rest,
  });
  // The summary is the target's own stderr, so it is escaped like any target text.
  const said = safeLines(summary.replace(/\n+$/, ""));
  if (said.trim() !== "") io.stderr(`${said}\n`);
  io.stderr(`Saved the recording to ${out}\n`);
}

async function run(cmd: string, p: Parsed, io: CliIo): Promise<void> {
  switch (cmd) {
    case "record":
      return cmdRecord(p, io);
    case "symbolize": {
      const [f = ""] = needFiles(p, 1, "one .nfl file");
      if (!f.endsWith(".nfl")) throw new UsageError("symbolize reads a .nfl recording");
      const prof = loadProfile(f, p);
      write(one(p, "-o") ?? `${stem(f)}.sym.json`, `${JSON.stringify(prof)}\n`, io, "the profile");
      for (const m of prof.modules) if (m.status !== "ok") io.stderr(`note: ${safeText(m.path)}: ${m.status}\n`);
      return;
    }
    case "fold": {
      const [f = ""] = needFiles(p, 1, "one recording");
      const text = fold(loadProfile(f, p), { perThread: has(p, "--per-thread") });
      const o = one(p, "-o");
      // Escaped only on the terminal; the -o file keeps the names byte for byte.
      if (o === undefined) io.stdout(safeLines(text));
      else write(o, text, io, "folded stacks");
      return;
    }
    case "svg": {
      const [f = ""] = needFiles(p, 1, "one recording");
      const prof = loadProfile(f, p);
      const svg = toSvg(prof, { title: one(p, "--title") ?? prof.source, perThread: has(p, "--per-thread") });
      write(one(p, "-o") ?? `${stem(f)}.svg`, svg, io, "the flame graph");
      return;
    }
    case "view": {
      const [f = ""] = needFiles(p, 1, "one recording");
      const o = one(p, "-o") ?? `${stem(f)}.speedscope.json`;
      write(o, `${JSON.stringify(toSpeedscope(loadProfile(f, p)))}\n`, io, "the speedscope file");
      if (has(p, "--no-open")) return;
      // Absolute, because the viewer runs from the home folder, not from here.
      const abs = resolvePath(o);
      if ((io.platform ?? process.platform) === "win32" && unsafeForCmd(abs)) {
        io.stderr(
          `Not opening speedscope automatically: the path has characters Windows' command shell treats as\n` +
            `commands. Open it yourself: ${safeText(abs)}\n`,
        );
        return;
      }
      const opened = await (io.openViewer ?? defaultViewer)(abs);
      if (!opened) {
        io.stderr(
          "speedscope is not installed. Install it with `npm install -g speedscope`, or drag the file onto\n" +
            "https://www.speedscope.app (the file is read in your browser, not uploaded).\n",
        );
      }
      return;
    }
    case "report": {
      const [f = ""] = needFiles(p, 1, "one recording");
      const prof = loadProfile(f, p);
      const r = report(prof, { top: int(p, "--top", 1) });
      if (has(p, "--json")) io.stdout(`${JSON.stringify(r, null, 2)}\n`);
      else io.stdout(renderReportText(r));
      const html = one(p, "--html");
      if (html !== undefined) {
        write(html, renderReportHtml(r, { svg: toSvg(prof, { title: prof.source }), title: prof.source }), io, "the report");
      }
      return;
    }
    case "diff": {
      const [a = "", b = ""] = needFiles(p, 2, "two recordings: the baseline first, then the changed run");
      const d = diff(loadProfile(a, p), loadProfile(b, p), { seed: int(p, "--seed", 0), resamples: int(p, "--resamples", 100) });
      io.stdout(has(p, "--json") ? `${JSON.stringify(d, null, 2)}\n` : renderDiffText(d));
      return;
    }
    case "explain": {
      const [f = ""] = needFiles(p, 1, "one recording");
      const prof = loadProfile(f, p);
      const res = await explain(report(prof), fold(prof), {
        mode: has(p, "--live") ? "live" : "replay",
        model: one(p, "--model"),
        repliesDir: one(p, "--replies"),
        saveReply: has(p, "--save-reply"),
      });
      io.stdout(renderExplain(res));
      return;
    }
    default:
      throw new UsageError(`unknown command "${cmd}"`);
  }
}

// Plain-English message for each failure a user can cause; anything else is a
// bug and keeps its stack trace.
function friendly(e: unknown): string | null {
  if (e instanceof UsageError) return `${e.message}. Run \`ntoflame --help\` for usage.`;
  if (e instanceof NflError) return `This is not a readable ntoflame recording (${e.code} at byte ${e.offset}): ${e.message}`;
  if (e instanceof ElfError) return `Could not read a binary: ${e.message}`;
  if (e instanceof SymbolizeError) {
    return `The local copy of ${e.modules.join(", ")} is not the build that ran on the target, so names would be wrong. ` +
      "Point --bin at the right build, or pass --force to use it anyway.";
  }
  if (e instanceof RemoteError) return `${e.message}${e.stderr.trim() === "" ? "" : `\n${e.stderr.trim()}`}`;
  if (e instanceof AiError) {
    return e.code === "NO_REPLY" ? `${e.message} To ask the model now, set ANTHROPIC_API_KEY and add --live.` : e.message;
  }
  if (e instanceof SyntaxError) return `Could not read the profile file: ${e.message}`;
  const err = e as NodeJS.ErrnoException;
  if (err?.code === "ENOENT") return `No such file: ${err.path ?? "(unknown)"}`;
  if (err?.code === "EACCES") return `Permission denied: ${err.path ?? "(unknown)"}`;
  return null;
}

export async function main(argv: string[], io: CliIo): Promise<number> {
  const [cmd, ...args] = argv;
  if (cmd === undefined || cmd === "--help" || cmd === "-h" || cmd === "help") {
    io.stdout(HELP);
    return cmd === undefined ? 2 : 0;
  }
  if (cmd === "--version") {
    io.stdout(`${pkg.version}\n`);
    return 0;
  }
  try {
    const p = parse(args, cmd === "record");
    if (has(p, "--help") || has(p, "-h")) {
      io.stdout(HELP);
      return 0;
    }
    await run(cmd, p, io);
    return 0;
  } catch (e) {
    const msg = friendly(e);
    if (msg === null) throw e;
    // Error messages quote file contents, paths and the target's stderr (NflError,
    // ElfError, RemoteError, AiError, ...), so every one is escaped here, at the one exit.
    io.stderr(`ntoflame: ${safeLines(msg)}\n`);
    return e instanceof UsageError ? 2 : 1;
  }
}
