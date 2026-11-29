/* Jittered absolute-deadline tick schedule (frozen contract, 2026-11-28).
 *
 * Deadlines are absolute (start + sum of periods), so sleep overshoot never
 * accumulates. Each period is the base period 1e9 / hz scaled by a uniform
 * factor in [1 - jitter_pct/100, 1 + jitter_pct/100], drawn from a seeded
 * PRNG (splitmix64), so the same seed always gives the same sequence.
 */
#ifndef NFL_TICK_H
#define NFL_TICK_H

#include <stdint.h>

typedef struct nfl_tick {
    uint64_t next_ns;   /* the deadline nfl_tick_next returns next */
    uint64_t period_ns; /* base period, 1e9 / hz rounded down */
    uint32_t jitter_pct;
    uint64_t rng;       /* splitmix64 state */
} nfl_tick;

/* hz >= 1; jitter_pct <= 50. The first deadline is start_ns + one period. */
void nfl_tick_init(nfl_tick *t, uint64_t start_ns, uint32_t hz, uint32_t jitter_pct,
                   uint32_t seed);

/* Return the current deadline and advance to the next one. */
uint64_t nfl_tick_next(nfl_tick *t);

/* When now_ns has already passed one or more upcoming deadlines, advance
 * past them and return how many were skipped (the dropped ticks). Returns 0
 * when the next deadline is still in the future. */
uint32_t nfl_tick_catch_up(nfl_tick *t, uint64_t now_ns);

#endif /* NFL_TICK_H */
