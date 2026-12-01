/*
 * nftarget - the program nfprobe looks at on day 1.
 *
 * Every mode has a known answer, so the probe can grade itself:
 *   spin   one worker splits CPU time 70:30 between spin_a and spin_b,
 *          with no calls inside the loops (on QNX the clock is ClockCycles,
 *          an inline instruction, so the ip never leaves the two functions).
 *   libc   two workers fight over a mutex and call write(); tests stack
 *          walks that start inside libc and must reach worker_main.
 *   reply  (QNX only) a client thread MsgSends to a server thread in this
 *          process that holds each reply for 20 ms; the client should be
 *          seen REPLY-blocked on our own pid nearly all the time.
 *   fsync  one worker writes 4 KiB and calls fsync() in a loop; shows which
 *          filesystem server the thread waits on.
 *   sleep  nothing but a sleeping main thread.
 *   contend  two workers that never block, meant to be pinned to one CPU
 *          (on -C n). Exactly one of them is on the CPU at any moment, so
 *          each is RUNNING half the time and READY the other half. Each
 *          keeps storing its number in g_cur, a live record of which one
 *          ran last, and reports its own CPU time when it stops.
 *   contend3  the same with three workers: each is on the CPU a third of
 *          the time.
 *
 * It writes an info file with its pid, thread ids and the address ranges of
 * the functions the probe grades against. Builds on macOS (for the Mac smoke
 * test) and on QNX 8.0 (qcc). Build flags keep the function order and frames:
 *   -O1 -fno-omit-frame-pointer -fno-optimize-sibling-calls
 *   -fno-toplevel-reorder -fno-reorder-functions   (gcc/qcc only)
 */
#define _POSIX_C_SOURCE 200809L
#ifdef __QNXNTO__
#define _QNX_SOURCE
#endif

#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <pthread.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

#ifdef __QNXNTO__
#include <sys/neutrino.h>
#include <sys/syspage.h>
#endif

#define NOINLINE __attribute__((noinline))

static atomic_int g_stop;
static uint64_t g_cyc_per_ms;

/* Spin quanta: 7 ms in spin_a, then 3 ms in spin_b. The 70:30 split is the
 * ground truth the probe's accuracy check grades against. */
#define SPIN_A_MS 7u
#define SPIN_B_MS 3u

static inline uint64_t cyc(void)
{
#ifdef __QNXNTO__
    return ClockCycles();
#else
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * 1000000000ull + (uint64_t)ts.tv_nsec;
#endif
}

static void init_clock(void)
{
#ifdef __QNXNTO__
    g_cyc_per_ms = SYSPAGE_ENTRY(qtime)->cycles_per_sec / 1000u;
#else
    g_cyc_per_ms = 1000000u; /* cyc() is in ns */
#endif
}

/* ---- Functions graded by address range. Keep this order: spin_a, spin_b,
 * libc_work, client_call, fsync_work, worker_main, fn_end_marker. ---- */

static volatile uint64_t g_sink;

/* Which spin function the worker is in right now: 1 = spin_a, 2 = spin_b.
 * The probe reads this through /proc/<pid>/as at the moment it samples the
 * ip. Memory is coherent across CPUs, so it is a live reference that tells
 * a fresh ip from a stale one (probe P5). */
volatile int g_phase;

/* gcc (the SDP's 12.2 and Linux gcc alike) gives a leaf function that needs no
 * stack no frame, even with -fno-omit-frame-pointer and
 * -mno-omit-leaf-frame-pointer. Taking the frame address forces one, so that
 * [rbp+8] inside spin_a and spin_b is the return into worker_main, which is
 * what probe P5 grades. Found on Day 0; see evidence/probes/NOTES.md. */
static void *volatile g_frame;
#define FORCE_FRAME() (g_frame = __builtin_frame_address(0))

NOINLINE void spin_a(uint64_t until)
{
    FORCE_FRAME();
    uint64_t x = g_sink;
    while (cyc() < until) {
        x = x * 6364136223846793005ull + 1442695040888963407ull;
    }
    g_sink = x;
}

NOINLINE void spin_b(uint64_t until)
{
    FORCE_FRAME();
    uint64_t x = g_sink;
    while (cyc() < until) {
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
    }
    g_sink = x;
}

static pthread_mutex_t g_lock = PTHREAD_MUTEX_INITIALIZER;
static int g_devnull = -1;

NOINLINE void libc_work(void)
{
    char buf[64];
    memset(buf, 'x', sizeof buf);
    pthread_mutex_lock(&g_lock);
    for (int i = 0; i < 64; i++) {
        if (write(g_devnull, buf, sizeof buf) < 0) {
            break;
        }
    }
    pthread_mutex_unlock(&g_lock);
}

#ifdef __QNXNTO__
static int g_chid = -1;
static int g_coid = -1;
#endif
static atomic_ulong g_replies;

NOINLINE void client_call(void)
{
#ifdef __QNXNTO__
    char out[16] = "ping", in[16];
    if (MsgSend(g_coid, out, sizeof out, in, sizeof in) == 0) {
        atomic_fetch_add(&g_replies, 1);
    }
#endif
}

static int g_datafd = -1;

NOINLINE void fsync_work(void)
{
    static char page[4096];
    if (pwrite(g_datafd, page, sizeof page, 0) == (ssize_t)sizeof page) {
        fsync(g_datafd);
    }
}

enum role { ROLE_SPIN, ROLE_LIBC, ROLE_CLIENT, ROLE_FSYNC, ROLE_CONTEND };

/* contend mode: the number (1 to 3) of the worker that stored last, which is
 * the worker on the CPU now, or the one just pushed off it. */
volatile int g_cur;
struct worker;
void contend_work(struct worker *w);

struct worker {
    enum role role;
    pthread_t thread;
    atomic_ulong tid;     /* QNX thread id, filled by the thread itself */
    uint64_t cyc_a;       /* ground truth, spin mode */
    uint64_t cyc_b;
    uint64_t cycles;      /* completed spin_a + spin_b rounds */
    uint64_t min_a;       /* shortest single spin_a and spin_b phase: the */
    uint64_t min_b;       /* quanta as coded, free of scheduling delays */
    int id;               /* contend modes: 1, 2 or 3 */
    double cpu_s;         /* contend mode: this thread's CPU time and the */
    double wall_s;        /* wall time it covers, from the thread itself */
};

NOINLINE void *worker_main(void *arg)
{
    struct worker *w = arg;
#ifdef __QNXNTO__
    atomic_store(&w->tid, (unsigned long)pthread_self());
#else
    atomic_store(&w->tid, 1ul);
#endif
    while (!atomic_load(&g_stop)) {
        switch (w->role) {
        case ROLE_SPIN: {
            uint64_t t0 = cyc();
            g_phase = 1;
            spin_a(t0 + SPIN_A_MS * g_cyc_per_ms);
            uint64_t t1 = cyc();
            g_phase = 2;
            spin_b(t1 + SPIN_B_MS * g_cyc_per_ms);
            uint64_t t2 = cyc();
            /* The phase ends are wall-clock deadlines. Time the worker spends
             * off the CPU still counts, and a delay that runs past a deadline
             * is charged in full to the phase it interrupted. So the totals
             * are the true wall-clock split (what a sampler sees), and on a
             * busy machine they drift from 70:30. The minimums do not. */
            w->cyc_a += t1 - t0;
            w->cyc_b += t2 - t1;
            if (w->cycles == 0 || t1 - t0 < w->min_a) {
                w->min_a = t1 - t0;
            }
            if (w->cycles == 0 || t2 - t1 < w->min_b) {
                w->min_b = t2 - t1;
            }
            w->cycles++;
            break;
        }
        case ROLE_LIBC:
            libc_work();
            break;
        case ROLE_CLIENT:
            client_call();
            break;
        case ROLE_FSYNC:
            fsync_work();
            break;
        case ROLE_CONTEND:
            contend_work(w);
            break;
        }
    }
    return NULL;
}

NOINLINE void fn_end_marker(void)
{
    g_sink++;
}

/* ---- end of graded range ---- */

static double ts_s(clockid_t id)
{
    struct timespec ts;
    clock_gettime(id, &ts);
    return (double)ts.tv_sec + (double)ts.tv_nsec / 1e9;
}

/* Runs until the stop flag; returns once. No calls in the loop. */
NOINLINE void contend_work(struct worker *w)
{
    FORCE_FRAME();
    double w0 = ts_s(CLOCK_MONOTONIC), c0 = ts_s(CLOCK_THREAD_CPUTIME_ID);
    uint64_t x = g_sink;
    while (!atomic_load(&g_stop)) {
        g_cur = w->id;
        x = x * 6364136223846793005ull + 1442695040888963407ull;
    }
    g_sink = x;
    w->cpu_s = ts_s(CLOCK_THREAD_CPUTIME_ID) - c0;
    w->wall_s = ts_s(CLOCK_MONOTONIC) - w0;
}

#ifdef __QNXNTO__
static void *server_main(void *arg)
{
    (void)arg;
    char msg[16];
    const struct timespec hold = { 0, 20 * 1000 * 1000 }; /* 20 ms per reply */
    for (;;) {
        int rcvid = MsgReceive(g_chid, msg, sizeof msg, NULL);
        if (rcvid <= 0) {
            continue;
        }
        nanosleep(&hold, NULL);
        MsgReply(rcvid, EOK, msg, sizeof msg);
    }
    return NULL;
}
#endif

static void on_signal(int sig)
{
    (void)sig;
    atomic_store(&g_stop, 1);
}

static void usage(void)
{
    fprintf(stderr,
            "usage: nftarget spin|libc|reply|fsync|sleep|contend|contend3 [-t secs] [-o infofile] [-f datafile]\n"
            "  -t secs     run time; 0 means until SIGINT/SIGTERM (default 0)\n"
            "  -o file     write pid, thread ids and function ranges here\n"
            "  -f file     data file for fsync mode (default /tmp/nftarget.dat)\n");
}

#define FADDR(f) ((uintptr_t)(f))
#define RANGE(f, next) fprintf(fp, "range %s 0x%" PRIxPTR " 0x%" PRIxPTR "\n", #f, \
                               FADDR(f), FADDR(next))

static int write_info(const char *path, const char *mode, struct worker *ws, int nw)
{
    FILE *fp = fopen(path, "w");
    if (fp == NULL) {
        perror("nftarget: info file");
        return -1;
    }
    fprintf(fp, "pid %ld\nmode %s\n", (long)getpid(), mode);
    for (int i = 0; i < nw; i++) {
        fprintf(fp, "thread %lu %d\n", atomic_load(&ws[i].tid), (int)ws[i].role);
    }
    RANGE(spin_a, spin_b);
    RANGE(spin_b, libc_work);
    RANGE(libc_work, client_call);
    RANGE(client_call, fsync_work);
    RANGE(fsync_work, worker_main);
    RANGE(worker_main, fn_end_marker);
    fprintf(fp, "var g_phase 0x%" PRIxPTR "\n", (uintptr_t)&g_phase);
    fprintf(fp, "var g_cur 0x%" PRIxPTR "\n", (uintptr_t)&g_cur);
    int ordered = FADDR(spin_a) < FADDR(spin_b) && FADDR(spin_b) < FADDR(libc_work) &&
                  FADDR(libc_work) < FADDR(client_call) &&
                  FADDR(client_call) < FADDR(fsync_work) &&
                  FADDR(fsync_work) < FADDR(worker_main) &&
                  FADDR(worker_main) < FADDR(fn_end_marker);
    fprintf(fp, "ranges_ordered %d\n", ordered);
    fclose(fp);
    return 0;
}

int main(int argc, char **argv)
{
    if (argc < 2) {
        usage();
        return 2;
    }
    const char *mode = argv[1];
    double secs = 0;
    const char *info = NULL;
    const char *datapath = "/tmp/nftarget.dat";
    for (int i = 2; i < argc; i++) {
        if (strcmp(argv[i], "-t") == 0 && i + 1 < argc) {
            secs = atof(argv[++i]);
        } else if (strcmp(argv[i], "-o") == 0 && i + 1 < argc) {
            info = argv[++i];
        } else if (strcmp(argv[i], "-f") == 0 && i + 1 < argc) {
            datapath = argv[++i];
        } else {
            usage();
            return 2;
        }
    }

    init_clock();
    signal(SIGINT, on_signal);
    signal(SIGTERM, on_signal);

    struct worker ws[3];
    memset(ws, 0, sizeof ws);
    int nw = 0;
    if (strcmp(mode, "spin") == 0) {
        ws[nw++].role = ROLE_SPIN;
    } else if (strcmp(mode, "contend") == 0 || strcmp(mode, "contend3") == 0) {
        int n = strcmp(mode, "contend") == 0 ? 2 : 3;
        for (int k = 1; k <= n; k++) {
            ws[nw].id = k;
            ws[nw++].role = ROLE_CONTEND;
        }
    } else if (strcmp(mode, "libc") == 0) {
        g_devnull = open("/dev/null", O_WRONLY);
        ws[nw++].role = ROLE_LIBC;
        ws[nw++].role = ROLE_LIBC;
    } else if (strcmp(mode, "reply") == 0) {
#ifdef __QNXNTO__
        g_chid = ChannelCreate(0);
        g_coid = ConnectAttach(0, getpid(), g_chid, _NTO_SIDE_CHANNEL, 0);
        if (g_chid < 0 || g_coid < 0) {
            perror("nftarget: channel");
            return 1;
        }
        pthread_t srv;
        pthread_create(&srv, NULL, server_main, NULL);
        pthread_detach(srv);
        ws[nw++].role = ROLE_CLIENT;
#else
        fprintf(stderr, "nftarget: reply mode needs QNX message passing\n");
        return 2;
#endif
    } else if (strcmp(mode, "fsync") == 0) {
        /* The default path is a fixed name in /tmp, so refuse to follow a
         * symlink planted there and keep the file private. */
        int oflags = O_WRONLY | O_CREAT;
#ifdef O_NOFOLLOW
        oflags |= O_NOFOLLOW;
#endif
        g_datafd = open(datapath, oflags, 0600);
        if (g_datafd < 0) {
            perror("nftarget: data file");
            return 1;
        }
        ws[nw++].role = ROLE_FSYNC;
    } else if (strcmp(mode, "sleep") != 0) {
        usage();
        return 2;
    }

    for (int i = 0; i < nw; i++) {
        if (pthread_create(&ws[i].thread, NULL, worker_main, &ws[i]) != 0) {
            fprintf(stderr, "nftarget: pthread_create failed\n");
            return 1;
        }
    }
    /* Wait until every worker has published its tid. */
    for (int i = 0; i < nw; i++) {
        while (atomic_load(&ws[i].tid) == 0) {
            const struct timespec d = { 0, 1000 * 1000 };
            nanosleep(&d, NULL);
        }
    }
    if (info != NULL && write_info(info, mode, ws, nw) != 0) {
        return 1;
    }
    printf("nftarget: pid %ld mode %s\n", (long)getpid(), mode);
    fflush(stdout);

    struct timespec start;
    clock_gettime(CLOCK_MONOTONIC, &start);
    while (!atomic_load(&g_stop)) {
        const struct timespec d = { 0, 10 * 1000 * 1000 };
        nanosleep(&d, NULL);
        if (secs > 0) {
            struct timespec now;
            clock_gettime(CLOCK_MONOTONIC, &now);
            double el = (double)(now.tv_sec - start.tv_sec) +
                        (double)(now.tv_nsec - start.tv_nsec) / 1e9;
            if (el >= secs) {
                atomic_store(&g_stop, 1);
            }
        }
    }
    for (int i = 0; i < nw; i++) {
        pthread_join(ws[i].thread, NULL);
    }

    if (strcmp(mode, "spin") == 0) {
        double a = (double)ws[0].cyc_a, b = (double)ws[0].cyc_b;
        printf("truth spin_a_ms %.1f spin_b_ms %.1f share_a %.4f"
               " cycles %" PRIu64 " min_a_ms %.3f min_b_ms %.3f\n",
               a / (double)g_cyc_per_ms, b / (double)g_cyc_per_ms,
               (a + b) > 0 ? a / (a + b) : 0.0, ws[0].cycles,
               (double)ws[0].min_a / (double)g_cyc_per_ms,
               (double)ws[0].min_b / (double)g_cyc_per_ms);
    } else if (strcmp(mode, "reply") == 0) {
        printf("truth replies %lu\n", atomic_load(&g_replies));
    } else if (strcmp(mode, "contend") == 0) {
        /* Shares from the kernel's per-thread CPU clock: the part of each
         * worker's life it spent on the CPU. The rest it spent READY. */
        double r1 = ws[0].wall_s > 0 ? ws[0].cpu_s / ws[0].wall_s : 0.0;
        double r2 = ws[1].wall_s > 0 ? ws[1].cpu_s / ws[1].wall_s : 0.0;
        printf("truth contend running_1 %.4f running_2 %.4f running_both %.4f ready_both %.4f\n",
               r1, r2, (r1 + r2) / 2.0, 1.0 - (r1 + r2) / 2.0);
    } else if (strcmp(mode, "contend3") == 0) {
        double r[3], sum = 0.0;
        for (int i = 0; i < 3; i++) {
            r[i] = ws[i].wall_s > 0 ? ws[i].cpu_s / ws[i].wall_s : 0.0;
            sum += r[i];
        }
        printf("truth contend3 running_1 %.4f running_2 %.4f running_3 %.4f running_all %.4f ready_all %.4f\n",
               r[0], r[1], r[2], sum / 3.0, 1.0 - sum / 3.0);
    }
    fn_end_marker();
    return 0;
}
