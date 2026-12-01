/* Scripted fake process behind nfl_backend. See nfl_sim.h.
 *
 * Each thread owns a synthetic stack region. thread_next evaluates the
 * thread's phase at the current virtual time and remembers that time;
 * get_regs then lays the phase's frame-pointer chain into the region (so
 * status, registers and stack always agree) and charges the read cost. */
#include "nfl_sim.h"

#include <stdlib.h>
#include <string.h>

#include "nfl_format.h"

/* Stack regions sit far above every mapping the scenarios use. */
#define SIM_STACK_TOP0 0x7ffd00000000ull
#define SIM_STACK_STRIDE 0x100000ull /* 1 MiB apart, so regions never touch */
#define SIM_STACK_BYTES 16384u       /* >= 4 x NFL_STACK_MIN, room for any chain */
/* The outermost frame record sits this far below the top, as if thread
 * start data lived above it. Larger than NFL_STACK_MIN, so a read with
 * unknown stack bounds must halve all the way down to 4 KiB to succeed. */
#define SIM_HEADROOM 5120u
#define SIM_FRAME_STRIDE 48u /* 16-byte record + 32 bytes of locals per frame */
#define SIM_LOCALS 32u
/* Filler for locals: not inside any executable range, so the [sp] bridge
 * never mistakes it for a return address. */
#define SIM_JUNK 0xa5u
#define SIM_CHID 1 /* channel id reported for SEND/REPLY/RECEIVE */

typedef struct sim_thread_state {
    uint64_t snap_ns; /* virtual time of the last thread_next for this thread */
    uint32_t held;
    uint8_t *stack;   /* SIM_STACK_BYTES, the region [top - SIM_STACK_BYTES, top) */
} sim_thread_state;

struct nfl_sim {
    const nfl_sim_script *s;
    uint64_t now;
    uint64_t cpu;   /* virtual CPU the sampler has spent (sum of read costs) */
    uint64_t holds;
    uint64_t stack_reads;
    sim_thread_state *t;
};

static uint64_t stack_top(int i) { return SIM_STACK_TOP0 - (uint64_t)i * SIM_STACK_STRIDE; }

static uint64_t cycle_ns(const nfl_sim_thread *th) {
    uint64_t c = 0;
    int k;
    for (k = 0; k < th->nphases; k++) c += th->phases[k].dur_ns;
    return c;
}

int nfl_sim_phase_at(const nfl_sim_script *script, int thread_index, uint64_t t_ns) {
    const nfl_sim_thread *th;
    uint64_t c, rem;
    int k;
    if (script == NULL || thread_index < 0 || thread_index >= script->nthreads) return -1;
    th = &script->threads[thread_index];
    if (th->nphases <= 0) return -1;
    c = cycle_ns(th);
    if (c == 0) return 0;
    rem = t_ns % c;
    for (k = 0; k < th->nphases; k++) {
        if (rem < th->phases[k].dur_ns) return k;
        rem -= th->phases[k].dur_ns;
    }
    return th->nphases - 1;
}

/* CPU time thread th has used by t: RUNNING time over whole cycles plus the
 * RUNNING part of the current cycle. */
static uint64_t sutime_at(const nfl_sim_thread *th, uint64_t t) {
    uint64_t c = cycle_ns(th), run = 0, su, rem;
    int k;
    if (c == 0) return 0;
    for (k = 0; k < th->nphases; k++)
        if (th->phases[k].state == NFL_ST_RUNNING) run += th->phases[k].dur_ns;
    su = (t / c) * run;
    rem = t % c;
    for (k = 0; k < th->nphases && rem > 0; k++) {
        uint64_t d = th->phases[k].dur_ns < rem ? th->phases[k].dur_ns : rem;
        if (th->phases[k].state == NFL_ST_RUNNING) su += d;
        rem -= d;
    }
    return su;
}

static void put64(uint8_t *p, uint64_t v) {
    unsigned i;
    for (i = 0; i < 8; i++) p[i] = (uint8_t)(v >> (8u * i));
}

/* Lay out phase p of thread i: frame records from the outermost (saved fp
 * 0) down, one per return address, except that a frameless leaf has no
 * record of its own and its ret[0] sits at [sp]. When mem is non-NULL the
 * region is rewritten; either way sp and fp are returned. */
static void layout(int i, const nfl_sim_phase *p, uint8_t *mem, uint64_t *sp, uint64_t *fp) {
    uint64_t top = stack_top(i), lo = top - SIM_STACK_BYTES;
    uint64_t rec = top - SIM_HEADROOM, inner = 0;
    int nret = p->nret > NFL_SIM_MAX_RET ? NFL_SIM_MAX_RET : p->nret;
    int frameless = p->frameless_leaf && nret > 0;
    int first = frameless ? 1 : 0;
    int k;
    if (mem != NULL) memset(mem, SIM_JUNK, SIM_STACK_BYTES);
    for (k = nret - 1; k >= first; k--) {
        if (mem != NULL) {
            put64(mem + (rec - lo), inner);
            put64(mem + (rec - lo) + 8, p->ret[k]);
        }
        inner = rec;
        rec -= SIM_FRAME_STRIDE;
    }
    /* inner is now the innermost record (0 when there is none). */
    *fp = inner;
    if (frameless) {
        uint64_t below = (inner != 0 ? inner : top - SIM_HEADROOM) - SIM_LOCALS - 8u;
        if (mem != NULL) put64(mem + (below - lo), p->ret[0]);
        *sp = below;
    } else {
        *sp = (inner != 0 ? inner : top - SIM_HEADROOM) - SIM_LOCALS;
    }
}

static int find_thread(const nfl_sim *sim, uint32_t tid) {
    int i;
    for (i = 0; i < sim->s->nthreads; i++)
        if (sim->s->threads[i].tid == tid) return i;
    return -1;
}

static int gone(const nfl_sim *sim) {
    return sim->s->exit_after_ns != 0 && sim->now >= sim->s->exit_after_ns;
}

static const nfl_sim_phase *phase_of(const nfl_sim *sim, int i, uint64_t t) {
    int k = nfl_sim_phase_at(sim->s, i, t);
    return k < 0 ? NULL : &sim->s->threads[i].phases[k];
}

static int sim_thread_next(void *ctx, uint32_t tid, nfl_thread_status *out) {
    nfl_sim *sim = ctx;
    const nfl_sim_thread *th;
    const nfl_sim_phase *p;
    int i, best = -1;
    uint64_t sp, fp;
    if (gone(sim)) return NFL_B_GONE;
    for (i = 0; i < sim->s->nthreads; i++) {
        uint32_t x = sim->s->threads[i].tid;
        if (x >= tid && (best < 0 || x < sim->s->threads[best].tid)) best = i;
    }
    if (best < 0) return NFL_B_END;
    th = &sim->s->threads[best];
    if ((p = phase_of(sim, best, sim->now)) == NULL) return NFL_B_ERR;
    sim->t[best].snap_ns = sim->now;
    layout(best, p, NULL, &sp, &fp);
    memset(out, 0, sizeof *out);
    out->tid = th->tid;
    out->state = p->state;
    out->priority = th->priority;
    out->last_cpu = (uint16_t)best;
    out->flags = p->ts_flags;
    out->ip = p->ip;
    out->sp = sp;
    out->stkbase = stack_top(best) - SIM_STACK_BYTES;
    out->stksize = SIM_STACK_BYTES;
    out->sutime_ns = sutime_at(th, sim->now);
    out->blocked_pid = (p->state == NFL_ST_SEND || p->state == NFL_ST_REPLY) ? p->blocked_pid : -1;
    out->blocked_chid = (p->state == NFL_ST_SEND || p->state == NFL_ST_REPLY ||
                         p->state == NFL_ST_RECEIVE)
                            ? SIM_CHID
                            : -1;
    return NFL_B_OK;
}

static int copy_str(char *buf, size_t len, const char *s) {
    size_t n;
    if (buf == NULL || len == 0) return NFL_B_ERR;
    n = strlen(s);
    if (n >= len) n = len - 1;
    memcpy(buf, s, n);
    buf[n] = '\0';
    return NFL_B_OK;
}

static int sim_thread_name(void *ctx, uint32_t tid, char *buf, size_t len) {
    nfl_sim *sim = ctx;
    int i;
    if (gone(sim)) return NFL_B_GONE;
    if ((i = find_thread(sim, tid)) < 0) return NFL_B_ERR;
    return copy_str(buf, len, sim->s->threads[i].name ? sim->s->threads[i].name : "");
}

static int sim_hold(void *ctx, uint32_t tid) {
    nfl_sim *sim = ctx;
    int i;
    if (gone(sim)) return NFL_B_GONE;
    if ((i = find_thread(sim, tid)) < 0) return NFL_B_ERR;
    sim->t[i].held++;
    sim->holds++;
    return NFL_B_OK;
}

static int sim_release(void *ctx, uint32_t tid) {
    nfl_sim *sim = ctx;
    int i = find_thread(sim, tid);
    if (i < 0 || sim->t[i].held == 0) return NFL_B_ERR;
    sim->t[i].held--;
    return NFL_B_OK;
}

static int sim_get_regs(void *ctx, uint32_t tid, nfl_regs *out) {
    nfl_sim *sim = ctx;
    const nfl_sim_phase *p;
    int i;
    if (gone(sim)) return NFL_B_GONE;
    if ((i = find_thread(sim, tid)) < 0) return NFL_B_ERR;
    if ((p = phase_of(sim, i, sim->t[i].snap_ns)) == NULL) return NFL_B_ERR;
    layout(i, p, sim->t[i].stack, &out->sp, &out->fp);
    out->ip = p->ip;
    sim->now += sim->s->cost_per_sample_ns;
    sim->cpu += sim->s->cost_per_sample_ns;
    return NFL_B_OK;
}

static long sim_read_mem(void *ctx, uint64_t addr, void *buf, size_t len) {
    nfl_sim *sim = ctx;
    int i;
    if (gone(sim)) return NFL_B_GONE;
    sim->stack_reads++;
    for (i = 0; i < sim->s->nthreads; i++) {
        uint64_t top = stack_top(i), lo = top - SIM_STACK_BYTES;
        if (addr >= lo && addr < top) {
            if (len == 0 || len > top - addr) return NFL_B_FAULT;
            memcpy(buf, sim->t[i].stack + (addr - lo), len);
            return (long)len;
        }
    }
    return NFL_B_FAULT;
}

static int sim_maps(void *ctx, nfl_map *out, int max) {
    nfl_sim *sim = ctx;
    int i, n = sim->s->nmaps < max ? sim->s->nmaps : max;
    if (gone(sim)) return NFL_B_GONE;
    for (i = 0; i < n; i++) out[i] = sim->s->maps[i];
    return n;
}

/* Basename of the executable, for the process's own pid. */
static const char *exe_basename(const nfl_sim *sim) {
    const char *path = sim->s->nmaps > 0 ? sim->s->maps[0].path : "";
    const char *slash = strrchr(path, '/');
    return slash ? slash + 1 : path;
}

static int sim_server_name(void *ctx, int32_t pid, char *buf, size_t len) {
    nfl_sim *sim = ctx;
    int i;
    for (i = 0; i < sim->s->nservers; i++)
        if (sim->s->servers[i].pid == pid) return copy_str(buf, len, sim->s->servers[i].name);
    if (pid >= 0 && (uint32_t)pid == sim->s->pid) return copy_str(buf, len, exe_basename(sim));
    return NFL_B_ERR;
}

static uint64_t sim_now_ns(void *ctx) { return ((nfl_sim *)ctx)->now; }

static int sim_sleep_until(void *ctx, uint64_t deadline_ns) {
    nfl_sim *sim = ctx;
    if (deadline_ns > sim->now) sim->now = deadline_ns;
    return NFL_B_OK;
}

static uint64_t sim_self_cpu_ns(void *ctx) { return ((nfl_sim *)ctx)->cpu; }

static const nfl_backend_ops sim_ops = {
    sim_thread_next, sim_thread_name, sim_hold,     sim_release,
    sim_get_regs,    sim_read_mem,    sim_maps,     sim_server_name,
    sim_now_ns,      sim_sleep_until, sim_self_cpu_ns, NULL,
};

nfl_sim *nfl_sim_new(const nfl_sim_script *script) {
    nfl_sim *sim;
    int i, n;
    if (script == NULL || script->nthreads < 0) return NULL;
    if ((sim = calloc(1, sizeof *sim)) == NULL) return NULL;
    sim->s = script;
    n = script->nthreads > 0 ? script->nthreads : 1;
    if ((sim->t = calloc((size_t)n, sizeof *sim->t)) == NULL) {
        free(sim);
        return NULL;
    }
    for (i = 0; i < script->nthreads; i++) {
        if ((sim->t[i].stack = calloc(1, SIM_STACK_BYTES)) == NULL) {
            nfl_sim_free(sim);
            return NULL;
        }
    }
    return sim;
}

void nfl_sim_free(nfl_sim *sim) {
    int i;
    if (sim == NULL) return;
    for (i = 0; i < sim->s->nthreads; i++) free(sim->t[i].stack);
    free(sim->t);
    free(sim);
}

nfl_backend nfl_sim_backend(nfl_sim *sim) {
    nfl_backend b;
    b.ops = &sim_ops;
    b.ctx = sim;
    return b;
}

uint64_t nfl_sim_holds(const nfl_sim *sim) { return sim->holds; }

uint64_t nfl_sim_stack_reads(const nfl_sim *sim) { return sim->stack_reads; }
