/* Simulated target for Mac tests (frozen contract, 2026-11-28).
 *
 * A scripted fake process behind nfl_backend: threads that cycle through
 * phases (state, ip, return addresses), a synthetic stack per thread with a
 * real frame-pointer chain in fake memory, executable mappings, servers, and
 * a virtual clock that only moves in sleep_until and by the per-sample cost.
 * Everything is deterministic.
 *
 * The NFL_SIM_* addresses below are also read by the host tests
 * (tests/host/helpers), which build matching ELF files so the whole pipeline
 * can be checked on the Mac. Change them on both sides or not at all.
 */
#ifndef NFL_SIM_H
#define NFL_SIM_H

#include <stdint.h>

#include "nfl_backend.h"

/* The fake process. */
#define NFL_SIM_PID 4242u

/* Main executable: not PIE, one text mapping at its link address. The ELF
 * the host builds has PT_LOAD p_vaddr 0x400000, p_offset 0. */
#define NFL_SIM_EXE_PATH "/sim/bin/nftarget"
#define NFL_SIM_EXE_VADDR 0x400000ull
#define NFL_SIM_EXE_SIZE 0x10000ull
#define NFL_SIM_EXE_OFFSET 0x0ull
#define NFL_SIM_EXE_BUILD_ID "1111111111111111111111111111111111111111"

/* libc: PIE, loaded at 0x7f0000000000; its text mapping starts one page in.
 * The ELF the host builds has PT_LOAD p_vaddr 0x1000, p_offset 0x1000, so an
 * address a maps to ELF address a - 0x7f0000000000. */
#define NFL_SIM_LIBC_PATH "/sim/lib/libc.so.6"
#define NFL_SIM_LIBC_LOAD 0x7f0000000000ull
#define NFL_SIM_LIBC_VADDR 0x7f0000001000ull
#define NFL_SIM_LIBC_SIZE 0xf000ull
#define NFL_SIM_LIBC_OFFSET 0x1000ull
#define NFL_SIM_LIBC_BUILD_ID "2222222222222222222222222222222222222222"

/* The filesystem server the fsync scenario waits on. */
#define NFL_SIM_FS_PID 7
#define NFL_SIM_FS_NAME "fs-sim"

/* Every function is NFL_SIM_FN_SIZE bytes long. Executable functions are at
 * their absolute addresses; libc functions are absolute runtime addresses
 * (ELF address + NFL_SIM_LIBC_LOAD). */
#define NFL_SIM_FN_SIZE 0x100ull
#define NFL_SIM_FN__START 0x401000ull
#define NFL_SIM_FN_MAIN 0x401100ull
#define NFL_SIM_FN_WORKER_MAIN 0x401200ull
#define NFL_SIM_FN_SPIN_A 0x401300ull
#define NFL_SIM_FN_SPIN_B 0x401400ull
#define NFL_SIM_FN_CLIENT_CALL 0x401500ull
#define NFL_SIM_FN_LIBC_WORK 0x401600ull
#define NFL_SIM_FN_FSYNC_WORK 0x401700ull
#define NFL_SIM_FN_SERVER_MAIN 0x401800ull
#define NFL_SIM_LIBC_THREAD_START 0x7f0000001000ull
#define NFL_SIM_LIBC_MSGSEND 0x7f0000001100ull
#define NFL_SIM_LIBC_MSGRECEIVE 0x7f0000001200ull
#define NFL_SIM_LIBC_MUTEX_LOCK 0x7f0000001300ull
#define NFL_SIM_LIBC_WRITE 0x7f0000001400ull
#define NFL_SIM_LIBC_FSYNC 0x7f0000001500ull
#define NFL_SIM_LIBC_PTHREAD_JOIN 0x7f0000001600ull

/* Symbol names the host ELF fixtures use, in the order above. */
#define NFL_SIM_EXE_SYMBOLS "_start main worker_main spin_a spin_b client_call libc_work fsync_work server_main"
#define NFL_SIM_LIBC_SYMBOLS "__sim_thread_start MsgSend MsgReceive pthread_mutex_lock write fsync pthread_join"

#define NFL_SIM_MAX_RET 8

typedef struct nfl_sim_phase {
    uint64_t dur_ns;    /* time spent in this phase before the next one */
    uint8_t state;      /* NFL_ST_* */
    uint64_t ip;
    uint8_t nret;       /* return addresses in ret, innermost first */
    uint64_t ret[NFL_SIM_MAX_RET];
    int32_t blocked_pid; /* -1 unless SEND or REPLY */
    uint32_t ts_flags;  /* NFL_TS_* reported by thread_next */
    int frameless_leaf; /* ret[0] sits at [sp] and fp points at the frame
                           holding ret[1], like a libc stub without a frame */
} nfl_sim_phase;

typedef struct nfl_sim_thread {
    uint32_t tid;
    const char *name;
    uint8_t priority;
    const nfl_sim_phase *phases; /* cycled forever, starting at t = 0 */
    int nphases;
} nfl_sim_thread;

typedef struct nfl_sim_server {
    int32_t pid;
    const char *name;
} nfl_sim_server;

typedef struct nfl_sim_script {
    uint32_t pid;
    const nfl_sim_thread *threads;
    int nthreads;
    const nfl_map *maps;
    int nmaps;
    const nfl_sim_server *servers;
    int nservers;
    uint64_t exit_after_ns;      /* target "exits" at this virtual time; 0 = never */
    uint64_t cost_per_sample_ns; /* virtual time each read of one thread costs */
} nfl_sim_script;

typedef struct nfl_sim nfl_sim;

/* Built-in scenarios: "spin" (70:30 spin_a/spin_b worker plus a JOIN-blocked
 * main), "reply" (client REPLY-blocked on a server thread in its own
 * process), "libc" (two threads sharing a mutex around a frameless write),
 * "fsync" (REPLY-blocked on NFL_SIM_FS_PID), "mixed" (2 threads, RUNNING,
 * REPLY and MUTEX, both modules). NULL for an unknown name. */
const nfl_sim_script *nfl_sim_scenario(const char *name);

nfl_sim *nfl_sim_new(const nfl_sim_script *script); /* NULL on allocation failure */
void nfl_sim_free(nfl_sim *sim);
nfl_backend nfl_sim_backend(nfl_sim *sim);

/* Phase index of thread i at virtual time t (ground truth for tests). */
int nfl_sim_phase_at(const nfl_sim_script *script, int thread_index, uint64_t t_ns);

/* Counters for tests. */
uint64_t nfl_sim_holds(const nfl_sim *sim);
uint64_t nfl_sim_stack_reads(const nfl_sim *sim);

#endif /* NFL_SIM_H */
