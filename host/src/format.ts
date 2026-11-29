// The ntoflame sample stream ("NFL1"), frozen 2026-11-28.
// TypeScript half of docs/design.md section 3.1. The C half is
// target/include/nfl_format.h; tests/host/format-parity.test.ts keeps them equal.

export const NFL_MAGIC = "NFL1";
export const NFL_VERSION = 1;

export const NFL_REC_MODULE = 1;
export const NFL_REC_THREAD = 2;
export const NFL_REC_SAMPLE = 3;
export const NFL_REC_SERVER = 4;
export const NFL_REC_END = 5;

export const NFL_MAX_FRAMES = 64;

export const NFL_MODE_WALL = 1;
export const NFL_MODE_CPU = 2;

export const NFL_ST_UNKNOWN = 0;
export const NFL_ST_RUNNING = 1;
export const NFL_ST_READY = 2;
export const NFL_ST_SEND = 3;
export const NFL_ST_RECEIVE = 4;
export const NFL_ST_REPLY = 5;
export const NFL_ST_MUTEX = 6;
export const NFL_ST_CONDVAR = 7;
export const NFL_ST_SEM = 8;
export const NFL_ST_NANOSLEEP = 9;
export const NFL_ST_JOIN = 10;
export const NFL_ST_SIGWAIT = 11;
export const NFL_ST_INTR = 12;
export const NFL_ST_WAITPAGE = 13;
export const NFL_ST_STOPPED = 14;
export const NFL_ST_RWLOCK = 15;
export const NFL_ST_MQ = 16;
export const NFL_ST_OTHER = 17;
export const NFL_ST_COUNT = 18;

export const NFL_SF_IPINVAL = 0x01;
export const NFL_SF_HELD = 0x02;
export const NFL_SF_TRUNCATED = 0x04;
export const NFL_SF_SCANNED = 0x08;
export const NFL_SF_BRIDGED = 0x10;
export const NFL_SF_REUSED = 0x20;

export const NFL_HEADER_BYTES = 48;
export const NFL_MODULE_FIXED_BYTES = 48;
export const NFL_SAMPLE_FIXED_BYTES = 32;
export const NFL_END_BYTES = 48;

export const NFL_HF_READONLY = 0x01;
export const NFL_HF_HOLD_AUTO = 0x02;
export const NFL_HF_HOLD_ALWAYS = 0x04;
export const NFL_HF_READY = 0x08;
export const NFL_HF_SIM = 0x10;

// Short state names for reports and tables, indexed by NFL_ST_*.
export const STATE_NAMES: readonly string[] = [
  "UNKNOWN", "RUNNING", "READY", "SEND", "RECEIVE", "REPLY", "MUTEX", "CONDVAR", "SEM",
  "SLEEP", "JOIN", "SIGWAIT", "INTR", "WAITPAGE", "STOPPED", "RWLOCK", "MQUEUE", "OTHER",
];

// Leaf-frame labels, see docs/design.md section 3.2. {server} is replaced by the
// server's executable basename, or "pid N" when the name is unknown.
// RUNNING has no label: the top real frame already says where the CPU is.
export const LEAF_LABELS: Readonly<Record<number, string | null>> = {
  [NFL_ST_UNKNOWN]: "[unknown state]",
  [NFL_ST_RUNNING]: null,
  [NFL_ST_READY]: "[READY: preempted]",
  [NFL_ST_SEND]: "[SEND: waiting for {server} to receive]",
  [NFL_ST_RECEIVE]: "[RECEIVE: idle, waiting for a message]",
  [NFL_ST_REPLY]: "[REPLY: waiting on {server}]",
  [NFL_ST_MUTEX]: "[MUTEX: waiting for a lock]",
  [NFL_ST_CONDVAR]: "[CONDVAR: waiting for a signal]",
  [NFL_ST_SEM]: "[SEM: waiting on a semaphore]",
  [NFL_ST_NANOSLEEP]: "[SLEEP]",
  [NFL_ST_JOIN]: "[JOIN: waiting for a thread to exit]",
  [NFL_ST_SIGWAIT]: "[SIGNAL: waiting for a signal]",
  [NFL_ST_INTR]: "[INTERRUPT: waiting for an interrupt]",
  [NFL_ST_WAITPAGE]: "[PAGE: waiting for memory]",
  [NFL_ST_STOPPED]: "[STOPPED]",
  [NFL_ST_RWLOCK]: "[RWLOCK: waiting for a lock]",
  [NFL_ST_MQ]: "[MQUEUE: waiting on a message queue]",
  [NFL_ST_OTHER]: "[OTHER WAIT]",
};
