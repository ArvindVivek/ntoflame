/* The seam between the portable sampler and a target (frozen contract,
 * 2026-11-28).
 *
 * target/qnx/procfs.c implements this with /proc devctls; target/src/
 * sim_backend.c implements it with a scripted fake process. The sampler
 * never calls anything else that touches the target or the clock.
 *
 * Return codes: NFL_B_OK, or one of the negative NFL_B_* values. Backends
 * map their native errors onto these so the sampler can decide portably.
 */
#ifndef NFL_BACKEND_H
#define NFL_BACKEND_H

#include <stddef.h>
#include <stdint.h>

#define NFL_B_OK 0
#define NFL_B_END (-1)   /* thread_next: no thread with tid >= the one asked for */
#define NFL_B_GONE (-2)  /* the target process has exited */
#define NFL_B_PERM (-3)  /* not allowed (missing ability, other uid) */
#define NFL_B_FAULT (-4) /* address not readable */
#define NFL_B_ERR (-5)   /* anything else */

/* Path buffer size for maps and names. */
#define NFL_PATH_MAX 256u

/* Thread status flags (nfl_thread_status.flags). */
#define NFL_TS_IPINVAL 0x1u /* the ip is not valid (_DEBUG_FLAG_IPINVAL) */

typedef struct nfl_thread_status {
    uint32_t tid;
    uint8_t state;     /* NFL_ST_*: the backend maps native states */
    uint8_t priority;
    uint16_t last_cpu;
    uint32_t flags;    /* NFL_TS_* */
    uint64_t ip;
    uint64_t sp;
    uint64_t stkbase;  /* lowest address of the stack, 0 if unknown */
    uint64_t stksize;  /* 0 if unknown */
    uint64_t sutime_ns; /* CPU time the thread has used so far */
    int32_t blocked_pid;  /* server pid when SEND/REPLY blocked, else -1 */
    int32_t blocked_chid; /* channel id when SEND/REPLY blocked, else -1 */
} nfl_thread_status;

typedef struct nfl_regs {
    uint64_t ip;
    uint64_t sp;
    uint64_t fp; /* rbp on x86_64 */
} nfl_regs;

/* One executable mapping. */
typedef struct nfl_map {
    uint64_t vaddr;
    uint64_t size;
    uint64_t file_offset;
    uint32_t prot;
    uint8_t build_id[20]; /* zero-filled if unknown */
    char path[NFL_PATH_MAX];
} nfl_map;

typedef struct nfl_backend_ops {
    /* Status of the first thread whose tid is >= tid (QNX TIDSTATUS rule).
     * NFL_B_END past the last thread. */
    int (*thread_next)(void *ctx, uint32_t tid, nfl_thread_status *out);
    /* Thread name, NUL-terminated; empty string if it has none. */
    int (*thread_name)(void *ctx, uint32_t tid, char *buf, size_t len);
    /* Freeze one thread so its registers and stack are consistent. Returns
     * only after the thread has stopped running, or NFL_B_ERR after the
     * backend's bounded wait. NULL when the backend cannot hold. */
    int (*hold)(void *ctx, uint32_t tid);
    int (*release)(void *ctx, uint32_t tid);
    int (*get_regs)(void *ctx, uint32_t tid, nfl_regs *out);
    /* Read target memory. Returns bytes read (> 0) or a negative NFL_B_*. */
    long (*read_mem)(void *ctx, uint64_t addr, void *buf, size_t len);
    /* Executable mappings, at most max. Returns the count or a negative NFL_B_*. */
    int (*maps)(void *ctx, nfl_map *out, int max);
    /* Executable basename of another process, for wait labels. */
    int (*server_name)(void *ctx, int32_t pid, char *buf, size_t len);
    /* Monotonic clock, ns. */
    uint64_t (*now_ns)(void *ctx);
    /* Sleep until an absolute now_ns() value. The sim advances virtual time. */
    int (*sleep_until)(void *ctx, uint64_t deadline_ns);
    /* CPU time used by the sampler itself, ns. */
    uint64_t (*self_cpu_ns)(void *ctx);
    /* Index of the CPU the sampler is running on right now, or -1 if
     * unknown. NULL when the backend cannot tell. */
    int (*self_cpu)(void *ctx);
} nfl_backend_ops;

typedef struct nfl_backend {
    const nfl_backend_ops *ops;
    void *ctx;
} nfl_backend;

#endif /* NFL_BACKEND_H */
