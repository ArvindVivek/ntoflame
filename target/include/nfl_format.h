/*
 * nfl_format.h - the ntoflame sample stream ("NFL1"), frozen 2026-11-28.
 *
 * This header is the C half of the contract in docs/design.md section 3.1.
 * The TypeScript half is host/src/format.ts. tests/host/format-parity.test.ts
 * fails if the two disagree, so change both in one commit or not at all.
 *
 * Plain C11, no QNX headers: the target writes our own state codes (below),
 * never raw <sys/states.h> numbers, because QNX does not document those values.
 */
#ifndef NFL_FORMAT_H
#define NFL_FORMAT_H

#include <stdint.h>

#define NFL_MAGIC "NFL1"        /* 4 bytes at offset 0 */
#define NFL_VERSION 1u

/* Stream layout: header, then records. Every record starts with a 4-byte
 * prefix: u8 type, u8 reserved (0), u16 payload length in bytes.
 * All integers little-endian. Strings are u16 length + bytes, no NUL. */
#define NFL_REC_MODULE 1u   /* an executable mapping (ELF text) */
#define NFL_REC_THREAD 2u   /* a thread's name */
#define NFL_REC_SAMPLE 3u   /* one thread at one tick */
#define NFL_REC_SERVER 4u   /* pid -> executable name, for wait labels */
#define NFL_REC_END    5u   /* run totals; always the last record */

#define NFL_MAX_FRAMES 64u  /* hard cap on frames per sample */

/* Sampling mode (header field "mode"). */
#define NFL_MODE_WALL 1u    /* every thread every tick, whatever its state */
#define NFL_MODE_CPU  2u    /* only threads in RUNNING (and READY if asked) */

/* Thread state codes, our own stable numbering. */
#define NFL_ST_UNKNOWN   0u
#define NFL_ST_RUNNING   1u
#define NFL_ST_READY     2u
#define NFL_ST_SEND      3u
#define NFL_ST_RECEIVE   4u
#define NFL_ST_REPLY     5u
#define NFL_ST_MUTEX     6u
#define NFL_ST_CONDVAR   7u
#define NFL_ST_SEM       8u
#define NFL_ST_NANOSLEEP 9u
#define NFL_ST_JOIN      10u
#define NFL_ST_SIGWAIT   11u  /* SIGWAITINFO and SIGSUSPEND */
#define NFL_ST_INTR      12u
#define NFL_ST_WAITPAGE  13u
#define NFL_ST_STOPPED   14u
#define NFL_ST_RWLOCK    15u  /* RWLOCK_READ and RWLOCK_WRITE */
#define NFL_ST_MQ        16u  /* MQ_SEND and MQ_RECEIVE */
#define NFL_ST_OTHER     17u  /* any state not listed; raw name kept in logs */
#define NFL_ST_COUNT     18u

/* Sample flags (u8). */
#define NFL_SF_IPINVAL    0x01u  /* procfs set _DEBUG_FLAG_IPINVAL */
#define NFL_SF_HELD       0x02u  /* thread was held (THREADCTL HOLD) while read */
#define NFL_SF_TRUNCATED  0x04u  /* frame walk stopped before a root frame */
#define NFL_SF_SCANNED    0x08u  /* frames came from stack scanning: approximate */
#define NFL_SF_BRIDGED    0x10u  /* frame 1 taken from [sp] (leaf without frame) */
#define NFL_SF_REUSED     0x20u  /* thread had not run since last tick: stack reused */

/* Header flags (nfl_header.flags). The hold policy is two bits: neither set
 * means --hold never. */
#define NFL_HF_READONLY    0x01u  /* ctl not writable (debugger attached): no holds possible */
#define NFL_HF_HOLD_AUTO   0x02u  /* --hold auto: threads held for each fresh stack read */
#define NFL_HF_HOLD_ALWAYS 0x04u  /* --hold always: every sampled thread held */
#define NFL_HF_READY       0x08u  /* cpu mode also samples READY threads (--ready) */
#define NFL_HF_SIM         0x10u  /* written by the simulator, not a real target */

/* Fixed-size header, 48 bytes, at offset 0. */
typedef struct nfl_header {
    char     magic[4];      /* "NFL1" */
    uint16_t version;       /* NFL_VERSION */
    uint16_t mode;          /* NFL_MODE_* */
    uint32_t pid;
    uint32_t hz;            /* requested rate */
    uint64_t start_ns;      /* CLOCK_REALTIME at start, for the report only */
    uint32_t jitter_pct;    /* +/- jitter on the period, percent */
    uint32_t ncpu;          /* CPUs online on the target */
    uint32_t flags;         /* NFL_HF_* */
    uint32_t seed;          /* jitter PRNG seed, so a run's tick sequence can be replayed */
    uint64_t reserved1;
} nfl_header;

#define NFL_HEADER_BYTES 48u
_Static_assert(sizeof(nfl_header) == NFL_HEADER_BYTES, "nfl_header must be 48 bytes");

/* NFL_REC_MODULE payload: u64 vaddr, u64 size, u64 file_offset, u32 prot,
 * u8[20] build_id (zeros if none), then string path. */
#define NFL_MODULE_FIXED_BYTES 48u

/* NFL_REC_THREAD payload: u32 tid, string name. */

/* NFL_REC_SAMPLE payload, fixed part 32 bytes, then u64 frames[nframes]:
 *   u64 t_ns         monotonic ns since start
 *   u32 tid
 *   u8  state        NFL_ST_*
 *   u8  flags        NFL_SF_*
 *   u8  priority
 *   u8  reserved
 *   u16 last_cpu
 *   u16 nframes      frames[0] is the ip; frames[1..] are return addresses
 *   i32 blocked_pid  for SEND/REPLY: the server pid; else -1
 *   i32 blocked_chid for SEND/REPLY: the channel; for RECEIVE: own chid; else -1
 *   u32 reserved
 */
#define NFL_SAMPLE_FIXED_BYTES 32u

/* NFL_REC_SERVER payload: u32 pid, string name (basename of exefile). */

/* NFL_REC_END payload, 48 bytes:
 *   u64 ticks, u64 samples, u64 dropped (tick overruns),
 *   u64 elapsed_ns, u64 sampler_cpu_ns (our own sutime), u64 reserved */
#define NFL_END_BYTES 48u

#endif /* NFL_FORMAT_H */
