/* M1.4: the simulated target behind nfl_backend. */
#include <string.h>

#include "nfl_format.h"
#include "nfl_fpwalk.h"
#include "nfl_sampler.h"
#include "nfl_sim.h"
#include "t.h"

#define P499 2004008ull /* the default tick period in ns */

static const char *const names[] = {"spin", "reply", "libc", "fsync", "mixed"};
#define NSCEN (sizeof names / sizeof names[0])

static int hexval(char c) { return c <= '9' ? c - '0' : c - 'a' + 10; }

static void hex20(const char *s, uint8_t out[20]) {
    unsigned i;
    for (i = 0; i < 20; i++) out[i] = (uint8_t)(hexval(s[2 * i]) << 4 | hexval(s[2 * i + 1]));
}

static void scenarios_exist(void) {
    unsigned i;
    for (i = 0; i < NSCEN; i++) {
        const nfl_sim_script *s = nfl_sim_scenario(names[i]);
        CHECK(s != NULL);
        if (s == NULL) continue;
        CHECK_EQ(s->pid, NFL_SIM_PID);
        CHECK(s->nthreads >= 1);
        CHECK_EQ(s->nmaps, 2);
        CHECK_EQ(s->exit_after_ns, 0);
        CHECK(s->cost_per_sample_ns > 0);
    }
    CHECK(nfl_sim_scenario("nope") == NULL);
    CHECK(nfl_sim_scenario(NULL) == NULL);
    CHECK(nfl_sim_scenario("SPIN") == NULL);
}

static void maps_match_defines(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    uint8_t exe[20], libc[20];
    hex20(NFL_SIM_EXE_BUILD_ID, exe);
    hex20(NFL_SIM_LIBC_BUILD_ID, libc);
    CHECK_EQ(s->maps[0].vaddr, NFL_SIM_EXE_VADDR);
    CHECK_EQ(s->maps[0].size, NFL_SIM_EXE_SIZE);
    CHECK_EQ(s->maps[0].file_offset, NFL_SIM_EXE_OFFSET);
    CHECK(memcmp(s->maps[0].build_id, exe, 20) == 0);
    CHECK(strcmp(s->maps[0].path, NFL_SIM_EXE_PATH) == 0);
    CHECK_EQ(s->maps[1].vaddr, NFL_SIM_LIBC_VADDR);
    CHECK_EQ(s->maps[1].size, NFL_SIM_LIBC_SIZE);
    CHECK_EQ(s->maps[1].file_offset, NFL_SIM_LIBC_OFFSET);
    CHECK(memcmp(s->maps[1].build_id, libc, 20) == 0);
    CHECK(strcmp(s->maps[1].path, NFL_SIM_LIBC_PATH) == 0);
    CHECK_EQ(s->maps[0].prot & 0x400u, 0x400u); /* QNX PROT_EXEC */
    CHECK_EQ(s->maps[1].prot & 0x400u, 0x400u);
    /* Every function address the scenarios use lies in one of the two. */
    CHECK_EQ(NFL_SIM_LIBC_VADDR - NFL_SIM_LIBC_LOAD, NFL_SIM_LIBC_OFFSET);
    CHECK(NFL_SIM_FN_SERVER_MAIN + NFL_SIM_FN_SIZE <= NFL_SIM_EXE_VADDR + NFL_SIM_EXE_SIZE);
    CHECK(NFL_SIM_LIBC_PTHREAD_JOIN + NFL_SIM_FN_SIZE <= NFL_SIM_LIBC_VADDR + NFL_SIM_LIBC_SIZE);
}

/* No phase and no cycle is a whole number of default ticks, and every ip
 * and return address sits inside a named function of a mapped module. */
static void scenario_shapes(void) {
    unsigned i;
    int k, j, r;
    for (i = 0; i < NSCEN; i++) {
        const nfl_sim_script *s = nfl_sim_scenario(names[i]);
        for (k = 0; k < s->nthreads; k++) {
            const nfl_sim_thread *th = &s->threads[k];
            uint64_t cyc = 0;
            CHECK(th->nphases >= 1);
            for (j = 0; j < th->nphases; j++) {
                const nfl_sim_phase *p = &th->phases[j];
                cyc += p->dur_ns;
                CHECK(p->dur_ns % P499 != 0);
                CHECK(p->nret >= 1 && p->nret <= NFL_SIM_MAX_RET);
                for (r = -1; r < (int)p->nret; r++) {
                    uint64_t a = r < 0 ? p->ip : p->ret[r];
                    int in_exe = a >= NFL_SIM_FN__START && a < NFL_SIM_FN_SERVER_MAIN + NFL_SIM_FN_SIZE;
                    int in_libc = a >= NFL_SIM_LIBC_THREAD_START &&
                                  a < NFL_SIM_LIBC_PTHREAD_JOIN + NFL_SIM_FN_SIZE;
                    CHECK(in_exe || in_libc);
                }
                CHECK(p->state == NFL_ST_SEND || p->state == NFL_ST_REPLY ? p->blocked_pid >= 0
                                                                          : p->blocked_pid == -1);
            }
            CHECK(cyc % P499 != 0);
        }
    }
}

static const nfl_sim_phase run_phase[] = {
    {1000000, NFL_ST_RUNNING, NFL_SIM_FN_SPIN_A, 1, {NFL_SIM_FN_MAIN + 8u}, -1, 0, 0},
};
static const nfl_sim_thread odd_threads[] = {
    {5, "five", 10, run_phase, 1},
    {2, "two", 12, run_phase, 1},
    {9, "nine", 10, run_phase, 1},
};
static const nfl_sim_script odd_script = {NFL_SIM_PID, odd_threads, 3, NULL, 0, NULL, 0, 0, 0};

static void thread_next_rule(void) {
    nfl_sim *sim = nfl_sim_new(&odd_script);
    nfl_backend b = nfl_sim_backend(sim);
    nfl_thread_status ts;
    char name[16];
    CHECK_EQ(b.ops->thread_next(b.ctx, 0, &ts), NFL_B_OK);
    CHECK_EQ(ts.tid, 2);
    CHECK_EQ(ts.priority, 12);
    CHECK_EQ(b.ops->thread_next(b.ctx, 1, &ts), NFL_B_OK);
    CHECK_EQ(ts.tid, 2);
    CHECK_EQ(b.ops->thread_next(b.ctx, 3, &ts), NFL_B_OK);
    CHECK_EQ(ts.tid, 5);
    CHECK_EQ(b.ops->thread_next(b.ctx, 5, &ts), NFL_B_OK);
    CHECK_EQ(ts.tid, 5);
    CHECK_EQ(b.ops->thread_next(b.ctx, 6, &ts), NFL_B_OK);
    CHECK_EQ(ts.tid, 9);
    CHECK_EQ(b.ops->thread_next(b.ctx, 10, &ts), NFL_B_END);
    CHECK_EQ(b.ops->thread_next(b.ctx, UINT32_MAX, &ts), NFL_B_END);
    CHECK_EQ(b.ops->thread_name(b.ctx, 9, name, sizeof name), NFL_B_OK);
    CHECK(strcmp(name, "nine") == 0);
    CHECK_EQ(b.ops->thread_name(b.ctx, 9, name, 3), NFL_B_OK); /* truncated, terminated */
    CHECK(strcmp(name, "ni") == 0);
    CHECK_EQ(b.ops->thread_name(b.ctx, 4, name, sizeof name), NFL_B_ERR);
    nfl_sim_free(sim);
}

static void virtual_clock(void) {
    nfl_sim_script sc = *nfl_sim_scenario("spin");
    nfl_sim *sim;
    nfl_backend b;
    nfl_thread_status ts;
    nfl_regs regs;
    uint8_t buf[64];
    sc.cost_per_sample_ns = 777;
    sim = nfl_sim_new(&sc);
    b = nfl_sim_backend(sim);
    CHECK_EQ(b.ops->now_ns(b.ctx), 0);
    CHECK_EQ(b.ops->sleep_until(b.ctx, 1000), NFL_B_OK);
    CHECK_EQ(b.ops->now_ns(b.ctx), 1000);
    CHECK_EQ(b.ops->sleep_until(b.ctx, 500), NFL_B_OK); /* never backwards */
    CHECK_EQ(b.ops->now_ns(b.ctx), 1000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 2, &ts), NFL_B_OK);
    CHECK_EQ(b.ops->now_ns(b.ctx), 1000); /* status is free */
    CHECK_EQ(b.ops->get_regs(b.ctx, 2, &regs), NFL_B_OK);
    CHECK_EQ(b.ops->now_ns(b.ctx), 1777); /* one thread read costs once */
    CHECK_EQ(b.ops->read_mem(b.ctx, regs.sp, buf, sizeof buf), (long)sizeof buf);
    CHECK_EQ(b.ops->now_ns(b.ctx), 1777);
    CHECK_EQ(b.ops->self_cpu_ns(b.ctx), 777);
    CHECK_EQ(nfl_sim_stack_reads(sim), 1);
    nfl_sim_free(sim);
}

static void exec_of(const nfl_sim_script *s, nfl_range *r, nfl_exec_map *x) {
    int i;
    for (i = 0; i < s->nmaps; i++) {
        r[i].lo = s->maps[i].vaddr;
        r[i].hi = s->maps[i].vaddr + s->maps[i].size;
    }
    x->r = r;
    x->n = (size_t)s->nmaps;
}

/* Every phase of every scenario: status, registers and stack agree, and the
 * real walker recovers exactly ip + ret[] (minus ret[0] of a frameless leaf
 * when the bridge is off). */
static void stacks_walk_to_truth(void) {
    static uint8_t stack[NFL_STACK_MAX];
    unsigned i;
    int k, j, bridge;
    for (i = 0; i < NSCEN; i++) {
        const nfl_sim_script *s = nfl_sim_scenario(names[i]);
        nfl_range rr[4];
        nfl_exec_map ex;
        exec_of(s, rr, &ex);
        for (k = 0; k < s->nthreads; k++) {
            const nfl_sim_thread *th = &s->threads[k];
            nfl_sim *sim = nfl_sim_new(s);
            nfl_backend b = nfl_sim_backend(sim);
            uint64_t t0 = 0;
            for (j = 0; j < th->nphases; j++) {
                const nfl_sim_phase *p = &th->phases[j];
                nfl_thread_status ts;
                nfl_regs regs;
                long got;
                CHECK_EQ(b.ops->sleep_until(b.ctx, t0 + p->dur_ns / 2u), NFL_B_OK);
                CHECK_EQ(nfl_sim_phase_at(s, k, b.ops->now_ns(b.ctx)), j);
                CHECK_EQ(b.ops->thread_next(b.ctx, th->tid, &ts), NFL_B_OK);
                CHECK_EQ(ts.tid, th->tid);
                CHECK_EQ(ts.state, p->state);
                CHECK_EQ(ts.ip, p->ip);
                CHECK_EQ(ts.priority, th->priority);
                CHECK_EQ(ts.flags, p->ts_flags);
                CHECK_EQ(ts.blocked_pid, p->blocked_pid);
                CHECK(ts.state == NFL_ST_REPLY || ts.state == NFL_ST_SEND ||
                              ts.state == NFL_ST_RECEIVE
                          ? ts.blocked_chid > 0
                          : ts.blocked_chid == -1);
                CHECK_EQ(b.ops->get_regs(b.ctx, th->tid, &regs), NFL_B_OK);
                CHECK_EQ(regs.ip, ts.ip);
                CHECK_EQ(regs.sp, ts.sp);
                CHECK(regs.sp >= ts.stkbase && regs.sp < ts.stkbase + ts.stksize);
                got = b.ops->read_mem(b.ctx, regs.sp, stack, (size_t)(ts.stkbase + ts.stksize - regs.sp));
                CHECK(got > 0);
                if (p->frameless_leaf) CHECK_EQ(stack[0] | (uint64_t)stack[1] << 8, p->ret[0] & 0xffffu);
                for (bridge = 0; bridge < 2; bridge++) {
                    nfl_stack_view v;
                    uint64_t f[NFL_MAX_FRAMES];
                    uint8_t fl = 0;
                    unsigned n, r, skip = (p->frameless_leaf && !bridge) ? 1u : 0u;
                    v.data = stack;
                    v.base = regs.sp;
                    v.len = got > 0 ? (size_t)got : 0;
                    v.top = ts.stkbase + ts.stksize;
                    n = nfl_fpwalk(&v, &ex, regs.ip, regs.sp, regs.fp, bridge, f, NFL_MAX_FRAMES, &fl);
                    CHECK_EQ(n, 1u + p->nret - skip);
                    CHECK_EQ(f[0], p->ip);
                    for (r = 1; r < n && r + skip - 1u < p->nret; r++) CHECK_EQ(f[r], p->ret[r + skip - 1u]);
                    CHECK_EQ(fl, (p->frameless_leaf && bridge) ? NFL_SF_BRIDGED : 0);
                }
                t0 += p->dur_ns;
            }
            nfl_sim_free(sim);
        }
    }
}

static void phase_at_ground_truth(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    CHECK_EQ(nfl_sim_phase_at(s, 0, 0), 0);
    CHECK_EQ(nfl_sim_phase_at(s, 0, 3099999), 0);
    CHECK_EQ(nfl_sim_phase_at(s, 0, 3100000), 1);
    CHECK_EQ(nfl_sim_phase_at(s, 0, 4999999), 1);
    CHECK_EQ(nfl_sim_phase_at(s, 0, 5000000), 0); /* cycles forever */
    CHECK_EQ(nfl_sim_phase_at(s, 1, 2700000), 1);
    CHECK_EQ(nfl_sim_phase_at(s, 1, 4000000 * 1000ull + 2699999), 0);
    CHECK_EQ(nfl_sim_phase_at(s, 2, 0), -1);
    CHECK_EQ(nfl_sim_phase_at(s, -1, 0), -1);
    CHECK_EQ(nfl_sim_phase_at(NULL, 0, 0), -1);
}

static void sutime_tracks_running(void) {
    const nfl_sim_script *s = nfl_sim_scenario("mixed");
    nfl_sim *sim = nfl_sim_new(s);
    nfl_backend b = nfl_sim_backend(sim);
    nfl_thread_status ts;
    b.ops->sleep_until(b.ctx, 1000000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 1, &ts), NFL_B_OK);
    CHECK_EQ(ts.sutime_ns, 1000000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 2, &ts), NFL_B_OK);
    CHECK_EQ(ts.sutime_ns, 0); /* still waiting on the mutex */
    b.ops->sleep_until(b.ctx, 4000000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 1, &ts), NFL_B_OK);
    CHECK_EQ(ts.sutime_ns, 3100000); /* blocked: frozen at the RUNNING total */
    b.ops->sleep_until(b.ctx, 10000000 + 1000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 1, &ts), NFL_B_OK);
    CHECK_EQ(ts.sutime_ns, 2 * 3100000 + 1000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 2, &ts), NFL_B_OK);
    CHECK_EQ(ts.sutime_ns, 2 * 1300000 + 0);
    nfl_sim_free(sim);
}

static void hold_counts(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("spin"));
    nfl_backend b = nfl_sim_backend(sim);
    CHECK_EQ(b.ops->hold(b.ctx, 2), NFL_B_OK);
    CHECK_EQ(b.ops->hold(b.ctx, 2), NFL_B_OK);
    CHECK_EQ(b.ops->hold(b.ctx, 1), NFL_B_OK);
    CHECK_EQ(nfl_sim_holds(sim), 3);
    CHECK_EQ(b.ops->release(b.ctx, 2), NFL_B_OK);
    CHECK_EQ(b.ops->release(b.ctx, 2), NFL_B_OK);
    CHECK_EQ(b.ops->release(b.ctx, 2), NFL_B_ERR); /* not held any more */
    CHECK_EQ(b.ops->release(b.ctx, 1), NFL_B_OK);
    CHECK_EQ(b.ops->hold(b.ctx, 3), NFL_B_ERR);
    CHECK_EQ(nfl_sim_holds(sim), 3); /* counts holds taken, not releases */
    nfl_sim_free(sim);
}

static void server_names(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("fsync"));
    nfl_backend b = nfl_sim_backend(sim);
    char name[64];
    CHECK_EQ(b.ops->server_name(b.ctx, NFL_SIM_FS_PID, name, sizeof name), NFL_B_OK);
    CHECK(strcmp(name, NFL_SIM_FS_NAME) == 0);
    CHECK_EQ(b.ops->server_name(b.ctx, (int32_t)NFL_SIM_PID, name, sizeof name), NFL_B_OK);
    CHECK(strcmp(name, "nftarget") == 0); /* the process's own executable */
    CHECK_EQ(b.ops->server_name(b.ctx, 99, name, sizeof name), NFL_B_ERR);
    CHECK_EQ(b.ops->server_name(b.ctx, -1, name, sizeof name), NFL_B_ERR);
    nfl_sim_free(sim);
    sim = nfl_sim_new(nfl_sim_scenario("reply"));
    b = nfl_sim_backend(sim);
    CHECK_EQ(b.ops->server_name(b.ctx, NFL_SIM_FS_PID, name, sizeof name), NFL_B_ERR);
    CHECK_EQ(b.ops->server_name(b.ctx, (int32_t)NFL_SIM_PID, name, sizeof name), NFL_B_OK);
    CHECK(strcmp(name, "nftarget") == 0);
    nfl_sim_free(sim);
}

static void maps_listing(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("libc"));
    nfl_backend b = nfl_sim_backend(sim);
    nfl_map m[4];
    CHECK_EQ(b.ops->maps(b.ctx, m, 4), 2);
    CHECK_EQ(m[1].vaddr, NFL_SIM_LIBC_VADDR);
    CHECK_EQ(b.ops->maps(b.ctx, m, 1), 1);
    nfl_sim_free(sim);
}

static void exit_after(void) {
    nfl_sim_script sc = *nfl_sim_scenario("spin");
    nfl_sim *sim;
    nfl_backend b;
    nfl_thread_status ts;
    nfl_regs regs;
    nfl_map m[2];
    uint8_t buf[8];
    char name[16];
    sc.exit_after_ns = 5000000;
    sim = nfl_sim_new(&sc);
    b = nfl_sim_backend(sim);
    b.ops->sleep_until(b.ctx, 4999999);
    CHECK_EQ(b.ops->thread_next(b.ctx, 1, &ts), NFL_B_OK);
    b.ops->sleep_until(b.ctx, 5000000);
    CHECK_EQ(b.ops->thread_next(b.ctx, 1, &ts), NFL_B_GONE);
    CHECK_EQ(b.ops->thread_name(b.ctx, 1, name, sizeof name), NFL_B_GONE);
    CHECK_EQ(b.ops->hold(b.ctx, 1), NFL_B_GONE);
    CHECK_EQ(b.ops->get_regs(b.ctx, 1, &regs), NFL_B_GONE);
    CHECK_EQ(b.ops->read_mem(b.ctx, ts.sp, buf, sizeof buf), NFL_B_GONE);
    CHECK_EQ(b.ops->maps(b.ctx, m, 2), NFL_B_GONE);
    nfl_sim_free(sim);
}

static void read_mem_faults(void) {
    nfl_sim *sim = nfl_sim_new(nfl_sim_scenario("spin"));
    nfl_backend b = nfl_sim_backend(sim);
    nfl_thread_status ts;
    static uint8_t buf[NFL_STACK_MAX];
    uint64_t top;
    CHECK_EQ(b.ops->thread_next(b.ctx, 2, &ts), NFL_B_OK);
    top = ts.stkbase + ts.stksize;
    CHECK_EQ(b.ops->read_mem(b.ctx, ts.stkbase, buf, (size_t)ts.stksize), (long)ts.stksize);
    CHECK_EQ(b.ops->read_mem(b.ctx, top - 8, buf, 8), 8);
    CHECK_EQ(b.ops->read_mem(b.ctx, top - 8, buf, 9), NFL_B_FAULT); /* runs past the top */
    CHECK_EQ(b.ops->read_mem(b.ctx, top, buf, 8), NFL_B_FAULT);
    CHECK_EQ(b.ops->read_mem(b.ctx, ts.stkbase - 1, buf, 8), NFL_B_FAULT);
    CHECK_EQ(b.ops->read_mem(b.ctx, NFL_SIM_EXE_VADDR, buf, 8), NFL_B_FAULT);
    CHECK_EQ(b.ops->read_mem(b.ctx, ts.sp, buf, 0), NFL_B_FAULT);
    CHECK_EQ(b.ops->read_mem(b.ctx, ts.sp, buf, NFL_STACK_MAX), NFL_B_FAULT);
    CHECK_EQ(nfl_sim_stack_reads(sim), 8); /* every call counts, faults too */
    /* Stack regions of different threads never overlap. */
    {
        nfl_thread_status t1;
        CHECK_EQ(b.ops->thread_next(b.ctx, 1, &t1), NFL_B_OK);
        CHECK(t1.stkbase + t1.stksize <= ts.stkbase || ts.stkbase + ts.stksize <= t1.stkbase);
    }
    nfl_sim_free(sim);
}

const t_case t_sim[] = {
    {"sim: five scenarios, unknown name is NULL", scenarios_exist},
    {"sim: maps match the NFL_SIM_* defines", maps_match_defines},
    {"sim: phases are off the tick grid and inside known functions", scenario_shapes},
    {"sim: thread_next returns the next tid at or above", thread_next_rule},
    {"sim: virtual clock and per-read cost", virtual_clock},
    {"sim: every phase walks back to exactly ip + ret", stacks_walk_to_truth},
    {"sim: phase_at ground truth", phase_at_ground_truth},
    {"sim: sutime counts RUNNING time only", sutime_tracks_running},
    {"sim: hold and release counts", hold_counts},
    {"sim: server names", server_names},
    {"sim: maps listing", maps_listing},
    {"sim: calls return GONE after exit_after", exit_after},
    {"sim: read_mem faults outside one stack region", read_mem_faults},
    {NULL, NULL},
};
