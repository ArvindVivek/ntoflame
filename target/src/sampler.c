/* The sampling loop. See nfl_sampler.h and docs/design.md 1.1.
 *
 * All tables are allocated once in nfl_sampler_run before the first tick;
 * the per-tick path never allocates. */
#include "nfl_sampler.h"

#include <stdlib.h>
#include <string.h>

#include "nfl_format.h"
#include "nfl_fpwalk.h"
#include "nfl_tick.h"
#include "nfl_writer.h"

#define DEFAULT_HZ 499u          /* prime, about 2 ms apart (design.md 7) */
#define DEFAULT_JITTER 10u       /* +/- 10% keeps periodic work from locking on */
#define DEFAULT_SEED 0x4e464c31u /* "NFL1"; any fixed value makes runs replayable */
#define DEFAULT_DURATION_NS 10000000000ull /* 10 s, the CLI default */

/* Output buffer: many ticks of records fit, and it is far above
 * NFL_REC_MAX_BYTES so a flush always makes room for the next record. */
#define OUT_BYTES (64u * 1024u)
/* Open-addressed tid table: twice NFL_MAX_THREADS keeps probe chains short. */
#define TID_SLOTS (2u * NFL_MAX_THREADS)
#define MAX_SERVERS 256 /* distinct server pids named; more just go unnamed */

typedef struct thr {
    uint32_t tid;
    int named;
    uint64_t name_hash;
    int have_prev;      /* frames below are from a complete stack read */
    uint8_t state;
    uint64_t ip, sp, sutime_ns;
    uint64_t held_tick; /* the tick (counted from 1) at which it was last paused */
    int seen;           /* seen_sutime_ns is from the previous look at this thread */
    uint64_t seen_sutime_ns;
    uint8_t walk_flags; /* NFL_SF_BRIDGED / NFL_SF_TRUNCATED of that walk */
    uint16_t nframes;
    uint64_t frames[NFL_MAX_FRAMES];
} thr;

typedef struct run {
    const nfl_backend *be;
    const nfl_sampler_cfg *cfg;
    nfl_sampler_stats st;
    int hold;            /* effective NFL_HOLD_* */
    uint64_t start;
    int sink_failed;
    nfl_buf buf;
    uint8_t out[OUT_BYTES];
    uint8_t stack[NFL_STACK_MAX];
    nfl_map maps[NFL_MAX_MAPS];
    nfl_range ranges[NFL_MAX_MAPS];
    nfl_exec_map exec;
    uint16_t slots[TID_SLOTS]; /* index + 1 into threads; 0 = empty */
    thr threads[NFL_MAX_THREADS];
    int nthreads;
    int32_t servers[MAX_SERVERS];
    int nservers;
    uint32_t last_picked; /* count_preempted: the tid chosen at the previous tick, or 0 */
    int nsnap;            /* this tick's snapshot: tids in order and their states */
    uint32_t snap_tid[NFL_MAX_THREADS];
    uint8_t snap_state[NFL_MAX_THREADS];
    char name[NFL_PATH_MAX];
} run;

void nfl_sampler_defaults(nfl_sampler_cfg *cfg) {
    memset(cfg, 0, sizeof *cfg);
    cfg->hz = DEFAULT_HZ;
    cfg->jitter_pct = DEFAULT_JITTER;
    cfg->seed = DEFAULT_SEED;
    cfg->mode = NFL_MODE_WALL;
    cfg->hold = NFL_HOLD_AUTO;
    cfg->bridge = 1;
    cfg->duration_ns = DEFAULT_DURATION_NS;
    cfg->ncpu = 1;
}

/* ---------------------------------------------------------------- output */

static int flush(run *r) {
    if (r->buf.len == 0) return 0;
    if (!r->sink_failed && r->cfg->sink(r->cfg->sink_ctx, r->buf.data, r->buf.len) != 0)
        r->sink_failed = 1;
    nfl_buf_reset(&r->buf);
    return r->sink_failed ? -1 : 0;
}

/* Each put: try, flush once on FULL, try again. 0 or -1. */
#define PUT_RETRY(r, call)                                     \
    do {                                                       \
        int rc_ = (call);                                      \
        if (rc_ == NFL_W_FULL) {                               \
            if (flush(r) != 0) return -1;                      \
            rc_ = (call);                                      \
        }                                                      \
        return rc_ == NFL_W_OK ? 0 : -1;                       \
    } while (0)

static int out_header(run *r, const nfl_header *h) { PUT_RETRY(r, nfl_put_header(&r->buf, h)); }
static int out_module(run *r, const nfl_module *m) { PUT_RETRY(r, nfl_put_module(&r->buf, m)); }
static int out_thread(run *r, uint32_t tid, const char *n) {
    PUT_RETRY(r, nfl_put_thread(&r->buf, tid, n));
}
static int out_server(run *r, uint32_t pid, const char *n) {
    PUT_RETRY(r, nfl_put_server(&r->buf, pid, n));
}
static int out_sample(run *r, const nfl_sample *s, const uint64_t *f) {
    PUT_RETRY(r, nfl_put_sample(&r->buf, s, f));
}
static int out_end(run *r, const nfl_end *e) { PUT_RETRY(r, nfl_put_end(&r->buf, e)); }

/* ---------------------------------------------------------------- tables */

static thr *thread_slot(run *r, uint32_t tid) {
    uint32_t i = (tid * 2654435761u) & (TID_SLOTS - 1u); /* Knuth multiplicative hash */
    unsigned probes;
    for (probes = 0; probes < TID_SLOTS; probes++, i = (i + 1u) & (TID_SLOTS - 1u)) {
        uint16_t s = r->slots[i];
        if (s == 0) {
            thr *t;
            /* Table full: the thread is still sampled, just without reuse or
             * a THREAD record. */
            if (r->nthreads >= NFL_MAX_THREADS) return NULL;
            t = &r->threads[r->nthreads++];
            memset(t, 0, sizeof *t);
            t->tid = tid;
            r->slots[i] = (uint16_t)r->nthreads;
            return t;
        }
        if (r->threads[s - 1u].tid == tid) return &r->threads[s - 1u];
    }
    return NULL;
}

static uint64_t fnv1a(const char *s) {
    uint64_t h = 0xcbf29ce484222325ull; /* FNV-1a 64 offset basis and prime */
    while (*s) h = (h ^ (uint8_t)*s++) * 0x100000001b3ull;
    return h;
}

static int note_server(run *r, int32_t pid) {
    const nfl_backend_ops *ops = r->be->ops;
    int i;
    for (i = 0; i < r->nservers; i++)
        if (r->servers[i] == pid) return 0;
    if (r->nservers >= MAX_SERVERS) return 0;
    r->servers[r->nservers++] = pid;
    if (ops->server_name == NULL ||
        ops->server_name(r->be->ctx, pid, r->name, sizeof r->name) != NFL_B_OK)
        return 0;
    r->name[sizeof r->name - 1] = '\0';
    return out_server(r, (uint32_t)pid, r->name);
}

/* Sorted, merged exec ranges from the mappings, for the walker. */
static void build_exec(run *r, int n) {
    int i, j, m = 0;
    for (i = 0; i < n; i++) {
        nfl_range x;
        x.lo = r->maps[i].vaddr;
        x.hi = r->maps[i].vaddr + r->maps[i].size;
        if (x.hi <= x.lo) continue;
        for (j = m; j > 0 && r->ranges[j - 1].lo > x.lo; j--) r->ranges[j] = r->ranges[j - 1];
        r->ranges[j] = x;
        m++;
    }
    for (i = 1, j = 0; i < m; i++) {
        if (r->ranges[i].lo <= r->ranges[j].hi) {
            if (r->ranges[i].hi > r->ranges[j].hi) r->ranges[j].hi = r->ranges[i].hi;
        } else {
            r->ranges[++j] = r->ranges[i];
        }
    }
    r->exec.r = r->ranges;
    r->exec.n = m > 0 ? (size_t)j + 1u : 0u;
}

/* ---------------------------------------------------------------- sample */

#define S_OK 0
#define S_GONE 1
#define S_SINK 2

static int wanted(const run *r, const nfl_thread_status *ts) {
    const nfl_sampler_cfg *c = r->cfg;
    if (c->tids != NULL && c->ntids > 0) {
        int i, hit = 0;
        for (i = 0; i < c->ntids && !hit; i++) hit = c->tids[i] == ts->tid;
        if (!hit) return 0;
    }
    if (c->mode == NFL_MODE_CPU)
        return ts->state == NFL_ST_RUNNING || (c->include_ready && ts->state == NFL_ST_READY);
    return 1;
}

/* Read the stack window from sp and walk it. Returns S_OK or S_GONE; sets
 * *complete when a stack window was read and walked. */
static int read_and_walk(run *r, const nfl_thread_status *ts, uint64_t *frames, uint16_t *n,
                         uint8_t *flags, int *complete) {
    const nfl_backend_ops *ops = r->be->ops;
    void *ctx = r->be->ctx;
    int held = 0, rc;
    long got = NFL_B_ERR;
    nfl_regs regs;
    size_t window = NFL_STACK_MAX;

    *complete = 0;
    /* Every fresh read is held, blocked threads too. A thread blocked on a
     * server for a fraction of a millisecond can be replied to and run on
     * between the register read and the stack read; measured on QNX 8.0 under
     * SQLite, 11% of wall-mode stacks came out cut short when only RUNNING
     * threads were held, and none when all were. A thread that stays blocked
     * in one place is not read again (see the reuse in sample_thread), so it
     * is held once, not once per tick. */
    if ((r->hold == NFL_HOLD_ALWAYS || r->hold == NFL_HOLD_AUTO) &&
        !(r->cfg->skip_hold_below != 0 && ts->priority < r->cfg->skip_hold_below)) {
        rc = ops->hold(ctx, ts->tid);
        if (rc == NFL_B_OK) {
            held = 1;
        } else if (rc == NFL_B_GONE) {
            return S_GONE;
        } else {
            r->st.hold_failed++;
        }
    }

    rc = ops->get_regs(ctx, ts->tid, &regs);
    if (rc == NFL_B_OK) {
        if (ts->stkbase != 0 && ts->stksize != 0 && regs.sp >= ts->stkbase &&
            regs.sp - ts->stkbase < ts->stksize) {
            uint64_t room = ts->stkbase + ts->stksize - regs.sp;
            if (room < window) window = (size_t)room;
        }
        for (;;) {
            got = ops->read_mem(ctx, regs.sp, r->stack, window);
            if (got != NFL_B_FAULT || window <= NFL_STACK_MIN) break;
            window /= 2u;
            if (window < NFL_STACK_MIN) window = NFL_STACK_MIN;
        }
    }
    if (held) {
        (void)ops->release(ctx, ts->tid);
        *flags |= NFL_SF_HELD;
        r->st.held++;
    }
    if (rc == NFL_B_GONE || got == NFL_B_GONE) return S_GONE;

    if (rc != NFL_B_OK) {
        frames[0] = ts->ip;
        *n = 1;
        *flags |= NFL_SF_TRUNCATED;
    } else if (got <= 0) {
        frames[0] = regs.ip;
        *n = 1;
        *flags |= NFL_SF_TRUNCATED;
    } else {
        nfl_stack_view v;
        v.data = r->stack;
        v.base = regs.sp;
        v.len = (size_t)got <= window ? (size_t)got : window;
        v.top = (ts->stkbase != 0 && ts->stksize != 0) ? ts->stkbase + ts->stksize : 0;
        *n = (uint16_t)nfl_fpwalk(&v, &r->exec, regs.ip, regs.sp, regs.fp, r->cfg->bridge, frames,
                                  NFL_MAX_FRAMES, flags);
        *complete = 1;
    }
    return S_OK;
}

static int sample_thread(run *r, const nfl_thread_status *ts, uint64_t t_rel) {
    const nfl_backend_ops *ops = r->be->ops;
    thr *t = thread_slot(r, ts->tid);
    uint64_t frames[NFL_MAX_FRAMES];
    nfl_sample s;
    int rc;

    if (t != NULL && ops->thread_name != NULL) {
        rc = ops->thread_name(r->be->ctx, ts->tid, r->name, sizeof r->name);
        if (rc == NFL_B_GONE) return S_GONE;
        if (rc == NFL_B_OK) {
            uint64_t h;
            r->name[sizeof r->name - 1] = '\0';
            h = fnv1a(r->name);
            if (!t->named || t->name_hash != h) {
                if (out_thread(r, ts->tid, r->name) != 0) return S_SINK;
                t->named = 1;
                t->name_hash = h;
            }
        }
    }
    if (ts->blocked_pid >= 0 && note_server(r, ts->blocked_pid) != 0) return S_SINK;

    memset(&s, 0, sizeof s);
    s.t_ns = t_rel;
    s.tid = ts->tid;
    s.state = ts->state;
    s.priority = ts->priority;
    s.last_cpu = ts->last_cpu;
    s.blocked_pid = ts->blocked_pid;
    s.blocked_chid = ts->blocked_chid;

    if (ts->flags & NFL_TS_IPINVAL) {
        s.flags = NFL_SF_IPINVAL; /* keep the state, drop the frames (design.md 7) */
        s.nframes = 0;
        if (t != NULL) t->have_prev = 0;
    } else if (t != NULL && t->have_prev && ts->state != NFL_ST_RUNNING &&
               t->state == ts->state && t->ip == ts->ip && t->sp == ts->sp &&
               t->sutime_ns == ts->sutime_ns) {
        /* Blocked and has not run since the last read: same stack. */
        memcpy(frames, t->frames, sizeof(uint64_t) * t->nframes);
        s.nframes = t->nframes;
        s.flags = (uint8_t)(t->walk_flags | NFL_SF_REUSED);
    } else {
        int complete;
        uint8_t f = 0;
        if (read_and_walk(r, ts, frames, &s.nframes, &f, &complete) == S_GONE) return S_GONE;
        s.flags = f;
        if (t != NULL && (f & NFL_SF_HELD)) t->held_tick = r->st.ticks;
        if (t != NULL) {
            t->have_prev = complete;
            if (complete) {
                t->state = ts->state;
                t->ip = ts->ip;
                t->sp = ts->sp;
                t->sutime_ns = ts->sutime_ns;
                t->walk_flags = (uint8_t)(f & (NFL_SF_BRIDGED | NFL_SF_TRUNCATED));
                t->nframes = s.nframes;
                memcpy(t->frames, frames, sizeof(uint64_t) * s.nframes);
            }
        }
    }

    if (out_sample(r, &s, frames) != 0) return S_SINK;
    r->st.samples++;
    if (s.flags & NFL_SF_REUSED) r->st.reused++;
    if (s.flags & NFL_SF_TRUNCATED) r->st.truncated++;
    if (s.flags & NFL_SF_IPINVAL) r->st.ipinval++;
    return S_OK;
}

/* The first pass of a tick: the state of every thread, taken before any
 * thread is paused. Pausing a thread to read its stack hands its CPU to the
 * next thread in line, which then shows as RUNNING when its turn to be read
 * comes; on QNX 8.0, with two busy threads sharing one CPU, that put 74% of
 * their samples in RUNNING where the truth was 47% (evidence/probes/NOTES.md).
 * So RUNNING or READY is decided here, for all threads at once, and the second
 * pass only reads stacks.
 *
 * With count_preempted this pass also answers: which thread did this sampler
 * push off its CPU? It shows as READY, its CPU time has moved since the last
 * tick, and it last ran on the CPU the sampler is on. A thread that woke on
 * the same clock tick as the sampler is READY too, but its CPU time has not
 * moved. Several threads can pass that test in one tick: one ran, was
 * switched out, and another took over. /proc reports the same thing for both
 * (measured on QNX 8.0: evidence/probes/p12-preempt-*.log), but a CPU runs one
 * thread at a time, so at most one is chosen: the highest priority, and among
 * equals the one that was not chosen at the tick before, because the earlier
 * one was resumed first and the newcomer took over from it. With three or
 * more equal candidates in one tick the choice among the newcomers is a guess.
 *
 * Returns an NFL_EXIT_* or -1. */
static int snapshot(run *r) {
    const nfl_backend_ops *ops = r->be->ops;
    int cpu = (r->cfg->count_preempted && ops->self_cpu) ? ops->self_cpu(r->be->ctx) : -1;
    int best_prio = -1, best_new = 0, best = -1;
    uint32_t next = 1;
    r->nsnap = 0;
    for (;;) {
        nfl_thread_status ts;
        int rc = ops->thread_next(r->be->ctx, next, &ts);
        if (rc == NFL_B_END) break;
        if (rc == NFL_B_GONE) return NFL_EXIT_GONE;
        if (rc != NFL_B_OK) return NFL_EXIT_ERROR;
        if (r->nsnap < NFL_MAX_THREADS) {
            r->snap_tid[r->nsnap] = ts.tid;
            r->snap_state[r->nsnap] = ts.state;
            if (r->cfg->count_preempted) {
                thr *th = thread_slot(r, ts.tid);
                if (th != NULL) {
                    int ran = th->seen && th->seen_sutime_ns != ts.sutime_ns;
                    th->seen = 1;
                    th->seen_sutime_ns = ts.sutime_ns;
                    if (ran && ts.state == NFL_ST_READY && (cpu < 0 || (int)ts.last_cpu == cpu)) {
                        int is_new = ts.tid != r->last_picked;
                        if ((int)ts.priority > best_prio ||
                            ((int)ts.priority == best_prio && is_new && !best_new)) {
                            best_prio = (int)ts.priority;
                            best_new = is_new;
                            best = r->nsnap;
                        }
                    }
                }
            }
            r->nsnap++;
        }
        if (ts.tid == UINT32_MAX || ts.tid < next) break;
        next = ts.tid + 1u;
    }
    r->last_picked = 0;
    if (best >= 0) {
        r->snap_state[best] = NFL_ST_RUNNING;
        r->last_picked = r->snap_tid[best];
    }
    return -1;
}

static int on_cpu_or_waiting(uint8_t state) {
    return state == NFL_ST_RUNNING || state == NFL_ST_READY;
}

/* Second pass, one thread whose status was just read: keep the snapshot's
 * RUNNING or READY (i is its snapshot index, or -1), sample it if the mode
 * wants it. Returns an NFL_EXIT_* or -1. */
static int tick_thread(run *r, nfl_thread_status *ts, int i, uint64_t t) {
    int rc;
    if (i >= 0 && on_cpu_or_waiting(ts->state) && on_cpu_or_waiting(r->snap_state[i]))
        ts->state = r->snap_state[i];
    if (wanted(r, ts)) {
        rc = sample_thread(r, ts, t - r->start);
        if (rc == S_GONE) return NFL_EXIT_GONE;
        if (rc == S_SINK) return NFL_EXIT_ERROR;
    }
    return -1;
}

/* One tick: the snapshot, then the stacks. Returns an NFL_EXIT_* when the run
 * must end, else -1.
 *
 * Pausing the thread that is on a CPU hands that CPU to the next thread
 * waiting for it, and the paused thread goes to the back of the line when it
 * is let go. Left alone, that makes the sampler decide who runs after every
 * tick. So the threads that were RUNNING are read first and the READY ones
 * after them: each READY thread is paused in turn, which sends it to the back
 * as well, and the thread that was running ends up in front again. A READY
 * thread that was not paused for its sample (its stack was reused, or the
 * mode does not sample it) gets a pause and release for that purpose alone. */
static int one_tick(run *r) {
    const nfl_backend_ops *ops = r->be->ops;
    uint32_t next = 1; /* QNX tids start at 1 */
    uint64_t held_before = r->st.held;
    nfl_thread_status ts;
    int i, rc = snapshot(r);
    if (rc >= 0) return rc;
    for (i = 0; i < r->nsnap; i++) {
        uint64_t t = ops->now_ns(r->be->ctx);
        if (r->snap_state[i] != NFL_ST_RUNNING) continue;
        rc = ops->thread_next(r->be->ctx, r->snap_tid[i], &ts);
        if (rc == NFL_B_END) break;
        if (rc == NFL_B_GONE) return NFL_EXIT_GONE;
        if (rc != NFL_B_OK) return NFL_EXIT_ERROR;
        if (ts.tid != r->snap_tid[i]) continue; /* it ended; a later thread answered */
        rc = tick_thread(r, &ts, i, t);
        if (rc >= 0) return rc;
    }
    i = 0;
    for (;;) {
        uint64_t t = ops->now_ns(r->be->ctx);
        rc = ops->thread_next(r->be->ctx, next, &ts);
        if (rc == NFL_B_END) break;
        if (rc == NFL_B_GONE) return NFL_EXIT_GONE;
        if (rc != NFL_B_OK) return NFL_EXIT_ERROR;
        while (i < r->nsnap && r->snap_tid[i] < ts.tid) i++;
        if (i < r->nsnap && r->snap_tid[i] == ts.tid) {
            /* RUNNING in the snapshot: done in the first loop. */
            rc = r->snap_state[i] == NFL_ST_RUNNING ? -1 : tick_thread(r, &ts, i, t);
        } else {
            rc = tick_thread(r, &ts, -1, t); /* new since the snapshot */
        }
        if (rc >= 0) return rc;
        if (ts.tid == UINT32_MAX || ts.tid < next) break;
        next = ts.tid + 1u;
    }
    if (r->st.held != held_before && ops->hold != NULL && ops->release != NULL) {
        for (i = 0; i < r->nsnap; i++) {
            thr *th;
            if (r->snap_state[i] != NFL_ST_READY) continue;
            th = thread_slot(r, r->snap_tid[i]);
            if (th != NULL && th->held_tick == r->st.ticks) continue;
            if (ops->hold(r->be->ctx, r->snap_tid[i]) == NFL_B_OK)
                (void)ops->release(r->be->ctx, r->snap_tid[i]);
        }
    }
    return -1;
}

/* ---------------------------------------------------------------- run */

static int start_stream(run *r) {
    const nfl_backend_ops *ops = r->be->ops;
    const nfl_sampler_cfg *c = r->cfg;
    nfl_header h;
    int i, n;

    memset(&h, 0, sizeof h);
    h.mode = (uint16_t)c->mode;
    h.pid = c->pid;
    h.hz = c->hz;
    h.start_ns = c->start_realtime_ns;
    h.jitter_pct = c->jitter_pct;
    h.ncpu = c->ncpu;
    h.seed = c->seed;
    h.flags = c->header_extra;
    if (c->readonly || ops->hold == NULL) h.flags |= NFL_HF_READONLY;
    if (r->hold == NFL_HOLD_AUTO) h.flags |= NFL_HF_HOLD_AUTO;
    if (r->hold == NFL_HOLD_ALWAYS) h.flags |= NFL_HF_HOLD_ALWAYS;
    if (c->include_ready) h.flags |= NFL_HF_READY;
    if (out_header(r, &h) != 0) return NFL_EXIT_ERROR;

    n = ops->maps(r->be->ctx, r->maps, NFL_MAX_MAPS);
    if (n == NFL_B_GONE) return NFL_EXIT_GONE;
    if (n < 0) return NFL_EXIT_ERROR;
    for (i = 0; i < n; i++) {
        nfl_module m;
        r->maps[i].path[NFL_PATH_MAX - 1] = '\0';
        m.vaddr = r->maps[i].vaddr;
        m.size = r->maps[i].size;
        m.file_offset = r->maps[i].file_offset;
        m.prot = r->maps[i].prot;
        memcpy(m.build_id, r->maps[i].build_id, 20);
        m.path = r->maps[i].path;
        if (out_module(r, &m) != 0) return NFL_EXIT_ERROR;
    }
    build_exec(r, n);
    return flush(r) == 0 ? -1 : NFL_EXIT_ERROR;
}

static int stopped(const run *r) { return r->cfg->stop != NULL && *r->cfg->stop != 0; }

int nfl_sampler_run(const nfl_backend *be, const nfl_sampler_cfg *cfg, nfl_sampler_stats *out) {
    const nfl_backend_ops *ops;
    run *r;
    nfl_tick tk;
    nfl_end e;
    uint64_t cpu0, limit;
    int reason, ret;

    if (out != NULL) {
        memset(out, 0, sizeof *out);
        out->exit_reason = NFL_EXIT_ERROR;
    }
    if (be == NULL || be->ops == NULL || cfg == NULL || cfg->sink == NULL || cfg->hz == 0)
        return -1;
    ops = be->ops;
    if (ops->thread_next == NULL || ops->get_regs == NULL || ops->read_mem == NULL ||
        ops->maps == NULL || ops->now_ns == NULL || ops->sleep_until == NULL)
        return -1;
    if ((r = calloc(1, sizeof *r)) == NULL) return -1;

    r->be = be;
    r->cfg = cfg;
    r->hold = (cfg->readonly || ops->hold == NULL || ops->release == NULL) ? NFL_HOLD_NEVER
                                                                           : cfg->hold;
    nfl_buf_init(&r->buf, r->out, sizeof r->out);
    r->start = ops->now_ns(be->ctx);
    cpu0 = ops->self_cpu_ns ? ops->self_cpu_ns(be->ctx) : 0;
    /* Deadlines at or before start + duration are sampled; the +1 lets
     * catch_up skip exactly those and no later ones. */
    limit = cfg->duration_ns ? r->start + cfg->duration_ns + 1u : UINT64_MAX;

    reason = start_stream(r);
    if (reason < 0) {
        nfl_tick_init(&tk, r->start, cfg->hz, cfg->jitter_pct, cfg->seed);
        for (;;) {
            uint64_t d, now;
            if (stopped(r)) {
                reason = NFL_EXIT_STOPPED;
                break;
            }
            d = nfl_tick_next(&tk);
            if (d >= limit) {
                reason = NFL_EXIT_DURATION;
                break;
            }
            (void)ops->sleep_until(be->ctx, d);
            if (stopped(r)) {
                reason = NFL_EXIT_STOPPED;
                break;
            }
            r->st.ticks++;
            reason = one_tick(r);
            if (reason < 0 && flush(r) != 0) reason = NFL_EXIT_ERROR;
            if (reason >= 0) break;
            now = ops->now_ns(be->ctx);
            r->st.dropped += nfl_tick_catch_up(&tk, now < limit ? now : limit);
        }
    }

    r->st.exit_reason = reason;
    r->st.elapsed_ns = ops->now_ns(be->ctx) - r->start;
    r->st.sampler_cpu_ns = (ops->self_cpu_ns ? ops->self_cpu_ns(be->ctx) : 0) - cpu0;

    /* After a sink failure the buffered bytes are lost; still try END. */
    if (r->sink_failed) {
        nfl_buf_reset(&r->buf);
        r->sink_failed = 0;
    }
    e.ticks = r->st.ticks;
    e.samples = r->st.samples;
    e.dropped = r->st.dropped;
    e.elapsed_ns = r->st.elapsed_ns;
    e.sampler_cpu_ns = r->st.sampler_cpu_ns;
    ret = (out_end(r, &e) == 0 && flush(r) == 0) ? 0 : -1;

    if (out != NULL) *out = r->st;
    free(r);
    return ret;
}
