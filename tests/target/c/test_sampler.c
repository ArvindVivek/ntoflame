/* M1.5: the sampling loop, end to end against the sim, decoded with the
 * test-only reader. */
#include <stdlib.h>
#include <string.h>

#include "nfl_format.h"
#include "nfl_sampler.h"
#include "nfl_sim.h"
#include "nfl_tick.h"
#include "t.h"

#define P499 2004008ull /* the default tick period in ns */

/* Sim start time is 0, so deadline n is the n-th nfl_tick_next. */
static uint64_t deadline(const nfl_sampler_cfg *c, unsigned n) {
    nfl_tick t;
    uint64_t d = 0;
    unsigned i;
    nfl_tick_init(&t, 0, c->hz, c->jitter_pct, c->seed);
    for (i = 0; i < n; i++) d = nfl_tick_next(&t);
    return d;
}

/* Deadlines at or before d_ns. */
static uint64_t deadlines_upto(const nfl_sampler_cfg *c, uint64_t d_ns) {
    nfl_tick t;
    uint64_t n = 0;
    nfl_tick_init(&t, 0, c->hz, c->jitter_pct, c->seed);
    while (nfl_tick_next(&t) <= d_ns) n++;
    return n;
}

static void base_cfg(nfl_sampler_cfg *c, unsigned ticks) {
    nfl_sampler_defaults(c);
    c->pid = NFL_SIM_PID;
    c->duration_ns = deadline(c, ticks); /* exactly `ticks` deadlines fit */
}

/* Run, then decode what reached the sink. */
static int record(const nfl_backend *be, nfl_sampler_cfg *c, t_sink *sk, nfl_sampler_stats *st,
                  rd_stream *rd) {
    int rc;
    c->sink = t_sink_fn;
    c->sink_ctx = sk;
    rc = nfl_sampler_run(be, c, st);
    CHECK_EQ(rd_parse(sk->data, sk->len, rd), 0);
    return rc;
}

static int frames_are(const rd_sample *x, const uint64_t *want, unsigned n) {
    unsigned i;
    if (x->nframes != n) return 0;
    for (i = 0; i < n; i++)
        if (x->frames[i] != want[i]) return 0;
    return 1;
}

/* ip + ret of phase p, minus a frameless leaf's ret[0] without the bridge. */
static unsigned truth(const nfl_sim_phase *p, int bridge, uint64_t *f) {
    unsigned n = 1, r;
    f[0] = p->ip;
    for (r = (p->frameless_leaf && !bridge) ? 1u : 0u; r < p->nret; r++) f[n++] = p->ret[r];
    return n;
}

static const nfl_sim_phase *phase_of(const nfl_sim_script *s, const rd_sample *x) {
    int i, k;
    for (i = 0; i < s->nthreads; i++)
        if (s->threads[i].tid == x->tid) break;
    if (i == s->nthreads) return NULL;
    k = nfl_sim_phase_at(s, i, x->t_ns);
    return k < 0 ? NULL : &s->threads[i].phases[k];
}

/* Every sample's state and frames match the script at its own time. */
static unsigned check_truth(const nfl_sim_script *s, const rd_stream *rd, int bridge) {
    unsigned bad = 0;
    size_t i;
    for (i = 0; i < rd->nsamples; i++) {
        const rd_sample *x = &rd->samples[i];
        const nfl_sim_phase *p = phase_of(s, x);
        uint64_t f[NFL_MAX_FRAMES];
        unsigned n;
        if (p == NULL) {
            bad++;
            continue;
        }
        n = truth(p, bridge, f);
        if (x->state != p->state || !frames_are(x, f, n)) bad++;
        if (x->flags & NFL_SF_TRUNCATED) bad++;
        if (((x->flags & NFL_SF_BRIDGED) != 0) != (p->frameless_leaf && bridge)) bad++;
    }
    return bad;
}

static void end_matches(const rd_stream *rd, const nfl_sampler_stats *st) {
    CHECK(rd->has_end && rd->end_is_last);
    CHECK_EQ(rd->end.ticks, st->ticks);
    CHECK_EQ(rd->end.samples, st->samples);
    CHECK_EQ(rd->end.dropped, st->dropped);
    CHECK_EQ(rd->end.elapsed_ns, st->elapsed_ns);
    CHECK_EQ(rd->end.sampler_cpu_ns, st->sampler_cpu_ns);
}

static size_t count_flag(const rd_stream *rd, uint8_t flag) {
    size_t i, n = 0;
    for (i = 0; i < rd->nsamples; i++) n += (rd->samples[i].flags & flag) != 0;
    return n;
}

static size_t count_state(const rd_stream *rd, uint8_t state) {
    size_t i, n = 0;
    for (i = 0; i < rd->nsamples; i++) n += rd->samples[i].state == state;
    return n;
}

/* ---- the M1.5 acceptance run */

static void mixed_acceptance(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    nfl_sim *sim = nfl_sim_new(s);
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    size_t i, running = 0, reused = 0, timing_bad = 0, reuse_bad = 0, order_bad = 0;
    size_t want_state[16], got_state[16];
    nfl_tick tk;
    const uint64_t cost = s->cost_per_sample_ns;

    memset(&sk, 0, sizeof sk);
    memset(want_state, 0, sizeof want_state);
    memset(got_state, 0, sizeof got_state);
    base_cfg(&c, 1000);
    c.ncpu = 4;
    c.start_realtime_ns = 1764000000000000000ull;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);

    CHECK(memcmp(rd.magic, "NFL1", 4) == 0);
    CHECK_EQ(rd.mode, NFL_MODE_WALL);
    CHECK_EQ(rd.pid, NFL_SIM_PID);
    CHECK_EQ(rd.hz, 499);
    CHECK_EQ(rd.jitter_pct, 10);
    CHECK_EQ(rd.ncpu, 4);
    CHECK_EQ(rd.seed, c.seed);
    CHECK_EQ(rd.start_ns, c.start_realtime_ns);
    CHECK_EQ(rd.flags, NFL_HF_HOLD_AUTO);

    CHECK_EQ(st.exit_reason, NFL_EXIT_DURATION);
    CHECK_EQ(st.ticks, 1000);
    CHECK_EQ(st.dropped, 0);
    CHECK_EQ(st.samples, 2000); /* wall mode: both threads every tick */
    CHECK_EQ(rd.nsamples, st.samples);
    end_matches(&rd, &st);

    /* Modules first, with their build-ids. */
    CHECK_EQ(rd.nmods, 2);
    CHECK(rd.last_module_rec < rd.first_sample_rec);
    if (rd.nmods == 2) {
        CHECK_EQ(rd.mods[0].vaddr, NFL_SIM_EXE_VADDR);
        CHECK_EQ(rd.mods[0].build_id[0], 0x11);
        CHECK(strcmp(rd.mods[0].path, NFL_SIM_EXE_PATH) == 0);
        CHECK_EQ(rd.mods[1].vaddr, NFL_SIM_LIBC_VADDR);
        CHECK_EQ(rd.mods[1].file_offset, NFL_SIM_LIBC_OFFSET);
        CHECK_EQ(rd.mods[1].build_id[19], 0x22);
    }
    /* One THREAD per tid, one SERVER for the filesystem, all before use. */
    CHECK_EQ(rd.nthreads, 2);
    if (rd.nthreads == 2) {
        CHECK(rd.threads[0].id == 1 && strcmp(rd.threads[0].name, "main") == 0);
        CHECK(rd.threads[1].id == 2 && strcmp(rd.threads[1].name, "worker") == 0);
        CHECK(rd.threads[0].idx < rd.first_sample_rec);
    }
    CHECK_EQ(rd.nservers, 1);
    if (rd.nservers == 1) {
        CHECK_EQ(rd.servers[0].id, NFL_SIM_FS_PID);
        CHECK(strcmp(rd.servers[0].name, NFL_SIM_FS_NAME) == 0);
    }

    /* Exact ground truth: states and stacks at each sample's own time. */
    CHECK_EQ(check_truth(s, &rd, 1), 0);
    nfl_tick_init(&tk, 0, c.hz, c.jitter_pct, c.seed);
    for (i = 0; i + 1 < rd.nsamples; i += 2) {
        const rd_sample *a = &rd.samples[i], *b = &rd.samples[i + 1];
        uint64_t d = nfl_tick_next(&tk);
        /* Both threads at every tick; a RUNNING one is read first, so the
         * order within a tick varies. */
        if (!((a->tid == 1 && b->tid == 2) || (a->tid == 2 && b->tid == 1))) order_bad++;
        if (a->tid != 1 && a->state != NFL_ST_RUNNING) order_bad++;
        /* the first is read at the deadline; the second after the first's read cost, if any */
        if (a->t_ns != d) timing_bad++;
        if (b->t_ns != d + ((a->flags & NFL_SF_REUSED) ? 0 : cost)) timing_bad++;
    }
    CHECK_EQ(order_bad, 0);
    CHECK_EQ(timing_bad, 0);
    for (i = 0; i < rd.nsamples; i++) {
        const rd_sample *x = &rd.samples[i];
        const nfl_sim_phase *p = phase_of(s, x);
        if (p != NULL && p->state < 16) want_state[p->state]++;
        if (x->state < 16) got_state[x->state]++;
        if (x->state == NFL_ST_RUNNING) {
            running++;
            if (!(x->flags & NFL_SF_HELD)) reuse_bad++; /* hold auto holds RUNNING */
        } else if (!(x->flags & NFL_SF_HELD) && !(x->flags & NFL_SF_REUSED)) {
            reuse_bad++; /* and every other thread whose stack is read fresh */
        }
        if (x->flags & NFL_SF_REUSED) {
            reused++;
            if (x->state == NFL_ST_RUNNING) reuse_bad++;
            /* reuse needs an unchanged earlier sample of the same thread */
            /* (the one before, two or three back: the order within a tick varies) */
            {
                size_t k = i, back;
                for (back = 1; back <= 3 && back <= i; back++) {
                    if (rd.samples[i - back].tid == x->tid) {
                        k = i - back;
                        break;
                    }
                }
                if (k == i || rd.samples[k].state != x->state) reuse_bad++;
            }
        }
        if (x->blocked_pid != (x->state == NFL_ST_REPLY ? NFL_SIM_FS_PID : -1)) reuse_bad++;
        if (x->last_cpu != x->tid - 1u || x->priority != 10) reuse_bad++;
    }
    CHECK_EQ(reuse_bad, 0);
    for (i = 0; i < 16; i++) CHECK_EQ(got_state[i], want_state[i]);
    CHECK(got_state[NFL_ST_RUNNING] > 0 && got_state[NFL_ST_REPLY] > 0 &&
          got_state[NFL_ST_MUTEX] > 0);
    CHECK(reused > 100); /* 2.7 ms mutex and 1.9 ms reply waits span ticks */
    CHECK_EQ(st.reused, reused);
    CHECK_EQ(count_flag(&rd, NFL_SF_REUSED), reused);
    /* Reused samples were not read: one stack read per fresh sample. */
    CHECK_EQ(nfl_sim_stack_reads(sim), st.samples - st.reused);
    CHECK_EQ(st.sampler_cpu_ns, cost * (st.samples - st.reused));
    CHECK(running > 0);
    CHECK_EQ(st.held, st.samples - st.reused); /* one hold per fresh read */
    CHECK_EQ(nfl_sim_holds(sim), st.samples - st.reused);
    CHECK_EQ(st.hold_failed, 0);
    CHECK_EQ(st.truncated, 0);
    CHECK_EQ(st.ipinval, 0);
    CHECK_EQ(st.elapsed_ns, be.ops->now_ns(be.ctx));
    CHECK_EQ(count_flag(&rd, NFL_SF_BRIDGED), count_state(&rd, NFL_ST_REPLY));

    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

/* ---- modes and filters */

static const nfl_sim_phase ph_run[] = {
    {1000000, NFL_ST_RUNNING, NFL_SIM_FN_SPIN_A + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
};
static const nfl_sim_phase ph_ready[] = {
    {1000000, NFL_ST_READY, NFL_SIM_FN_SPIN_B + 4u, 2, {NFL_SIM_FN_WORKER_MAIN + 8u, NFL_SIM_LIBC_THREAD_START + 8u}, -1, 0, 0},
};
static const nfl_sim_phase ph_mutex[] = {
    {1000000, NFL_ST_MUTEX, NFL_SIM_LIBC_MUTEX_LOCK + 4u, 2, {NFL_SIM_FN_LIBC_WORK + 8u, NFL_SIM_LIBC_THREAD_START + 8u}, -1, 0, 0},
};
static const nfl_sim_phase ph_ipinval[] = {
    {1000000, NFL_ST_RUNNING, 0, 1, {NFL_SIM_FN_MAIN + 8u}, -1, NFL_TS_IPINVAL, 0},
};
static const nfl_sim_thread th_three[] = {
    {1, "run", 10, ph_run, 1},
    {2, "ready", 10, ph_ready, 1},
    {3, "mutex", 10, ph_mutex, 1},
    {4, "ipinval", 10, ph_ipinval, 1},
};

static nfl_sim_script three_script(void) {
    nfl_sim_script sc = *nfl_sim_scenario("spin");
    sc.threads = th_three;
    sc.nthreads = 3;
    return sc;
}

static void cpu_mode(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    nfl_sim *sim = nfl_sim_new(s);
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 500);
    c.mode = NFL_MODE_CPU;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.mode, NFL_MODE_CPU);
    CHECK_EQ(st.ticks, 500);
    CHECK(rd.nsamples > 0 && rd.nsamples < 1000);
    CHECK_EQ(count_state(&rd, NFL_ST_RUNNING), rd.nsamples);
    CHECK_EQ(check_truth(s, &rd, 1), 0);
    CHECK_EQ(st.reused, 0);
    end_matches(&rd, &st);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void cpu_mode_ready(void) {
    nfl_sim_script sc = three_script();
    nfl_sim *sim = nfl_sim_new(&sc);
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    size_t i, bad = 0;
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 50);
    c.mode = NFL_MODE_CPU;
    c.include_ready = 1;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.flags, NFL_HF_HOLD_AUTO | NFL_HF_READY);
    CHECK_EQ(rd.nsamples, 100); /* RUNNING and READY each tick, not MUTEX */
    for (i = 0; i < rd.nsamples; i++)
        if (rd.samples[i].tid != 1u + (i % 2)) bad++;
    CHECK_EQ(bad, 0);
    CHECK_EQ(check_truth(&sc, &rd, 1), 0);
    CHECK_EQ(st.held, 51); /* hold auto: 50 RUNNING reads, and the READY thread once (then reused) */
    CHECK_EQ(rd.nthreads, 2);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

/* A READY thread that used CPU time since the previous tick was running until
 * the sampler preempted it, and is recorded as RUNNING. One that did not run
 * is left out. Thread 1 runs 1.5 ms and is READY 1.5 ms, in turn; thread 2 is
 * READY forever and never runs. */
static const nfl_sim_phase ph_on_off[] = {
    {1500000, NFL_ST_RUNNING, NFL_SIM_FN_SPIN_A + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
    {1500000, NFL_ST_READY, NFL_SIM_FN_SPIN_A + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
};
static const nfl_sim_thread th_on_off[] = {
    {1, "on-off", 10, ph_on_off, 2},
    {2, "ready", 10, ph_ready, 1},
};

static size_t preempted_run(int count_preempted, size_t *not_tid1_running) {
    nfl_sim_script sc = *nfl_sim_scenario("spin");
    nfl_sim *sim;
    nfl_backend be;
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    size_t i, n;
    sc.threads = th_on_off;
    sc.nthreads = 2;
    sim = nfl_sim_new(&sc);
    be = nfl_sim_backend(sim);
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 200);
    c.mode = NFL_MODE_CPU;
    c.count_preempted = count_preempted;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    *not_tid1_running = 0;
    for (i = 0; i < rd.nsamples; i++)
        *not_tid1_running += rd.samples[i].tid != 1 || rd.samples[i].state != NFL_ST_RUNNING;
    n = rd.nsamples;
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
    return n;
}

static void cpu_mode_preempted(void) {
    size_t bad_off, bad_on;
    size_t off = preempted_run(0, &bad_off);
    size_t on = preempted_run(1, &bad_on);
    CHECK_EQ(bad_off, 0);
    CHECK_EQ(bad_on, 0);       /* thread 2 never appears, and no sample says READY */
    CHECK(off > 50 && off < 150); /* about half the ticks find thread 1 RUNNING */
    CHECK(on >= 199);          /* every tick but the first, which has nothing to compare with */
}

/* Two threads share one CPU with the sampler: each runs 3 ms while the other
 * waits, and the sampler, being on that CPU, sees both as READY at every
 * tick. In the ticks that contain a switch both have used CPU time. Exactly
 * one thread per tick may be recorded as RUNNING, and it must be the one that
 * was running then. */
static const nfl_sim_phase ph_turn_a[] = {
    {3000000, NFL_ST_RUNNING, NFL_SIM_FN_SPIN_A + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
    {3000000, NFL_ST_READY, NFL_SIM_FN_SPIN_A + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
};
static const nfl_sim_phase ph_turn_b[] = {
    {3000000, NFL_ST_READY, NFL_SIM_FN_SPIN_B + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
    {3000000, NFL_ST_RUNNING, NFL_SIM_FN_SPIN_B + 4u, 2, {NFL_SIM_FN_MAIN + 8u, NFL_SIM_FN__START + 8u}, -1, 0, 0},
};
static const nfl_sim_thread th_turns[] = {
    {1, "turn-a", 10, ph_turn_a, 2},
    {2, "turn-b", 10, ph_turn_b, 2},
};

static void one_cpu_two_threads(void) {
    nfl_sim_script sc = *nfl_sim_scenario("spin");
    nfl_sim *sim;
    t_wrap w;
    nfl_backend be;
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    size_t i, running = 0, wrong = 0, ready = 0;
    sc.threads = th_turns;
    sc.nthreads = 2;
    sim = nfl_sim_new(&sc);
    be = t_wrap_init(&w, nfl_sim_backend(sim));
    w.running_as_ready = 1;
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 600);
    c.mode = NFL_MODE_WALL;
    c.count_preempted = 1;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.nsamples, 1200); /* wall mode: both threads at every tick */
    for (i = 0; i < rd.nsamples; i++) {
        /* Who was really running at this time: thread 1 in the first 3 ms of
         * every 6 ms, thread 2 in the rest. */
        uint32_t truth = (rd.samples[i].t_ns % 6000000u) < 3000000u ? 1u : 2u;
        if (rd.samples[i].state == NFL_ST_RUNNING) {
            running++;
            wrong += rd.samples[i].tid != truth;
        } else {
            ready += rd.samples[i].state == NFL_ST_READY;
        }
    }
    CHECK(running >= 599 && running <= 600); /* one per tick; the first tick has nothing to compare */
    CHECK_EQ(running + ready, 1200);
    CHECK(wrong <= 6); /* a tick that lands within the jitter of a switch may name the old thread */
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void tid_filter(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    nfl_sim *sim = nfl_sim_new(s);
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    const uint32_t tids[] = {2, 77};
    size_t i, bad = 0;
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 200);
    c.tids = tids;
    c.ntids = 2;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.nsamples, 200);
    for (i = 0; i < rd.nsamples; i++) bad += rd.samples[i].tid != 2;
    CHECK_EQ(bad, 0);
    CHECK_EQ(rd.nthreads, 1);
    CHECK_EQ(rd.nservers, 0); /* only main waits on the filesystem */
    CHECK_EQ(check_truth(s, &rd, 1), 0);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

/* ---- hold policies */

static void hold_policies(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    int pass;
    for (pass = 0; pass < 4; pass++) {
        nfl_sim *sim = nfl_sim_new(s);
        nfl_backend inner = nfl_sim_backend(sim), be = inner;
        t_wrap w;
        nfl_sampler_cfg c;
        nfl_sampler_stats st;
        t_sink sk;
        rd_stream rd;
        memset(&sk, 0, sizeof sk);
        base_cfg(&c, 300);
        if (pass == 0) c.hold = NFL_HOLD_ALWAYS;
        if (pass == 1) c.hold = NFL_HOLD_NEVER;
        if (pass == 2) c.readonly = 1; /* hold stays AUTO in cfg; readonly wins */
        if (pass == 3) {
            be = t_wrap_init(&w, inner);
            w.ops.hold = NULL; /* a backend that cannot hold */
            c.hold = NFL_HOLD_ALWAYS;
        }
        CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
        CHECK_EQ(check_truth(s, &rd, 1), 0);
        CHECK_EQ(st.hold_failed, 0);
        if (pass == 0) {
            CHECK_EQ(rd.flags, NFL_HF_HOLD_ALWAYS);
            CHECK_EQ(st.held, st.samples - st.reused);
            CHECK_EQ(nfl_sim_holds(sim), st.held);
            CHECK_EQ(count_flag(&rd, NFL_SF_HELD), st.held);
            CHECK(st.reused > 0);
        } else {
            CHECK_EQ(rd.flags, pass == 1 ? 0u : NFL_HF_READONLY);
            CHECK_EQ(st.held, 0);
            CHECK_EQ(nfl_sim_holds(sim), 0);
            CHECK_EQ(count_flag(&rd, NFL_SF_HELD), 0);
        }
        rd_free(&rd);
        t_sink_free(&sk);
        nfl_sim_free(sim);
    }
}

static void hold_failure(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    nfl_sim *sim = nfl_sim_new(s);
    t_wrap w;
    nfl_backend be = t_wrap_init(&w, nfl_sim_backend(sim));
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    memset(&sk, 0, sizeof sk);
    w.hold_fails = 1;
    base_cfg(&c, 300);
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(st.exit_reason, NFL_EXIT_DURATION);
    CHECK_EQ(st.held, 0);
    CHECK_EQ(st.hold_failed, st.samples - st.reused); /* one try per fresh read */
    CHECK(st.hold_failed > 0);
    CHECK_EQ(count_flag(&rd, NFL_SF_HELD), 0);
    CHECK_EQ(rd.nsamples, 600); /* sampled unheld, not skipped */
    CHECK_EQ(check_truth(s, &rd, 1), 0);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

/* ---- falling behind, failures and stops */

static void drops_when_slow(void) {
    nfl_sim_script sc = *nfl_sim_scenario("spin");
    nfl_sim *sim;
    nfl_backend be;
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    sc.cost_per_sample_ns = 3000000; /* 3 ms per read, more than one 2 ms tick */
    sim = nfl_sim_new(&sc);
    be = nfl_sim_backend(sim);
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 500);
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(st.exit_reason, NFL_EXIT_DURATION);
    CHECK(st.dropped > 0);
    CHECK(st.ticks < 500);
    /* Every deadline in the window is either processed or counted dropped. */
    CHECK_EQ(st.ticks + st.dropped, deadlines_upto(&c, c.duration_ns));
    CHECK_EQ(st.ticks + st.dropped, 500);
    CHECK_EQ(rd.nsamples, st.samples);
    CHECK_EQ(st.samples, 2 * st.ticks);
    CHECK_EQ(check_truth(&sc, &rd, 1), 0);
    end_matches(&rd, &st);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void sink_fails(void) {
    int pass;
    for (pass = 0; pass < 2; pass++) {
        nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("mixed"));
        nfl_backend be = nfl_sim_backend(sim);
        nfl_sampler_cfg c;
        nfl_sampler_stats st;
        t_sink sk;
        rd_stream rd;
        int rc;
        memset(&sk, 0, sizeof sk);
        sk.fail_from = 6; /* header + modules, then 4 ticks, then the 5th tick fails */
        sk.fail_once = pass == 1;
        base_cfg(&c, 100);
        c.sink = t_sink_fn;
        c.sink_ctx = &sk;
        rc = nfl_sampler_run(&be, &c, &st);
        CHECK_EQ(st.exit_reason, NFL_EXIT_ERROR);
        CHECK_EQ(st.ticks, 5);
        CHECK_EQ(rd_parse(sk.data, sk.len, &rd), 0);
        if (pass == 0) {
            CHECK(rc != 0); /* END could not be written either */
            CHECK(!rd.has_end);
            CHECK_EQ(sk.calls, 7);
        } else {
            CHECK_EQ(rc, 0); /* END still made it */
            CHECK(rd.has_end && rd.end_is_last);
            CHECK_EQ(rd.end.ticks, 5);
            CHECK_EQ(rd.nsamples, 8); /* the failed tick's 2 samples are lost */
        }
        rd_free(&rd);
        t_sink_free(&sk);
        nfl_sim_free(sim);
    }
}

static void target_gone(void) {
    nfl_sim_script sc = *nfl_sim_scenario("reply");
    nfl_sim *sim;
    nfl_backend be;
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    sc.exit_after_ns = 50000000; /* exits 50 ms into a 1 s recording */
    sim = nfl_sim_new(&sc);
    be = nfl_sim_backend(sim);
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 500);
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(st.exit_reason, NFL_EXIT_GONE);
    CHECK_EQ(st.ticks, deadlines_upto(&c, 50000000) + 1u); /* the tick that saw it gone */
    CHECK_EQ(rd.nsamples, st.samples);
    CHECK_EQ(st.samples, 2 * (st.ticks - 1u));
    CHECK_EQ(check_truth(&sc, &rd, 1), 0);
    end_matches(&rd, &st);
    /* The client is REPLY-blocked on a thread of its own process. */
    CHECK_EQ(rd.nservers, 1);
    if (rd.nservers == 1) {
        CHECK_EQ(rd.servers[0].id, NFL_SIM_PID);
        CHECK(strcmp(rd.servers[0].name, "nftarget") == 0);
    }
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void stop_flag(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("spin"));
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    volatile int stop = 0;
    memset(&sk, 0, sizeof sk);
    sk.stop = &stop;
    sk.stop_at = 5; /* set during the 4th tick's flush */
    base_cfg(&c, 100);
    c.stop = &stop;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(st.exit_reason, NFL_EXIT_STOPPED);
    CHECK_EQ(st.ticks, 4);
    CHECK_EQ(rd.nsamples, 8);
    end_matches(&rd, &st);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void bad_arguments(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("spin"));
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 10);
    CHECK(nfl_sampler_run(&be, &c, &st) != 0); /* no sink */
    CHECK_EQ(st.exit_reason, NFL_EXIT_ERROR);
    c.sink = t_sink_fn;
    c.sink_ctx = &sk;
    c.hz = 0;
    CHECK(nfl_sampler_run(&be, &c, &st) != 0);
    CHECK(nfl_sampler_run(NULL, &c, &st) != 0);
    CHECK_EQ(sk.calls, 0);
    nfl_sim_free(sim);
}

/* ---- per-sample details */

static void ipinval(void) {
    nfl_sim_script sc = three_script();
    nfl_sim *sim;
    nfl_backend be;
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    const uint32_t tid4[] = {4};
    size_t i, bad = 0;
    sc.nthreads = 4;
    sim = nfl_sim_new(&sc);
    be = nfl_sim_backend(sim);
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 20);
    c.tids = tid4;
    c.ntids = 1;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.nsamples, 20);
    for (i = 0; i < rd.nsamples; i++) {
        const rd_sample *x = &rd.samples[i];
        if (x->flags != NFL_SF_IPINVAL || x->nframes != 0 || x->state != NFL_ST_RUNNING) bad++;
    }
    CHECK_EQ(bad, 0);
    CHECK_EQ(st.ipinval, 20);
    CHECK_EQ(nfl_sim_stack_reads(sim), 0);
    CHECK_EQ(nfl_sim_holds(sim), 0);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void window_halves_on_fault(void) {
    const nfl_sim_script *s = nfl_sim_scenario("spin");
    int pass;
    for (pass = 0; pass < 2; pass++) {
        nfl_sim *sim = nfl_sim_new(s);
        t_wrap w;
        nfl_backend be = t_wrap_init(&w, nfl_sim_backend(sim));
        nfl_sampler_cfg c;
        nfl_sampler_stats st;
        t_sink sk;
        rd_stream rd;
        size_t fresh;
        memset(&sk, 0, sizeof sk);
        w.zero_stack_bounds = 1; /* unknown bounds: start at NFL_STACK_MAX */
        w.read_faults = pass == 1;
        base_cfg(&c, 10);
        CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
        CHECK_EQ(w.read_sizes[0], NFL_STACK_MAX);
        CHECK_EQ(w.read_sizes[1], NFL_STACK_MAX / 2);
        CHECK_EQ(w.read_sizes[2], NFL_STACK_MAX / 4);
        CHECK_EQ(w.read_sizes[3], NFL_STACK_MAX / 8);
        CHECK_EQ(w.read_sizes[4], NFL_STACK_MIN);
        CHECK_EQ(w.read_sizes[5], NFL_STACK_MAX); /* next sample starts over */
        fresh = (size_t)(st.samples - st.reused);
        CHECK_EQ(w.nreads, 5 * fresh);
        if (pass == 0) {
            CHECK_EQ(check_truth(s, &rd, 1), 0); /* 4 KiB reaches the chain */
            CHECK_EQ(st.reused, 9);               /* JOIN-blocked main */
        } else {
            size_t i, bad = 0;
            CHECK_EQ(st.reused, 0); /* nothing complete to reuse */
            CHECK_EQ(st.truncated, st.samples);
            for (i = 0; i < rd.nsamples; i++) {
                const rd_sample *x = &rd.samples[i];
                const nfl_sim_phase *p = phase_of(s, x);
                if (x->nframes != 1 || p == NULL || x->frames[0] != p->ip) bad++;
                if (!(x->flags & NFL_SF_TRUNCATED)) bad++;
            }
            CHECK_EQ(bad, 0);
        }
        rd_free(&rd);
        t_sink_free(&sk);
        nfl_sim_free(sim);
    }
}

static void bridge_off(void) {
    const nfl_sim_script *s = nfl_sim_scenario("libc");
    nfl_sim *sim = nfl_sim_new(s);
    nfl_backend be = nfl_sim_backend(sim);
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 300);
    c.bridge = 0;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(check_truth(s, &rd, 0), 0); /* the frameless write loses its caller */
    CHECK_EQ(count_flag(&rd, NFL_SF_BRIDGED), 0);
    CHECK_EQ(rd.nsamples, 900);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);

    sim = nfl_sim_new(s);
    be = nfl_sim_backend(sim);
    memset(&sk, 0, sizeof sk);
    c.bridge = 1;
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(check_truth(s, &rd, 1), 0);
    CHECK(count_flag(&rd, NFL_SF_BRIDGED) > 0);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void thread_renamed(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("spin"));
    t_wrap w;
    nfl_backend be = t_wrap_init(&w, nfl_sim_backend(sim));
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    memset(&sk, 0, sizeof sk);
    w.rename_at_ns = 10000000;
    w.rename_to = "renamed";
    base_cfg(&c, 20);
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.nthreads, 4);
    if (rd.nthreads == 4) {
        /* Threads are named in the order they are read, and a RUNNING
         * thread is read first: accept either order within each pair. */
        int m = rd.threads[0].id == 1 ? 0 : 1, m2 = rd.threads[2].id == 1 ? 2 : 3;
        CHECK(rd.threads[m].id == 1 && strcmp(rd.threads[m].name, "main") == 0);
        CHECK(rd.threads[1 - m].id == 2 && strcmp(rd.threads[1 - m].name, "worker") == 0);
        CHECK(rd.threads[m2].id == 1 && strcmp(rd.threads[m2].name, "renamed") == 0);
        CHECK(rd.threads[5 - m2].id == 2 && strcmp(rd.threads[5 - m2].name, "renamed") == 0);
        CHECK(rd.threads[2].idx > rd.first_sample_rec);
    }
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

static void header_extra_and_defaults(void) {
    nfl_sampler_cfg c;
    nfl_sim *sim;
    nfl_backend be;
    nfl_sampler_stats st;
    t_sink sk;
    rd_stream rd;
    nfl_sampler_defaults(&c);
    CHECK_EQ(c.hz, 499);
    CHECK_EQ(c.jitter_pct, 10);
    CHECK_EQ(c.mode, NFL_MODE_WALL);
    CHECK_EQ(c.hold, NFL_HOLD_AUTO);
    CHECK_EQ(c.bridge, 1);
    CHECK_EQ(c.duration_ns, 10000000000ull);
    CHECK_EQ(c.pid, 0);
    CHECK(c.sink == NULL && c.sink_ctx == NULL && c.stop == NULL && c.tids == NULL);

    sim = nfl_sim_new(nfl_sim_scenario("fsync"));
    be = nfl_sim_backend(sim);
    memset(&sk, 0, sizeof sk);
    base_cfg(&c, 30);
    c.header_extra = NFL_HF_SIM;
    c.hz = 997;
    c.jitter_pct = 0;
    c.seed = 9;
    c.duration_ns = 30 * (1000000000ull / 997u);
    CHECK_EQ(record(&be, &c, &sk, &st, &rd), 0);
    CHECK_EQ(rd.flags, NFL_HF_SIM | NFL_HF_HOLD_AUTO);
    CHECK_EQ(rd.hz, 997);
    CHECK_EQ(rd.jitter_pct, 0);
    CHECK_EQ(rd.seed, 9);
    CHECK_EQ(st.ticks, 30);
    CHECK_EQ(rd.nsamples, 30);
    CHECK_EQ(rd.samples[0].t_ns, 1000000000ull / 997u);
    CHECK_EQ(rd.samples[29].t_ns, 30 * (1000000000ull / 997u));
    CHECK_EQ(check_truth(nfl_sim_scenario("fsync"), &rd, 1), 0);
    CHECK_EQ(rd.nservers, 1);
    rd_free(&rd);
    t_sink_free(&sk);
    nfl_sim_free(sim);
}

const t_case t_sampler[] = {
    {"sampler: mixed 1000 ticks match the ground truth", mixed_acceptance},
    {"sampler: cpu mode samples RUNNING only", cpu_mode},
    {"sampler: cpu mode with READY", cpu_mode_ready},
    {"sampler: cpu mode on one CPU records a thread the sampler preempted as RUNNING", cpu_mode_preempted},
    {"sampler: two threads sharing the sampler's CPU give one RUNNING sample per tick, the right one", one_cpu_two_threads},
    {"sampler: tid filter", tid_filter},
    {"sampler: hold always, never, readonly and no hold op", hold_policies},
    {"sampler: failed hold samples unheld", hold_failure},
    {"sampler: 3 ms per read drops deadlines", drops_when_slow},
    {"sampler: sink failure ends with NFL_EXIT_ERROR", sink_fails},
    {"sampler: target exit ends with NFL_EXIT_GONE", target_gone},
    {"sampler: stop flag", stop_flag},
    {"sampler: bad arguments", bad_arguments},
    {"sampler: IPINVAL keeps the state and drops the frames", ipinval},
    {"sampler: stack window halves on a fault", window_halves_on_fault},
    {"sampler: bridge off on the libc scenario", bridge_off},
    {"sampler: renamed thread gets a new THREAD record", thread_renamed},
    {"sampler: header fields, extra flags and defaults", header_extra_and_defaults},
    {NULL, NULL},
};
