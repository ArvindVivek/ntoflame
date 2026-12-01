#!/usr/bin/env node
// Stand-in for ssh in tests. It logs its argv as one JSON line to FAKE_SSH_LOG,
// then runs the remote command with a local `sh -c` (as a real sshd would), so
// quoting bugs show up as real shell errors. FAKE_SSH_EXIT=255 makes it fail
// like an unreachable host instead.
import { appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const argv = process.argv.slice(2);
if (process.env.FAKE_SSH_LOG) {
  appendFileSync(process.env.FAKE_SSH_LOG, JSON.stringify(argv) + "\n");
}

if (process.env.FAKE_SSH_EXIT) {
  process.stderr.write("ssh: connect to host target port 22: Connection refused\n");
  process.exit(Number(process.env.FAKE_SSH_EXIT));
}

// Options that take a value; the first other word is the host, the rest the command.
const withValue = new Set(["-o", "-p", "-i", "-l"]);
let i = 0;
while (i < argv.length && argv[i].startsWith("-")) {
  i += withValue.has(argv[i]) ? 2 : 1;
}
const command = argv.slice(i + 1).join(" ");

// FAKE_SSH_NO_MKTEMP=1 stands in for a target image that ships no mktemp.
if (process.env.FAKE_SSH_NO_MKTEMP && command.startsWith("'mktemp'")) {
  process.stderr.write("sh: mktemp: not found\n");
  process.exit(127);
}
// FAKE_SSH_NO_SHA256=1: no sha256sum on the image. FAKE_SSH_SHA256=<hex>: the file on
// the target hashes to <hex>, standing in for a copy changed after the upload.
if (command.startsWith("'sha256sum'")) {
  // "qnx": answer as QNX 8.0's sh does for a missing command (exit 126, seen on the guest).
  if (process.env.FAKE_SSH_NO_SHA256 === "qnx") {
    process.stderr.write("sh: sha256sum: cannot execute - No such file or directory\n");
    process.exit(126);
  }
  if (process.env.FAKE_SSH_NO_SHA256) {
    process.stderr.write("sh: sha256sum: not found\n");
    process.exit(127);
  }
  if (process.env.FAKE_SSH_SHA256) {
    process.stdout.write(`${process.env.FAKE_SSH_SHA256}  file\n`);
    process.exit(0);
  }
}
// FAKE_SSH_NO_OPENSSL=1: no openssl either. FAKE_SSH_OPENSSL_SHA256=<hex>: openssl's
// answer in its `dgst -r` form ("<hex> *<file>"), as on the default QNX 8.0 image.
if (command.startsWith("'openssl'")) {
  if (process.env.FAKE_SSH_NO_OPENSSL) {
    process.stderr.write("sh: openssl: not found\n");
    process.exit(127);
  }
  if (process.env.FAKE_SSH_OPENSSL_SHA256) {
    process.stdout.write(`${process.env.FAKE_SSH_OPENSSL_SHA256} *file\n`);
    process.exit(0);
  }
}

// FAKE_SSH_CAT_EXTRA=<text>: the copy read back from the target has this text added,
// standing in for a copy changed after the upload.
if (command.startsWith("'cat' ") && !command.includes(">") && process.env.FAKE_SSH_CAT_EXTRA) {
  const r0 = spawnSync("sh", ["-c", command], { stdio: ["inherit", "pipe", "inherit"] });
  process.stdout.write(Buffer.concat([r0.stdout, Buffer.from(process.env.FAKE_SSH_CAT_EXTRA)]));
  process.exit(r0.status ?? 1);
}

const res = spawnSync("sh", ["-c", command], { stdio: "inherit" });
process.exit(res.status ?? 1);
