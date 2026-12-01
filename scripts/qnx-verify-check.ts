// Runs `record`'s agent check on a real target, every way it can go.
//
//   node scripts/qnx-verify-check.ts [AGENT]     (default build/qnx/ntoflame-agent)
//
// For the copy as pushed, and again after one byte is added to it on the
// target, it asks for each method in turn (sha256sum, openssl, read back with
// cat) and prints what happened. A method whose tool the target lacks falls
// through to the next, as in a real run; the method that did the check is
// printed. The exit code is 0 only if every unchanged copy was accepted and
// every changed copy refused. Settings: NTOFLAME_HOST, NTOFLAME_PORT,
// NTOFLAME_KEY, NTOFLAME_RDIR as in scripts/qnx-accuracy.sh.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { Remote, RemoteError, verifyAgent, type VerifyMethod } from "../host/src/remote.ts";

const agent = process.argv[2] ?? "build/qnx/ntoflame-agent";
const [user, host] = (process.env.NTOFLAME_HOST ?? "root@127.0.0.1").split("@") as [string, string];
const r = new Remote({
  host,
  user,
  port: Number(process.env.NTOFLAME_PORT ?? "2301"),
  identity: process.env.NTOFLAME_KEY ?? `${homedir()}/.ssh/id_ed25519`,
  sshOptions: ["BatchMode=yes", "LogLevel=ERROR"],
});
const rdir = `${process.env.NTOFLAME_RDIR ?? "/data/nf"}/verify-check`;
const copy = `${rdir}/ntoflame-agent`;
const text = (b: Uint8Array): string => Buffer.from(b).toString("utf8").trim();
let bad = 0;

console.log(`local agent: ${agent}, sha256 ${createHash("sha256").update(readFileSync(agent)).digest("hex")}`);
for (const tool of ["sha256sum", "openssl", "cksum", "cat"]) {
  const w = await r.run(["which", tool]);
  console.log(`target has ${tool}: ${w.code === 0 ? text(w.stdout) : "no"}`);
}
await r.run(["mkdir", "-p", rdir]);
for (const changed of [false, true]) {
  await r.push(agent, copy, "700");
  if (changed) await r.runCommand(`echo x >> '${copy}'`);
  console.log(changed ? "\ncopy on the target with one line added after the upload:" : "\ncopy on the target as uploaded:");
  for (const only of ["sha256sum", "openssl", "readback"] as VerifyMethod[]) {
    let line: string;
    try {
      const how = await verifyAgent(r, agent, copy, only);
      line = `accepted, checked with ${how}`;
      if (changed) bad++;
    } catch (e) {
      if (!(e instanceof RemoteError) || e.code !== "AGENT_MISMATCH") throw e;
      line = `refused (AGENT_MISMATCH): ${e.message.replace(/sha256 (\w{12})\w+, expected (\w{12})\w+/, "sha256 $1..., expected $2...")}`;
      if (!changed) bad++;
    }
    console.log(`  asked for ${only.padEnd(9)} -> ${line}`);
  }
}
await r.run(["rm", "-rf", rdir]);
console.log(bad === 0 ? "\nRESULT PASS every unchanged copy accepted, every changed copy refused" : `\nRESULT FAIL ${bad} wrong answers`);
process.exit(bad === 0 ? 0 : 1);
