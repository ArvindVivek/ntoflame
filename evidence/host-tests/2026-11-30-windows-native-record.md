# Recording from native Windows (2026-11-30)

Question: the QNX guest runs under QEMU inside WSL2. Can the host tool run on Windows
itself, outside WSL, and still reach it? Answer: yes, with one ssh setting. Everything
below was run, not inferred.

## Setup

- Guest: QNX 8.0.0 x86_64, 2 vCPUs, QEMU 10.2.1/KVM inside WSL2, ssh forwarded to
  `127.0.0.1:2301` inside WSL.
- Windows 11, PowerShell, `C:\WINDOWS\System32\OpenSSH\ssh.exe` (OpenSSH_for_Windows_9.5p2),
  Node v22.11.0, the Windows clone of this repo with `build\qnx\ntoflame-agent` copied
  from the WSL build.

## What happened

1. `Test-NetConnection 127.0.0.1 -Port 2301` succeeds: WSL2 forwards the port to Windows.
2. Plain `ssh.exe -p 2301 root@127.0.0.1 uname -a` fails after the key exchange:

   ```
   Corrupted MAC on input.
   ssh_dispatch_run_fatal: Connection to 127.0.0.1 port 2301: message authentication code incorrect
   ```

3. With `-o MACs=hmac-sha2-256-etm@openssh.com` it works and prints
   `QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64`. OpenSSH 10.x inside WSL does
   not need the setting.
4. `ntoflame record` got a `--ssh-option KEY=VALUE` option for this. From PowerShell:

   ```
   node --experimental-strip-types host\bin\ntoflame.ts record root@127.0.0.1 --port 2301 `
     -i <key> --ssh-option MACs=hmac-sha2-256-etm@openssh.com -p 24821782 -d 5 --mode cpu -o win-spin-cpu.nfl
   ```

   Agent summary, as printed:

   ```
   ntoflame-agent: recorded 2485 samples of process 24821782 over 5.0 s at 499 per second (2491 ticks, 0 skipped because the agent fell behind, 0.0%); 2482 threads paused for their sample, 3 pauses failed, 0 idle stacks reused, 0 stacks cut short, 0 with no valid instruction address; the agent used 1.1% of one CPU; it ended because the time limit was reached
   ```

5. `ntoflame report win-spin-cpu.nfl --bin build\qnx` on Windows: `spin_a` 69.3% (67.5 to
   71.1), `spin_b` 30.7% (28.9 to 32.5); the planted split is 70:30. libc frames show as
   `libc.so.6+0x...` because the Windows side has no SDP (`QNX_TARGET` unset); pass
   `--sysroot` to name them.
6. `ntoflame view ... --no-open` wrote a speedscope file and `ntoflame svg` wrote a flame
   graph, both exit 0.

## Notes

- Node 22.11 needs `--experimental-strip-types` to run the `.ts` entry point; Node 22.18 or
  newer does not.
- The ssh key lives in WSL (`~/.ssh/id_ed25519`). For this test a copy was placed in a
  temporary Windows folder and deleted afterward. The routine path is to run ntoflame
  inside WSL, where the key, the SDP and the guest already are (`docs/windows-runbook.md`).
- Development run on a busy PC; the shares above are not the published accuracy numbers
  (those are in `evidence/accuracy/`).
