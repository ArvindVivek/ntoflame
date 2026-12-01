// ssh wrapper for talking to the QNX target (Windows OpenSSH and macOS hosts).
//
// File transfer goes over ssh itself (`ssh host "cat > 'path'"` with the file on
// stdin, `ssh host "cat 'path'"` to stdout) and not through scp. Recent OpenSSH
// makes scp use the SFTP protocol, and a QNX image may not ship an sftp server,
// while a plain shell with `cat` is always there.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

export interface RemoteOptions {
  host: string;
  user?: string;
  port?: number;
  identity?: string;
  ssh?: string; // binary to run, default "ssh"
  // Extra `-o KEY=VALUE` settings for ssh, in order. Windows' own OpenSSH 9.5
  // needs MACs=hmac-sha2-256-etm@openssh.com to talk to the QNX 8.0 sshd.
  sshOptions?: string[];
}

export type RemoteErrorCode = "SSH_FAILED" | "NOT_FOUND" | "AGENT_MISMATCH";

export class RemoteError extends Error {
  readonly code: RemoteErrorCode;
  readonly stderr: string;
  constructor(code: RemoteErrorCode, message: string, stderr: string) {
    super(message);
    this.name = "RemoteError";
    this.code = code;
    this.stderr = stderr;
  }
}

export interface RunResult {
  code: number;
  stdout: Uint8Array;
  stderr: string;
}

// POSIX single-quote escaping: close the quote, add an escaped quote, reopen.
export function shQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

export class Remote {
  private readonly opts: RemoteOptions;

  constructor(opts: RemoteOptions) {
    // A host that starts with "-" would be read by ssh as an option.
    if (opts.host === "" || opts.host.startsWith("-")) {
      throw new RemoteError("SSH_FAILED", `Bad host name: ${JSON.stringify(opts.host)}`, "");
    }
    this.opts = opts;
  }

  // ssh joins everything after the host with spaces and gives it to the remote
  // shell, so each word is quoted here to survive that second round of parsing.
  // Returns the remote exit code; only a failure to start ssh throws.
  run(args: string[], input?: Uint8Array): Promise<RunResult> {
    return this.runCommand(args.map(shQuote).join(" "), input);
  }

  async push(local: string, remote: string, mode?: string): Promise<void> {
    const data = await readFile(local);
    const q = shQuote(remote);
    const command = mode === undefined ? `cat > ${q}` : `cat > ${q} && chmod ${shQuote(mode)} ${q}`;
    const res = await this.runCommand(command, data);
    if (res.code !== 0) {
      throw new RemoteError("SSH_FAILED", `Could not copy ${local} to ${remote} (exit ${res.code}).`, res.stderr);
    }
  }

  async pull(remote: string, local: string): Promise<void> {
    const res = await this.runCommand(`cat ${shQuote(remote)}`);
    if (res.code !== 0) {
      if (/no such file/i.test(res.stderr)) {
        throw new RemoteError("NOT_FOUND", `${remote} does not exist on the target.`, res.stderr);
      }
      throw new RemoteError("SSH_FAILED", `Could not copy ${remote} from the target (exit ${res.code}).`, res.stderr);
    }
    // Written only after a clean exit, so a failed copy never leaves a partial file.
    await writeFile(local, res.stdout);
  }

  // True when the file exists and is executable. Exit 1 is "no"; anything else
  // non-zero (ssh uses 255 for its own failures) is an error, not "missing".
  async exists(remote: string): Promise<boolean> {
    const res = await this.run(["test", "-x", remote]);
    if (res.code === 0) return true;
    if (res.code === 1) return false;
    throw new RemoteError("SSH_FAILED", `Could not check ${remote} on the target (exit ${res.code}).`, res.stderr);
  }

  private sshArgs(command: string): string[] {
    const o = this.opts;
    return [
      // BatchMode: never stop to ask for a password or a host-key answer. The
      // CLI has no terminal at that point, so a prompt would hang forever.
      "-o", "BatchMode=yes",
      // Without a timeout an unreachable target blocks for minutes (TCP default).
      "-o", "ConnectTimeout=10",
      // Errors only: OpenSSH 10 prints a three-line key-exchange warning for the QNX
      // 8.0 sshd on every connection, which would bury the agent's one-line summary.
      "-o", "LogLevel=ERROR",
      ...(o.sshOptions ?? []).flatMap((x) => ["-o", x]),
      // No pty: stdin and stdout carry raw file bytes.
      "-T",
      ...(o.port === undefined ? [] : ["-p", String(o.port)]),
      ...(o.identity === undefined ? [] : ["-i", o.identity]),
      o.user === undefined ? o.host : `${o.user}@${o.host}`,
      command,
    ];
  }

  // One command line given to the remote shell as it is: the caller does the quoting.
  runCommand(command: string, input?: Uint8Array): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      const bin = this.opts.ssh ?? "ssh";
      const child = spawn(bin, this.sshArgs(command), { stdio: ["pipe", "pipe", "pipe"] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      child.stdout.on("data", (b: Buffer) => out.push(b));
      child.stderr.on("data", (b: Buffer) => err.push(b));
      child.on("error", (e) => {
        reject(new RemoteError("SSH_FAILED", `Could not start ${bin}: ${e.message}`, ""));
      });
      // ssh may exit before reading all of stdin; the exit code reports that.
      child.stdin.on("error", () => {});
      child.on("close", (code, signal) => {
        resolve({
          code: code ?? (signal === null ? 1 : 128),
          stdout: Buffer.concat(out),
          stderr: Buffer.concat(err).toString("utf8"),
        });
      });
      child.stdin.end(input);
    });
  }
}

export interface RecordOptions {
  agentLocal: string;
  agentRemote?: string; // default: inside the run's private directory
  pid: number;
  out: string; // local path for the copied .nfl
  remoteOut?: string; // where the agent writes on the target; default: the private directory
  agentArgs: string[];
  tmpBase?: string; // where the private directory is made, default /tmp
}

// A directory only this user can enter, made fresh for one run. mktemp -d gives
// mode 700 with an unguessable name; a target without mktemp gets mkdir -m 700 on
// a random name, which fails rather than reuses a directory someone made first.
async function privateDir(r: Remote, base: string): Promise<string> {
  const t = await r.run(["mktemp", "-d", `${base}/ntoflame.XXXXXX`]);
  if (t.code === 255) throw new RemoteError("SSH_FAILED", `Could not reach the target (exit 255).`, t.stderr);
  const made = new TextDecoder().decode(t.stdout).trim();
  if (t.code === 0 && made.startsWith(`${base}/ntoflame.`)) return made;
  const dir = `${base}/ntoflame.${randomBytes(8).toString("hex")}`;
  const m = await r.run(["mkdir", "-m", "700", dir]);
  if (m.code !== 0) {
    throw new RemoteError("SSH_FAILED", `Could not make a private directory in ${base} on the target (exit ${m.code}).`, m.stderr);
  }
  return dir;
}

// Checks the pushed agent against the local file before it runs. A different hash
// throws AGENT_MISMATCH. The default QNX 8.0 image from mkqnximage has no sha256sum
// but does ship openssl (seen on the guest, 2026-11-30), so `openssl dgst -sha256 -r`
// is tried second; both print the hex digest first. A target with neither is still
// checked: the copy is read back with `cat` and hashed here. The check is never
// skipped. Returns "" (kept as a string so a future note can ride along with the
// agent's summary). NTOFLAME_VERIFY_WITH names the one method to use, for testing
// each on a real target: sha256sum, openssl or readback.
export type VerifyMethod = "sha256sum" | "openssl" | "readback";
export async function verifyAgent(r: Remote, local: string, remote: string, only?: VerifyMethod): Promise<VerifyMethod> {
  const want = createHash("sha256").update(await readFile(local)).digest("hex");
  const mismatch = (got: string): RemoteError =>
    new RemoteError(
      "AGENT_MISMATCH",
      `The agent on the target does not match ${local} (sha256 ${got || "missing"}, expected ${want}), so it was not run.`,
      "",
    );
  const tools: [VerifyMethod, string[]][] = [
    ["sha256sum", ["sha256sum", remote]],
    ["openssl", ["openssl", "dgst", "-sha256", "-r", remote]],
  ];
  for (const [method, argv] of tools) {
    if (only !== undefined && only !== method) continue;
    const res = await r.run(argv);
    // 127 is the shell's "command not found": try the next tool. QNX 8.0's sh
    // answers 126 instead, with "cannot execute - No such file or directory".
    if (res.code === 127 || (res.code === 126 && /no such file/i.test(res.stderr))) continue;
    if (res.code !== 0) {
      throw new RemoteError("SSH_FAILED", `Could not hash ${remote} on the target (exit ${res.code}).`, res.stderr);
    }
    const got = new TextDecoder().decode(res.stdout).trim().split(/\s+/)[0]?.toLowerCase() ?? "";
    if (got !== want) throw mismatch(got);
    return method;
  }
  // No hash tool on the target: read the copy back and hash it here.
  const back = await r.run(["cat", remote]);
  if (back.code !== 0) {
    throw new RemoteError("SSH_FAILED", `Could not read ${remote} back from the target to check it (exit ${back.code}).`, back.stderr);
  }
  const got = createHash("sha256").update(back.stdout).digest("hex");
  if (got !== want) throw mismatch(got);
  return "readback";
}

// Returns what the agent printed to stderr (its one-line run summary).
export async function record(r: Remote, opts: RecordOptions): Promise<string> {
  const dir = await privateDir(r, opts.tmpBase ?? "/tmp");
  try {
    const agent = opts.agentRemote ?? `${dir}/ntoflame-agent`;
    const remoteOut = opts.remoteOut ?? `${dir}/out.nfl`;
    // Always a fresh copy, even when one is already there: an agent left by an
    // older build, or swapped by another user of the target, is never run.
    await r.push(opts.agentLocal, agent, "700");
    const only = process.env.NTOFLAME_VERIFY_WITH as VerifyMethod | undefined;
    const how = await verifyAgent(r, opts.agentLocal, agent, only);
    const note = process.env.NTOFLAME_VERIFY_SHOW ? `Agent verified on the target with ${how}.\n` : "";
    const res = await r.run([agent, "-p", String(opts.pid), "-o", remoteOut, ...opts.agentArgs]);
    if (res.code !== 0) {
      throw new RemoteError("SSH_FAILED", `The agent on the target failed (exit ${res.code}).`, res.stderr);
    }
    await r.pull(remoteOut, opts.out);
    if (opts.remoteOut !== undefined) {
      const rm = await r.run(["rm", "-f", remoteOut]);
      if (rm.code !== 0) {
        throw new RemoteError("SSH_FAILED", `Could not remove ${remoteOut} on the target (exit ${rm.code}).`, rm.stderr);
      }
    }
    return note + res.stderr;
  } finally {
    // Best effort: a failure here must not hide the error that got us here.
    await r.run(["rm", "-rf", dir]).catch(() => {});
  }
}
