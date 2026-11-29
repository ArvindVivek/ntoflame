/* M1.3: the jittered absolute-deadline tick schedule. */
#include "nfl_tick.h"
#include "t.h"

#define P499 2004008ull /* 1 s / 499, truncated to whole ns */

static void jitter_statistics(void) {
    nfl_tick t;
    uint64_t prev = 1000, sum = 0, lo = UINT64_MAX, hi = 0;
    unsigned i, bad = 0;
    const uint64_t n = 10000;
    nfl_tick_init(&t, prev, 499, 10, 12345);
    for (i = 0; i < n; i++) {
        uint64_t d = nfl_tick_next(&t), p = d - prev;
        sum += p;
        if (p < lo) lo = p;
        if (p > hi) hi = p;
        /* every period within +/- 10% of the base period */
        if (p * 10u < P499 * 9u || p * 10u > P499 * 11u) bad++;
        prev = d;
    }
    CHECK_EQ(bad, 0);
    /* mean within 1% of 2.004 ms */
    CHECK(sum >= n * P499 * 99u / 100u && sum <= n * P499 * 101u / 100u);
    /* the jitter really spreads periods over most of the +/- 10% band */
    CHECK(lo < P499 * 92u / 100u);
    CHECK(hi > P499 * 108u / 100u);
}

static void first_deadline_and_no_jitter(void) {
    nfl_tick t;
    unsigned i;
    nfl_tick_init(&t, 5000, 499, 0, 1);
    CHECK_EQ(t.period_ns, P499);
    for (i = 1; i <= 100; i++) CHECK_EQ(nfl_tick_next(&t), 5000 + i * P499);
    nfl_tick_init(&t, 0, 0, 0, 1); /* hz 0 is treated as 1 Hz */
    CHECK_EQ(nfl_tick_next(&t), 1000000000ull);
    nfl_tick_init(&t, 0, 1000, 10, 1); /* first deadline one jittered period after start */
    {
        uint64_t d = nfl_tick_next(&t);
        CHECK(d >= 900000 && d <= 1100000);
    }
}

static void jitter_is_clamped(void) {
    nfl_tick t;
    unsigned i, bad = 0;
    uint64_t prev = 0;
    nfl_tick_init(&t, 0, 1000, 500, 7);
    CHECK_EQ(t.jitter_pct, 50);
    for (i = 0; i < 1000; i++) {
        uint64_t d = nfl_tick_next(&t);
        if (d - prev < 500000 || d - prev > 1500000) bad++;
        prev = d;
    }
    CHECK_EQ(bad, 0);
}

static void seed_determinism(void) {
    nfl_tick a, b, c;
    unsigned i, same = 1, differ = 0;
    nfl_tick_init(&a, 0, 499, 10, 42);
    nfl_tick_init(&b, 0, 499, 10, 42);
    nfl_tick_init(&c, 0, 499, 10, 43);
    for (i = 0; i < 1000; i++) {
        uint64_t x = nfl_tick_next(&a), y = nfl_tick_next(&b), z = nfl_tick_next(&c);
        if (x != y) same = 0;
        if (x != z) differ++;
    }
    CHECK(same);
    CHECK(differ > 900);
}

static void catch_up_counts_skipped(void) {
    nfl_tick t;
    nfl_tick_init(&t, 0, 499, 0, 1);
    CHECK_EQ(nfl_tick_catch_up(&t, 0), 0);
    CHECK_EQ(nfl_tick_catch_up(&t, P499), 0); /* now == next: not missed yet */
    CHECK_EQ(nfl_tick_catch_up(&t, 10 * P499 + 1), 10);
    CHECK_EQ(nfl_tick_next(&t), 11 * P499);
    CHECK_EQ(nfl_tick_catch_up(&t, 11 * P499), 0); /* already past it */
    CHECK_EQ(nfl_tick_catch_up(&t, 12 * P499 + 1), 1);
    CHECK_EQ(nfl_tick_next(&t), 13 * P499);
}

const t_case t_tick[] = {
    {"tick: 10000 ticks at 499 Hz keep the mean and the band", jitter_statistics},
    {"tick: first deadline and zero jitter", first_deadline_and_no_jitter},
    {"tick: jitter clamped to 50%", jitter_is_clamped},
    {"tick: same seed same schedule, other seed differs", seed_determinism},
    {"tick: catch_up counts skipped deadlines", catch_up_counts_skipped},
    {NULL, NULL},
};
