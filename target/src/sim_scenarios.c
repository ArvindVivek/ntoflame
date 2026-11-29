/* The built-in simulator scenarios. See nfl_sim.h.
 *
 * Phase lengths are chosen so no scenario's cycle is a multiple of the
 * 2.004 ms tick (499 Hz): successive ticks land at drifting offsets in each
 * cycle, so every phase is sampled in proportion to its length even before
 * jitter is added. */
#include <string.h>

#include "nfl_format.h"
#include "nfl_sim.h"

#define US(x) ((uint64_t)(x) * 1000u)
#define MS(x) ((uint64_t)(x) * 1000000u)

/* QNX <sys/mman.h> values, since the sim stands in for a QNX target. */
#define SIM_PROT_READ 0x100u
#define SIM_PROT_EXEC 0x400u

/* A plausible cost for reading one thread (status, registers, one stack
 * pread) so END reports nonzero sampler CPU; nfsim --cost overrides it. */
#define SIM_COST_NS 20000u

#define SIM_PRIO 10u        /* ordinary application priority on QNX */
#define SIM_SERVER_PRIO 11u /* servers usually run one notch above clients */

/* Return addresses: a call site part way into each caller. */
#define R_START (NFL_SIM_FN__START + 0x20u)
#define R_MAIN (NFL_SIM_FN_MAIN + 0x40u)
#define R_MAIN_CALL (NFL_SIM_FN_MAIN + 0x48u)
#define R_MAIN_FSYNC (NFL_SIM_FN_MAIN + 0x50u)
#define R_WORKER (NFL_SIM_FN_WORKER_MAIN + 0x30u)
#define R_CLIENT (NFL_SIM_FN_CLIENT_CALL + 0x28u)
#define R_LIBC_LOCK (NFL_SIM_FN_LIBC_WORK + 0x20u)
#define R_LIBC_WRITE (NFL_SIM_FN_LIBC_WORK + 0x30u)
#define R_FSYNC (NFL_SIM_FN_FSYNC_WORK + 0x28u)
#define R_SERVER (NFL_SIM_FN_SERVER_MAIN + 0x30u)
#define R_TSTART (NFL_SIM_LIBC_THREAD_START + 0x40u)

#define B20(x) {x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x, x}

/* Must match NFL_SIM_*_BUILD_ID (checked by the sim tests). */
static const nfl_map sim_maps[] = {
    {NFL_SIM_EXE_VADDR, NFL_SIM_EXE_SIZE, NFL_SIM_EXE_OFFSET, SIM_PROT_READ | SIM_PROT_EXEC,
     B20(0x11), NFL_SIM_EXE_PATH},
    {NFL_SIM_LIBC_VADDR, NFL_SIM_LIBC_SIZE, NFL_SIM_LIBC_OFFSET, SIM_PROT_READ | SIM_PROT_EXEC,
     B20(0x22), NFL_SIM_LIBC_PATH},
};

static const nfl_sim_server fs_server[] = {{NFL_SIM_FS_PID, NFL_SIM_FS_NAME}};

#define NOPID (-1)

/* main blocked in pthread_join for the whole run. */
static const nfl_sim_phase ph_join[] = {
    {MS(1000), NFL_ST_JOIN, NFL_SIM_LIBC_PTHREAD_JOIN + 0x20u, 2, {R_MAIN, R_START}, NOPID, 0, 0},
};

/* ---- spin: 7 ms in spin_a, 3 ms in spin_b, a 70:30 split per 10 ms cycle. */
static const nfl_sim_phase ph_spin[] = {
    {MS(7), NFL_ST_RUNNING, NFL_SIM_FN_SPIN_A + 0x10u, 2, {R_WORKER, R_TSTART}, NOPID, 0, 0},
    {MS(3), NFL_ST_RUNNING, NFL_SIM_FN_SPIN_B + 0x10u, 2, {R_WORKER, R_TSTART}, NOPID, 0, 0},
};

static const nfl_sim_thread th_spin[] = {
    {1, "main", SIM_PRIO, ph_join, 1},
    {2, "worker", SIM_PRIO, ph_spin, 2},
};

/* ---- reply: the client is REPLY-blocked 95% of each 10 ms cycle while its
 * own server thread does the work. MsgSend and MsgReceive are frameless
 * kernel-call stubs. */
static const nfl_sim_phase ph_client[] = {
    {US(500), NFL_ST_RUNNING, NFL_SIM_FN_CLIENT_CALL + 0x60u, 2, {R_MAIN_CALL, R_START}, NOPID, 0,
     0},
    {US(9500), NFL_ST_REPLY, NFL_SIM_LIBC_MSGSEND + 0x08u, 3, {R_CLIENT, R_MAIN_CALL, R_START},
     (int32_t)NFL_SIM_PID, 0, 1},
};

static const nfl_sim_phase ph_server[] = {
    {US(600), NFL_ST_RECEIVE, NFL_SIM_LIBC_MSGRECEIVE + 0x08u, 2, {R_SERVER, R_TSTART}, NOPID, 0,
     1},
    {US(9300), NFL_ST_RUNNING, NFL_SIM_FN_SERVER_MAIN + 0x60u, 1, {R_TSTART}, NOPID, 0, 0},
    {US(100), NFL_ST_RECEIVE, NFL_SIM_LIBC_MSGRECEIVE + 0x08u, 2, {R_SERVER, R_TSTART}, NOPID, 0,
     1},
};

static const nfl_sim_thread th_reply[] = {
    {1, "client", SIM_PRIO, ph_client, 2},
    {2, "server", SIM_SERVER_PRIO, ph_server, 3},
};

/* ---- libc: two workers take turns on one mutex around a frameless write.
 * 3.0 ms cycles: write 1.3 ms, own work 0.4 ms, mutex wait 1.3 ms. */
#define PH_WRITE                                                                                 \
    {US(1300), NFL_ST_RUNNING, NFL_SIM_LIBC_WRITE + 0x10u, 3, {R_LIBC_WRITE, R_WORKER, R_TSTART}, \
     NOPID, 0, 1}
#define PH_WORK                                                                                     \
    {US(400), NFL_ST_RUNNING, NFL_SIM_FN_LIBC_WORK + 0x60u, 2, {R_WORKER, R_TSTART}, NOPID, 0, 0}
#define PH_LOCK                                                                                     \
    {US(1300), NFL_ST_MUTEX, NFL_SIM_LIBC_MUTEX_LOCK + 0x40u, 3, {R_LIBC_LOCK, R_WORKER, R_TSTART}, \
     NOPID, 0, 0}

static const nfl_sim_phase ph_libc1[] = {PH_WRITE, PH_WORK, PH_LOCK};
static const nfl_sim_phase ph_libc2[] = {PH_LOCK, PH_WRITE, PH_WORK};

static const nfl_sim_thread th_libc[] = {
    {1, "main", SIM_PRIO, ph_join, 1},
    {2, "worker-1", SIM_PRIO, ph_libc1, 3},
    {3, "worker-2", SIM_PRIO, ph_libc2, 3},
};

/* ---- fsync: 1.7 ms of work, then 6.1 ms REPLY-blocked on the filesystem
 * server inside fsync. */
static const nfl_sim_phase ph_fsync[] = {
    {US(1700), NFL_ST_RUNNING, NFL_SIM_FN_FSYNC_WORK + 0x40u, 2, {R_MAIN_FSYNC, R_START}, NOPID, 0,
     0},
    {US(6100), NFL_ST_REPLY, NFL_SIM_LIBC_FSYNC + 0x18u, 3, {R_FSYNC, R_MAIN_FSYNC, R_START},
     NFL_SIM_FS_PID, 0, 1},
};

static const nfl_sim_thread th_fsync[] = {
    {1, "main", SIM_PRIO, ph_fsync, 2},
};

/* ---- mixed: main spins then waits on the filesystem (5.0 ms cycle); the
 * worker waits on a mutex then works in libc_work (4.0 ms cycle). The 2.7 ms
 * mutex wait is longer than a tick, so some ticks see it unchanged and
 * reuse the stack. */
static const nfl_sim_phase ph_mixed_main[] = {
    {US(3100), NFL_ST_RUNNING, NFL_SIM_FN_SPIN_A + 0x18u, 2, {R_MAIN, R_START}, NOPID, 0, 0},
    {US(1900), NFL_ST_REPLY, NFL_SIM_LIBC_MSGSEND + 0x08u, 3, {R_CLIENT, R_MAIN_CALL, R_START},
     NFL_SIM_FS_PID, 0, 1},
};

static const nfl_sim_phase ph_mixed_worker[] = {
    {US(2700), NFL_ST_MUTEX, NFL_SIM_LIBC_MUTEX_LOCK + 0x40u, 3, {R_LIBC_LOCK, R_WORKER, R_TSTART},
     NOPID, 0, 0},
    {US(1300), NFL_ST_RUNNING, NFL_SIM_FN_LIBC_WORK + 0x60u, 2, {R_WORKER, R_TSTART}, NOPID, 0, 0},
};

static const nfl_sim_thread th_mixed[] = {
    {1, "main", SIM_PRIO, ph_mixed_main, 2},
    {2, "worker", SIM_PRIO, ph_mixed_worker, 2},
};

#define NELEM(a) ((int)(sizeof(a) / sizeof((a)[0])))
#define SCRIPT(threads, servers, nservers) \
    {NFL_SIM_PID, threads, NELEM(threads), sim_maps, NELEM(sim_maps), servers, nservers, 0, SIM_COST_NS}

static const nfl_sim_script sc_spin = SCRIPT(th_spin, NULL, 0);
static const nfl_sim_script sc_reply = SCRIPT(th_reply, NULL, 0);
static const nfl_sim_script sc_libc = SCRIPT(th_libc, NULL, 0);
static const nfl_sim_script sc_fsync = SCRIPT(th_fsync, fs_server, 1);
static const nfl_sim_script sc_mixed = SCRIPT(th_mixed, fs_server, 1);

const nfl_sim_script *nfl_sim_scenario(const char *name) {
    if (name == NULL) return NULL;
    if (strcmp(name, "spin") == 0) return &sc_spin;
    if (strcmp(name, "reply") == 0) return &sc_reply;
    if (strcmp(name, "libc") == 0) return &sc_libc;
    if (strcmp(name, "fsync") == 0) return &sc_fsync;
    if (strcmp(name, "mixed") == 0) return &sc_mixed;
    return NULL;
}
