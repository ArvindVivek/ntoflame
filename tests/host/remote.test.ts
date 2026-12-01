// Tests the ssh wrapper against a fake ssh that runs the remote command in a local shell.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Remote, RemoteError, record, shQuote } from "../../host/src/remote.ts";

const fakeSsh = fileURLToPath(new URL("./helpers/fake-ssh.mjs", import.meta.url));

let root = "";
let logPath = "";

before(() => {
  root = mkdtempSync(join(tmpdir(), "ntoflame-remote-"));
  logPath = join(root, "ssh.log");
  process.env.FAKE_SSH_LOG = logPath;
});

after(() => {
  delete process.env.FAKE_SSH_LOG;
  delete process.env.FAKE_SSH_EXIT;
  rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  delete process.env.FAKE_SSH_EXIT;
  writeFileSync(logPath, "");
});

function calls(): string[][] {
  return readFileSync(logPath, "utf8")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as string[]);
}

function remote(extra: { user?: string; port?: number; identity?: string; sshOptions?: string[] } = {}): Remote {
  return new Remote({ host: "target", ssh: fakeSsh, ...extra });
}

// Fresh directory whose name has a space and a single quote, standing in for the target.
function trickyDir(name: string): string {
  const d = join(root, `${name} dir's`);
  mkdirSync(d, { recursive: true });
  return d;
}

test("shQuote: plain, spaces, quotes, empty", () => {
  assert.equal(shQuote("abc"), "'abc'");
  assert.equal(shQuote("a b"), "'a b'");
  assert.equal(shQuote("it's"), `'it'\\''s'`);
  assert.equal(shQuote(""), "''");
});

test("shQuote: a real shell reads back exactly the original text", () => {
  for (const s of ["plain", "a b", "it's", "'", "''", `"dq"`, "$HOME", "$(echo hi)", "`id`", "a;b|c&d", "back\\slash", "new\nline", "*?[x]", "~"]) {
    const out = execFileSync("sh", ["-c", `printf %s ${shQuote(s)}`]).toString("utf8");
    assert.equal(out, s);
  }
});

test("run: argv carries BatchMode, a connect timeout, user, port and identity; command words are quoted", async () => {
  const r = remote({ user: "root", port: 2222, identity: "/keys/my key" });
  const res = await r.run(["echo", "a b", "it's"]);
  assert.equal(res.code, 0);
  assert.equal(Buffer.from(res.stdout).toString("utf8"), "a b it's\n");
  const argv = calls()[0]!;
  assert.deepEqual(argv.slice(0, 4), ["-o", "BatchMode=yes", "-o", "ConnectTimeout=10"]);
  assert.ok(argv.includes("-T"));
  assert.deepEqual(argv.slice(argv.indexOf("-p"), argv.indexOf("-p") + 2), ["-p", "2222"]);
  assert.deepEqual(argv.slice(argv.indexOf("-i"), argv.indexOf("-i") + 2), ["-i", "/keys/my key"]);
  assert.equal(argv.at(-2), "root@target");
  assert.equal(argv.at(-1), `'echo' 'a b' 'it'\\''s'`);
});

test("run: extra ssh options are passed as -o pairs, in order, before the host", async () => {
  const r = remote({ sshOptions: ["MACs=hmac-sha2-256-etm@openssh.com", "ServerAliveInterval=5"] });
  assert.equal((await r.run(["true"])).code, 0);
  const argv = calls().at(-1)!;
  const at = argv.indexOf("MACs=hmac-sha2-256-etm@openssh.com");
  assert.ok(at > 0 && argv[at - 1] === "-o");
  assert.deepEqual(argv.slice(at + 1, at + 3), ["-o", "ServerAliveInterval=5"]);
  assert.ok(at < argv.indexOf("target"));
});

test("run: without user the host is passed alone; remote code, stdout and stderr come back", async () => {
  const res = await remote().run(["sh", "-c", "echo out; echo err >&2; exit 3"]);
  assert.equal(res.code, 3);
  assert.equal(Buffer.from(res.stdout).toString("utf8"), "out\n");
  assert.equal(res.stderr, "err\n");
  assert.equal(calls()[0]!.at(-2), "target");
});

test("run: input reaches the remote command's stdin", async () => {
  const res = await remote().run(["cat"], Buffer.from("hello"));
  assert.equal(Buffer.from(res.stdout).toString("utf8"), "hello");
});

test("run: an ssh binary that cannot start gives SSH_FAILED", async () => {
  const r = new Remote({ host: "target", ssh: join(root, "no-such-ssh") });
  await assert.rejects(r.run(["true"]), (e: unknown) => e instanceof RemoteError && e.code === "SSH_FAILED");
});

test("constructor rejects a host that looks like an option", () => {
  assert.throws(() => new Remote({ host: "-oProxyCommand=x" }), RemoteError);
});

test("push: paths with spaces and quotes on both sides, bytes intact, mode applied", async () => {
  const localDir = trickyDir("local");
  const remoteDir = trickyDir("remote");
  const local = join(localDir, "my agent's file.bin");
  const bytes = Buffer.from([0, 1, 2, 255, 254, 10, 13, 39, 34, 0]);
  writeFileSync(local, bytes);
  const dest = join(remoteDir, "it's here.bin");
  await remote().push(local, dest, "755");
  assert.deepEqual(readFileSync(dest), bytes);
  assert.equal(statSync(dest).mode & 0o777, 0o755);
  assert.match(calls()[0]!.at(-1)!, /^cat > '.*' && chmod '755' '.*'$/);
});

test("push without a mode does not call chmod", async () => {
  const dir = trickyDir("nomode");
  const local = join(dir, "a.txt");
  writeFileSync(local, "x");
  await remote().push(local, join(dir, "b b.txt"));
  assert.equal(readFileSync(join(dir, "b b.txt"), "utf8"), "x");
  assert.ok(!calls()[0]!.at(-1)!.includes("chmod"));
});

test("push into a missing remote directory gives SSH_FAILED with the shell's message", async () => {
  const dir = trickyDir("pushfail");
  const local = join(dir, "a.txt");
  writeFileSync(local, "x");
  await assert.rejects(remote().push(local, join(dir, "missing", "a.txt")), (e: unknown) => {
    return e instanceof RemoteError && e.code === "SSH_FAILED" && e.stderr !== "";
  });
});

test("pull: paths with spaces and quotes, bytes intact", async () => {
  const remoteDir = trickyDir("pullremote");
  const localDir = trickyDir("pulllocal");
  const src = join(remoteDir, "run 1's.nfl");
  const bytes = Buffer.from([78, 70, 76, 49, 0, 255, 0, 10]);
  writeFileSync(src, bytes);
  const dest = join(localDir, "copy of 'run'.nfl");
  await remote().pull(src, dest);
  assert.deepEqual(readFileSync(dest), bytes);
});

test("pull of a missing file gives NOT_FOUND and writes nothing", async () => {
  const dir = trickyDir("pullmissing");
  const dest = join(dir, "out.nfl");
  await assert.rejects(remote().pull(join(dir, "nope.nfl"), dest), (e: unknown) => {
    return e instanceof RemoteError && e.code === "NOT_FOUND" && /no such file/i.test(e.stderr);
  });
  assert.equal(existsSync(dest), false);
});

test("exists: executable file is true; plain file and missing file are false", async () => {
  const dir = trickyDir("exists");
  const exe = join(dir, "agent's bin");
  writeFileSync(exe, "#!/bin/sh\n");
  chmodSync(exe, 0o755);
  const plain = join(dir, "plain file");
  writeFileSync(plain, "x");
  chmodSync(plain, 0o644);
  const r = remote();
  assert.equal(await r.exists(exe), true);
  assert.equal(await r.exists(plain), false);
  assert.equal(await r.exists(join(dir, "missing")), false);
});

test("an unreachable host (exit 255) gives SSH_FAILED from exists, push, pull and run-based record", async () => {
  process.env.FAKE_SSH_EXIT = "255";
  const dir = trickyDir("down");
  const local = join(dir, "a.txt");
  writeFileSync(local, "x");
  const r = remote();
  const failed = (e: unknown) => e instanceof RemoteError && e.code === "SSH_FAILED" && /Connection refused/.test(e.stderr);
  await assert.rejects(r.exists("/x"), failed);
  await assert.rejects(r.push(local, "/x"), failed);
  await assert.rejects(r.pull("/x", join(dir, "out")), failed);
  await assert.rejects(
    record(r, { agentLocal: local, agentRemote: "/x", pid: 1, out: join(dir, "o"), remoteOut: "/y", agentArgs: [] }),
    failed,
  );
});

// Fake agent: writes what it was given into the -o file, like the real one writes a .nfl.
const FAKE_AGENT = `#!/bin/sh
pid=""; out=""; rest=""
while [ $# -gt 0 ]; do
  case "$1" in
    -p) pid="$2"; shift 2;;
    -o) out="$2"; shift 2;;
    *) rest="$rest [$1]"; shift;;
  esac
done
printf 'NFL-FAKE pid=%s%s\\n' "$pid" "$rest" > "$out"
`;

test("record: explicit paths: pushes the agent, runs it, pulls the file, removes the remote copy", async () => {
  const remoteDir = trickyDir("record-remote");
  const localDir = trickyDir("record-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const agentRemote = join(remoteDir, "bin's agent");
  const remoteOut = join(remoteDir, "out file's.nfl");
  const out = join(localDir, "got it.nfl");
  const r = remote({ user: "root" });
  const opts = { agentLocal, agentRemote, pid: 4242, out, remoteOut, agentArgs: ["--mode", "cpu", "-d", "2"], tmpBase: remoteDir };

  await record(r, opts);

  assert.equal(readFileSync(out, "utf8"), "NFL-FAKE pid=4242 [--mode] [cpu] [-d] [2]\n");
  assert.equal(existsSync(remoteOut), false);
  assert.equal(statSync(agentRemote).mode & 0o777, 0o700);
  const cmds = calls().map((c) => c.at(-1)!);
  assert.equal(cmds.length, 7); // mktemp, push, sha256sum, run agent, pull, rm out, rm private dir
  assert.match(cmds[0]!, /^'mktemp' '-d' /);
  assert.match(cmds[1]!, /^cat > .*bin'\\''s agent' && chmod '700' /);
  assert.match(cmds[2]!, /^'sha256sum' '.*bin'\\''s agent'$/);
  assert.match(cmds[3]!, /^'.*bin'\\''s agent' '-p' '4242' '-o' '.*' '--mode' 'cpu' '-d' '2'$/);
  assert.match(cmds[4]!, /^cat '/);
  assert.match(cmds[5]!, /^'rm' '-f' /);
  assert.match(cmds[6]!, /^'rm' '-rf' '.*\/ntoflame\.[A-Za-z0-9]+'$/);
});

test("record: a pushed agent whose sha256 differs from the local file is never run", async () => {
  const base = trickyDir("record-sha");
  const localDir = trickyDir("record-sha-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const out = join(localDir, "o.nfl");
  process.env.FAKE_SSH_SHA256 = "0".repeat(64);
  try {
    await assert.rejects(
      record(remote(), { agentLocal, pid: 5, out, agentArgs: [], tmpBase: base }),
      (e: unknown) => e instanceof RemoteError && e.code === "AGENT_MISMATCH" && /does not match/.test(e.message),
    );
  } finally {
    delete process.env.FAKE_SSH_SHA256;
  }
  const cmds = calls().map((c) => c.at(-1)!);
  assert.ok(!cmds.some((c) => c.includes("'-p' '5'")), "the agent was not started");
  assert.equal(existsSync(out), false);
  assert.match(cmds.at(-1)!, /^'rm' '-rf' /, "the private directory is still removed");
  assert.deepEqual(readdirSync(base), []);
});

test("record: a target with neither sha256sum nor openssl is checked by reading the copy back", async () => {
  const base = trickyDir("record-nosha");
  const localDir = trickyDir("record-nosha-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const out = join(localDir, "o.nfl");
  process.env.FAKE_SSH_NO_SHA256 = "1";
  process.env.FAKE_SSH_NO_OPENSSL = "1";
  process.env.NTOFLAME_VERIFY_SHOW = "1";
  let summary = "";
  try {
    summary = await record(remote(), { agentLocal, pid: 6, out, agentArgs: [], tmpBase: base });
  } finally {
    delete process.env.FAKE_SSH_NO_SHA256;
    delete process.env.FAKE_SSH_NO_OPENSSL;
    delete process.env.NTOFLAME_VERIFY_SHOW;
  }
  assert.match(summary, /^Agent verified on the target with readback\.\n/);
  assert.doesNotMatch(summary, /not verified/);
  assert.equal(readFileSync(out, "utf8"), "NFL-FAKE pid=6\n");
  const cmds = calls().map((c) => c.at(-1)!);
  assert.ok(cmds.some((c) => /^'cat' '.*ntoflame-agent'$/.test(c)), "the copy was read back");
});

test("record: a copy that reads back different from the local file stops the run", async () => {
  const base = trickyDir("record-readback-bad");
  const localDir = trickyDir("record-readback-bad-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const out = join(localDir, "o.nfl");
  process.env.FAKE_SSH_NO_SHA256 = "qnx";
  process.env.FAKE_SSH_NO_OPENSSL = "1";
  process.env.FAKE_SSH_CAT_EXTRA = "# changed on the target\n";
  try {
    await assert.rejects(
      record(remote(), { agentLocal, pid: 9, out, agentArgs: [], tmpBase: base }),
      (e: unknown) => e instanceof RemoteError && e.code === "AGENT_MISMATCH" && /so it was not run/.test(e.message),
    );
  } finally {
    delete process.env.FAKE_SSH_NO_SHA256;
    delete process.env.FAKE_SSH_NO_OPENSSL;
    delete process.env.FAKE_SSH_CAT_EXTRA;
  }
  assert.equal(existsSync(out), false, "the agent never ran");
});

// The default QNX 8.0 mkqnximage image: no sha256sum, but openssl is there.
test("record: without sha256sum the agent is verified with openssl, and no note is printed", async () => {
  const base = trickyDir("record-openssl");
  const localDir = trickyDir("record-openssl-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const out = join(localDir, "o.nfl");
  process.env.FAKE_SSH_NO_SHA256 = "qnx"; // exit 126, as QNX's sh reports a missing command
  process.env.FAKE_SSH_OPENSSL_SHA256 = createHash("sha256").update(FAKE_AGENT).digest("hex");
  let summary = "";
  try {
    summary = await record(remote(), { agentLocal, pid: 7, out, agentArgs: [], tmpBase: base });
  } finally {
    delete process.env.FAKE_SSH_NO_SHA256;
    delete process.env.FAKE_SSH_OPENSSL_SHA256;
  }
  assert.doesNotMatch(summary, /not verified/);
  assert.equal(readFileSync(out, "utf8"), "NFL-FAKE pid=7\n");
  const cmds = calls().map((c) => c.at(-1)!);
  assert.ok(cmds.some((c) => /^'openssl' 'dgst' '-sha256' '-r' /.test(c)), "openssl was asked for the hash");
});

test("record: an openssl hash that differs from the local file stops the run", async () => {
  const base = trickyDir("record-openssl-bad");
  const localDir = trickyDir("record-openssl-bad-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const out = join(localDir, "o.nfl");
  process.env.FAKE_SSH_NO_SHA256 = "1";
  process.env.FAKE_SSH_OPENSSL_SHA256 = "1".repeat(64);
  try {
    await assert.rejects(
      record(remote(), { agentLocal, pid: 8, out, agentArgs: [], tmpBase: base }),
      (e: unknown) => e instanceof RemoteError && e.code === "AGENT_MISMATCH",
    );
  } finally {
    delete process.env.FAKE_SSH_NO_SHA256;
    delete process.env.FAKE_SSH_OPENSSL_SHA256;
  }
  const cmds = calls().map((c) => c.at(-1)!);
  assert.ok(!cmds.some((c) => c.includes("'-p' '8'")), "the agent was not started");
  assert.equal(existsSync(out), false);
});

test("record: an agent already on the target that differs is replaced before it runs", async () => {
  const remoteDir = trickyDir("record-stale");
  const localDir = trickyDir("record-stale-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const agentRemote = join(remoteDir, "agent");
  // A stale or swapped agent: executable, but not the one on this host.
  writeFileSync(agentRemote, "#!/bin/sh\necho planted >&2\nexit 9\n", { mode: 0o755 });
  const out = join(localDir, "o.nfl");
  await record(remote(), { agentLocal, agentRemote, pid: 1, out, agentArgs: [], tmpBase: remoteDir });
  assert.equal(readFileSync(agentRemote, "utf8"), FAKE_AGENT, "the local agent was pushed over it");
  assert.equal(readFileSync(out, "utf8"), "NFL-FAKE pid=1\n");
});

test("record: by default agent and output live in a private directory that is removed after", async () => {
  const base = trickyDir("record-private");
  const localDir = trickyDir("record-private-local");
  const agentLocal = join(localDir, "ntoflame-agent");
  writeFileSync(agentLocal, FAKE_AGENT);
  const out = join(localDir, "o.nfl");
  for (const noMktemp of [false, true]) {
    if (noMktemp) process.env.FAKE_SSH_NO_MKTEMP = "1";
    writeFileSync(logPath, "");
    try {
      await record(remote(), { agentLocal, pid: 3, out, agentArgs: [], tmpBase: base });
    } finally {
      delete process.env.FAKE_SSH_NO_MKTEMP;
    }
    assert.equal(readFileSync(out, "utf8"), "NFL-FAKE pid=3\n");
    const cmds = calls().map((c) => c.at(-1)!);
    const made = noMktemp ? cmds.find((c) => c.startsWith("'mkdir' '-m' '700' ")) : cmds[0];
    assert.ok(made, `private directory command (no mktemp: ${noMktemp})`);
    const run = cmds.find((c) => c.includes("'-p' '3'"))!;
    assert.match(run, /^'.*\/ntoflame\.[A-Za-z0-9]+\/ntoflame-agent' '-p' '3' '-o' '.*\/ntoflame\.[A-Za-z0-9]+\/out\.nfl'$/);
    assert.match(cmds.at(-1)!, /^'rm' '-rf' /);
    assert.deepEqual(readdirSync(base), [], "nothing is left on the target");
  }
});

test("record: an agent that exits non-zero gives SSH_FAILED with its message and copies nothing", async () => {
  const remoteDir = trickyDir("record-bad-remote");
  const localDir = trickyDir("record-bad-local");
  const agentLocal = join(localDir, "agent");
  writeFileSync(agentLocal, "#!/bin/sh\necho 'cannot attach to pid' >&2\nexit 2\n");
  const out = join(localDir, "out.nfl");
  await assert.rejects(
    record(remote(), {
      agentLocal,
      agentRemote: join(remoteDir, "agent"),
      pid: 7,
      out,
      remoteOut: join(remoteDir, "o.nfl"),
      agentArgs: [],
    }),
    (e: unknown) => e instanceof RemoteError && e.code === "SSH_FAILED" && /cannot attach to pid/.test(e.stderr) && /exit 2/.test(e.message),
  );
  assert.equal(existsSync(out), false);
});
