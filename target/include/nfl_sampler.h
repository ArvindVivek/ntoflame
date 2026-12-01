/* The sampling loop (frozen contract, 2026-11-28). See docs/design.md 1.1.
 *
 * Portable: talks to the target only through nfl_backend and emits NFL1
 * bytes only through the sink. One call runs a whole recording.
 */
#ifndef NFL_SAMPLER_H
#define NFL_SAMPLER_H

#include <stddef.h>
#include <stdint.h>

#include "nfl_backend.h"

#define NFL_HOLD_NEVER 0
#define NFL_HOLD_AUTO 1   /* hold each thread whose stack is read; fall back to no holds if not allowed */
#define NFL_HOLD_ALWAYS 2

#define NFL_MAX_TIDS 64   /* --tid filter entries */
#define NFL_MAX_MAPS 512  /* executable mappings tracked */
#define NFL_MAX_THREADS 1024 /* threads tracked for names and stack reuse */

/* Smallest stack read after halving on a fault (design.md 7). */
#define NFL_STACK_MIN 4096u
/* Largest stack window read per sample (design.md 5). */
#define NFL_STACK_MAX (64u * 1024u)

/* Why the run ended. */
#define NFL_EXIT_DURATION 0
#define NFL_EXIT_STOPPED 1  /* *cfg->stop became non-zero (signal) */
#define NFL_EXIT_GONE 2     /* target exited */
#define NFL_EXIT_ERROR 3    /* sink failed or no thread could be read */

/* Receives encoded bytes. Returns 0, or non-zero to abort the run. */
typedef int (*nfl_sink_fn)(void *sink_ctx, const void *data, size_t len);

typedef struct nfl_sampler_cfg {
    uint32_t pid;
    uint32_t hz;            /* 499 by default */
    uint32_t jitter_pct;    /* 10 by default */
    uint32_t seed;          /* jitter seed, recorded in the header */
    uint32_t mode;          /* NFL_MODE_WALL or NFL_MODE_CPU */
    int include_ready;      /* cpu mode: also sample READY threads */
    int count_preempted;    /* a READY thread that used CPU time since the previous
                             * tick, on the CPU the sampler is on now, was running until the
                             * sampler preempted it, and is recorded as RUNNING: at most one
                             * thread per tick (see pick_preempted in sampler.c). Needed when
                             * the sampler runs above the target's priority; on one CPU no
                             * target thread is ever RUNNING while the sampler looks. */
    int hold;               /* NFL_HOLD_* */
    uint8_t skip_hold_below; /* not 0: threads below this priority are read without a pause.
                             * For a one-CPU target, set to the sampler's own priority: a
                             * thread below it cannot run while the sampler does. */
    int readonly;           /* backend cannot hold: forces NFL_HOLD_NEVER, sets NFL_HF_READONLY */
    int bridge;             /* take [sp] as frame 1 for frameless leaves */
    uint64_t duration_ns;   /* 0 = until stopped or the target exits */
    uint64_t start_realtime_ns; /* header start_ns (wall clock, report only) */
    uint32_t ncpu;
    uint32_t header_extra;  /* extra NFL_HF_* bits to set (e.g. NFL_HF_SIM) */
    const uint32_t *tids;   /* --tid filter; NULL or ntids 0 = all threads */
    int ntids;
    volatile int *stop;     /* set non-zero by a signal handler; may be NULL */
    nfl_sink_fn sink;
    void *sink_ctx;
} nfl_sampler_cfg;

typedef struct nfl_sampler_stats {
    uint64_t ticks;
    uint64_t samples;
    uint64_t dropped;       /* deadlines skipped because the loop fell behind */
    uint64_t elapsed_ns;
    uint64_t sampler_cpu_ns;
    uint64_t held;          /* samples taken with the thread held */
    uint64_t hold_failed;   /* hold attempts that failed; sampled unheld */
    uint64_t reused;        /* samples with NFL_SF_REUSED */
    uint64_t truncated;     /* samples with NFL_SF_TRUNCATED */
    uint64_t ipinval;       /* samples with NFL_SF_IPINVAL */
    int exit_reason;        /* NFL_EXIT_* */
} nfl_sampler_stats;

/* Fill cfg with the documented defaults (design.md 1.1: 499 Hz, 10% jitter,
 * wall mode, hold auto, bridge on, 10 s). pid, sink and sink_ctx stay 0. */
void nfl_sampler_defaults(nfl_sampler_cfg *cfg);

/* Run one recording: header, MODULE records for every executable mapping,
 * then per tick THREAD/SERVER records on first sight and one SAMPLE per
 * sampled thread, then END. Returns 0 when an END record was written. */
int nfl_sampler_run(const nfl_backend *be, const nfl_sampler_cfg *cfg, nfl_sampler_stats *out);

#endif /* NFL_SAMPLER_H */
