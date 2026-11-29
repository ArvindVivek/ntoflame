// ssh wrapper for talking to the QNX target (Windows OpenSSH and macOS hosts).
//
// File transfer goes over ssh itself (`ssh host "cat > 'path'"` with the file on
// stdin, `ssh host "cat 'path'"` to stdout) and not through scp. Recent OpenSSH
// makes scp use the SFTP protocol, and a QNX image may not ship an sftp server,
// while a plain shell with `cat` is always there.
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";

export interface RemoteOptions {
  host: string;
  user?: string;
  port?: number;
  identity?: string;
  ssh?: string; // binary to run, default "ssh"
}

export type RemoteErrorCode = "SSH_FAILED" | "NOT_FOUND";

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
      // No pty: stdin and stdout carry raw file bytes.
      "-T",
      ...(o.port === undefined ? [] : ["-p", String(o.port)]),
      ...(o.identity === undefined ? [] : ["-i", o.identity]),
      o.user === undefined ? o.host : `${o.user}@${o.host}`,
      command,
    ];
  }

  private runCommand(command: string, input?: Uint8Array): Promise<RunResult> {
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
  agentRemote: string;
  pid: number;
  out: string; // local path for the copied .nfl
  remoteOut: string; // where the agent writes on the target
  agentArgs: string[];
}

// Returns what the agent printed to stderr (its one-line run summary).
export async function record(r: Remote, opts: RecordOptions): Promise<string> {
  if (!(await r.exists(opts.agentRemote))) {
    await r.push(opts.agentLocal, opts.agentRemote, "755");
  }
  const res = await r.run([opts.agentRemote, "-p", String(opts.pid), "-o", opts.remoteOut, ...opts.agentArgs]);
  if (res.code !== 0) {
    throw new RemoteError("SSH_FAILED", `The agent on the target failed (exit ${res.code}).`, res.stderr);
  }
  await r.pull(opts.remoteOut, opts.out);
  const rm = await r.run(["rm", "-f", opts.remoteOut]);
  if (rm.code !== 0) {
    throw new RemoteError("SSH_FAILED", `Could not remove ${opts.remoteOut} on the target (exit ${rm.code}).`, rm.stderr);
  }
  return res.stderr;
}
