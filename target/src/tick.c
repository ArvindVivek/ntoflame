/* Jittered absolute-deadline tick schedule. See nfl_tick.h. */
#include "nfl_tick.h"

#define NS_PER_S 1000000000ull
#define JITTER_MAX 50u /* the header's documented limit; beyond it periods could reach 0 */

/* splitmix64 (Steele, Lea, Flood 2014): tiny, any seed is fine, and the
 * same seed always yields the same stream. */
static uint64_t splitmix64(uint64_t *s) {
    uint64_t z = (*s += 0x9e3779b97f4a7c15ull);
    z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ull;
    z = (z ^ (z >> 27)) * 0x94d049bb133111ebull;
    return z ^ (z >> 31);
}

/* One period: the base period plus a uniform offset in [-span, +span]. The
 * modulo bias is below 1e-12 for any span we use, far under the 1% budget. */
static uint64_t draw_period(nfl_tick *t) {
    uint64_t span = t->period_ns * t->jitter_pct / 100u;
    if (span == 0) return t->period_ns;
    return t->period_ns - span + splitmix64(&t->rng) % (2u * span + 1u);
}

void nfl_tick_init(nfl_tick *t, uint64_t start_ns, uint32_t hz, uint32_t jitter_pct,
                   uint32_t seed) {
    t->period_ns = NS_PER_S / (hz == 0 ? 1u : hz);
    t->jitter_pct = jitter_pct > JITTER_MAX ? JITTER_MAX : jitter_pct;
    t->rng = seed;
    t->next_ns = start_ns + draw_period(t);
}

uint64_t nfl_tick_next(nfl_tick *t) {
    uint64_t d = t->next_ns;
    t->next_ns = d + draw_period(t);
    return d;
}

uint32_t nfl_tick_catch_up(nfl_tick *t, uint64_t now_ns) {
    uint32_t n = 0;
    while (t->next_ns < now_ns) {
        (void)nfl_tick_next(t);
        if (n < UINT32_MAX) n++;
    }
    return n;
}
