/*
 * nfprobe - ntoflame's QNX probes, run on the QNX 8.0 x86_64 guest.
 *
 * It answers, with numbers, the questions that decide whether ntoflame's
 * design works (see docs/qnx-probes.md for each pass/fail rule):
 *
 *   basic   P1 TIDSTATUS walks every thread of a running process
 *           P2 CURTHREAD + GETGREG give rip/rsp/rbp without stopping it
 *           P3 pread of /proc/<pid>/as at rbp gives a valid saved frame
 *           P4 MAPINFO + MAPDEBUG give the module paths and the PIE base
 *   stale   P5 is the ip of a thread running on another CPU live or stale?
 *              graded against nftarget's live g_phase variable, in three
 *              variants: no hold, per-thread hold, and (rerun pinned) 1 CPU
 *   walk    P6 frame-pointer walks out of libc reach worker_main?
 *           P8 the same walks through libunwind-nto   (built with HAVE_LIBUNWIND)
 *           P9 the same walks through libbacktrace    (built with HAVE_LIBBACKTRACE)
 *   server  P10 REPLY/SEND samples name the server pid and its executable
 *   cost    P7 cycles per procfs operation (INTERNAL: never published, see
 *              docs/design.md "Rules": we do not publish QNX performance data)
 *
 * Usage: nfprobe <basic|stale|walk|server|cost> -i infofile [options]
 *        nfprobe basic -p pid            (any process, no grading)
 * Every verdict line starts with "RESULT Pn PASS|FAIL|INFO" so the runbook
 * can grep them.
 *
 * QNX APIs used (docs URLs in docs/design.md, section "QNX API reference"):
 *   devctl, DCMD_PROC_TIDSTATUS, DCMD_PROC_CURTHREAD, DCMD_PROC_GETGREG,
 *   DCMD_PROC_MAPINFO, DCMD_PROC_MAPDEBUG, DCMD_PROC_MAPDEBUG_BASE,
 *   DCMD_PROC_THREADCTL (_NTO_TCTL_ONE_THREAD_HOLD / _CONT),
 *   procfs_status (debug_thread_t), procfs_greg, procfs_mapinfo,
 *   procfs_debuginfo, procfs_threadctl, /proc/<pid>/ctl, /proc/<pid>/as,
 *   /proc/<pid>/exefile, ClockCycles, SYSPAGE_ENTRY(qtime).
 */
#ifndef __QNXNTO__
#error "nfprobe runs on QNX only; build it with qcc (make qnx)"
#endif
#if !defined(__X86_64__) && !defined(__x86_64__)
#error "nfprobe reads x86_64 registers; the hackathon guest is x86_64"
#endif

#define _QNX_SOURCE
#include <devctl.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <limits.h>
#include <pthread.h>
#include <sched.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/debug.h>
#include <sys/mman.h>
#include <sys/neutrino.h>
#include <sys/procfs.h>
#include <sys/states.h>
#include <sys/syspage.h>

#ifdef HAVE_LIBUNWIND
#include <libunwind.h>
#include <libunwind-nto.h>
#endif
#ifdef HAVE_LIBBACKTRACE
#include <backtrace.h>
#endif

#define MAX_FRAMES 64
#define MAX_MAPS 512
#define MAX_THREADS 64
#define MAX_RANGES 16
#define STACK_WINDOW (64 * 1024) /* bytes read from sp upward per walk */

/* ------------------------------------------------------------------ */
/* Target description (nftarget's info file)                          */

struct range {
    char name[32];
    uint64_t lo, hi;
};

struct info {
    pid_t pid;
    char mode[16];
    int nthreads;
    pthread_t tids[MAX_THREADS];
    int roles[MAX_THREADS];
    int nranges;
    struct range ranges[MAX_RANGES];
    uint64_t phase_addr;
    uint64_t cur_addr;
    int ranges_ordered;
};

static int load_info(const char *path, struct info *in)
{
    FILE *fp = fopen(path, "r");
    if (fp == NULL) {
        fprintf(stderr, "nfprobe: cannot open info file %s: %s\n", path, strerror(errno));
        return -1;
    }
    char line[256];
    while (fgets(line, sizeof line, fp) != NULL) {
        long pid;
        unsigned long tid;
        int role;
        char name[32];
        uint64_t lo, hi;
        if (sscanf(line, "pid %ld", &pid) == 1) {
            in->pid = (pid_t)pid;
        } else if (sscanf(line, "mode %15s", in->mode) == 1) {
            /* stored */
        } else if (sscanf(line, "thread %lu %d", &tid, &role) == 2 && in->nthreads < MAX_THREADS) {
            in->tids[in->nthreads] = (pthread_t)tid;
            in->roles[in->nthreads++] = role;
        } else if (sscanf(line, "range %31s %" SCNx64 " %" SCNx64, name, &lo, &hi) == 3 &&
                   in->nranges < MAX_RANGES) {
            struct range *r = &in->ranges[in->nranges++];
            snprintf(r->name, sizeof r->name, "%s", name);
            r->lo = lo;
            r->hi = hi;
        } else if (sscanf(line, "var g_phase %" SCNx64, &lo) == 1) {
            in->phase_addr = lo;
        } else if (sscanf(line, "var g_cur %" SCNx64, &lo) == 1) {
            in->cur_addr = lo;
        } else if (sscanf(line, "ranges_ordered %d", &role) == 1) {
            in->ranges_ordered = role;
        }
    }
    fclose(fp);
    if (in->pid <= 0) {
        fprintf(stderr, "nfprobe: info file has no pid line\n");
        return -1;
    }
    return 0;
}

static const struct range *find_range(const struct info *in, const char *name)
{
    for (int i = 0; i < in->nranges; i++) {
        if (strcmp(in->ranges[i].name, name) == 0) {
            return &in->ranges[i];
        }
    }
    return NULL;
}

static int in_range(const struct range *r, uint64_t a)
{
    return r != NULL && a >= r->lo && a < r->hi;
}

/* ------------------------------------------------------------------ */
/* procfs access                                                      */

struct proc {
    pid_t pid;
    int ctl;          /* /proc/<pid>/ctl */
    int as;           /* /proc/<pid>/as  */
    int writable;     /* ctl opened O_RDWR: hold/cont available */
    int nmaps;
    procfs_mapinfo maps[MAX_MAPS];
};

/* -w 0: open ctl read-only, so the one write open QNX allows per process is
 * left for a library that wants it (libunwind-nto and libbacktrace both open
 * /proc/<pid>/as for writing; see evidence/probes/NOTES.md, P8 and P9). */
static int g_want_write = 1;

/* Why a library walk could not start: the step that failed and its errno,
 * counted, so "0 stacks" comes with a reason. */
static struct {
    int n;
    const char *step;
    int err;
} g_libfail;

__attribute__((unused)) static void lib_fail(const char *step)
{
    if (g_libfail.n++ == 0) {
        g_libfail.step = step;
        g_libfail.err = errno;
    }
}

static int proc_open(struct proc *p, pid_t pid)
{
    char path[64];
    memset(p, 0, sizeof *p);
    p->pid = pid;
    snprintf(path, sizeof path, "/proc/%d/ctl", (int)pid);
    /* O_RDWR is needed for THREADCTL hold. Only one process may hold a
     * process's ctl open for writing, so a debugger attached makes this fail;
     * fall back to read-only and report that hold is unavailable. */
    p->ctl = g_want_write ? open(path, O_RDWR | O_CLOEXEC) : -1;
    p->writable = p->ctl >= 0;
    if (p->ctl < 0) {
        p->ctl = open(path, O_RDONLY | O_CLOEXEC);
    }
    if (p->ctl < 0) {
        fprintf(stderr, "nfprobe: open %s: %s (run as root, or as the target's user)\n", path,
                strerror(errno));
        return -1;
    }
    snprintf(path, sizeof path, "/proc/%d/as", (int)pid);
    p->as = open(path, O_RDONLY | O_CLOEXEC);
    if (p->as < 0) {
        fprintf(stderr, "nfprobe: open %s: %s\n", path, strerror(errno));
        return -1;
    }
    return 0;
}

/* devctl() returns EOK or an errno value; it does not set errno. */
static int tidstatus(struct proc *p, pthread_t tid, procfs_status *st)
{
    memset(st, 0, sizeof *st);
    st->tid = tid;
    return devctl(p->ctl, DCMD_PROC_TIDSTATUS, st, sizeof *st, NULL);
}

static int get_regs(struct proc *p, pthread_t tid, uint64_t *rip, uint64_t *rsp, uint64_t *rbp)
{
    int err = devctl(p->ctl, DCMD_PROC_CURTHREAD, &tid, sizeof tid, NULL);
    if (err != EOK) {
        return err;
    }
    procfs_greg greg;
    int size = 0;
    memset(&greg, 0, sizeof greg);
    err = devctl(p->ctl, DCMD_PROC_GETGREG, &greg, sizeof greg, &size);
    if (err != EOK) {
        return err;
    }
    *rip = greg.x86_64.rip;
    *rsp = greg.x86_64.rsp;
    *rbp = greg.x86_64.rbp;
    return EOK;
}

static int thread_ctl(struct proc *p, pthread_t tid, int cmd)
{
    procfs_threadctl tctl;
    memset(&tctl, 0, sizeof tctl);
    tctl.cmd = cmd;
    tctl.tid = tid;
    memcpy(tctl.data, &tid, sizeof tid); /* same as libunwind's src/nto/unw_nto_create.c */
    return devctl(p->ctl, DCMD_PROC_THREADCTL, &tctl, sizeof tctl, NULL);
}

static int hold(struct proc *p, pthread_t tid)
{
    return thread_ctl(p, tid, _NTO_TCTL_ONE_THREAD_HOLD);
}

static int cont(struct proc *p, pthread_t tid)
{
    return thread_ctl(p, tid, _NTO_TCTL_ONE_THREAD_CONT);
}

static int load_maps(struct proc *p)
{
    int n = 0;
    int err = devctl(p->ctl, DCMD_PROC_MAPINFO, NULL, 0, &n);
    if (err != EOK) {
        return err;
    }
    if (n > MAX_MAPS) {
        n = MAX_MAPS;
    }
    err = devctl(p->ctl, DCMD_PROC_MAPINFO, p->maps, sizeof(procfs_mapinfo) * (size_t)n, &n);
    if (err != EOK) {
        return err;
    }
    p->nmaps = n < MAX_MAPS ? n : MAX_MAPS;
    return EOK;
}

static int map_path(struct proc *p, uint64_t vaddr, char *out, size_t outlen)
{
    struct {
        procfs_debuginfo info;
        char buf[PATH_MAX];
    } map;
    memset(&map, 0, sizeof map);
    map.info.vaddr = vaddr;
    int err = devctl(p->ctl, DCMD_PROC_MAPDEBUG, &map, sizeof map, NULL);
    if (err == EOK) {
        snprintf(out, outlen, "%s", map.info.path);
    }
    return err;
}

static int is_exec(const struct proc *p, uint64_t a)
{
    for (int i = 0; i < p->nmaps; i++) {
        const procfs_mapinfo *m = &p->maps[i];
        if ((m->flags & PROT_EXEC) && a >= m->vaddr && a < m->vaddr + m->size) {
            return 1;
        }
    }
    return 0;
}

static ssize_t read_mem(struct proc *p, uint64_t addr, void *buf, size_t len)
{
    return pread(p->as, buf, len, (off_t)addr);
}

/* ------------------------------------------------------------------ */
/* Frame-pointer walk over one stack snapshot                         */

struct walk {
    int n;
    uint64_t frames[MAX_FRAMES];
    int bridged;
};

static uint8_t g_stack[STACK_WINDOW];

/* frames[0] = ip; then the return address of each saved frame. On x86_64
 * with frame pointers: [rbp] = caller's rbp, [rbp+8] = return address. */
static void fp_walk(struct proc *p, const procfs_status *st, uint64_t ip, uint64_t sp,
                    uint64_t rbp, int bridge, struct walk *w)
{
    memset(w, 0, sizeof *w);
    w->frames[w->n++] = ip;
    size_t len = STACK_WINDOW;
    uint64_t top = st->stkbase + st->stksize;
    if (st->stkbase != 0 && top > sp && top - sp < len) {
        len = (size_t)(top - sp);
    }
    ssize_t got = read_mem(p, sp, g_stack, len);
    while (got < 0 && len > 4096) { /* a guard page in the window: shrink and retry */
        len /= 2;
        got = read_mem(p, sp, g_stack, len);
    }
    if (got < 16) {
        return;
    }
    uint64_t lo = sp, hi = sp + (uint64_t)got;
#define LOAD(a) (*(const uint64_t *)(const void *)&g_stack[(a) - lo])
    if (bridge && got >= 8) {
        /* A leaf without its own frame (a libc stub, or a function before its
         * prologue ran) keeps its return address at [sp]. */
        uint64_t ret = LOAD(sp);
        if (is_exec(p, ret) && ret != ip) {
            w->frames[w->n++] = ret;
            w->bridged = 1;
        }
    }
    while (w->n < MAX_FRAMES) {
        if (rbp < lo || rbp + 16 > hi || (rbp & 7u) != 0) {
            break;
        }
        uint64_t next = LOAD(rbp);
        uint64_t ret = LOAD(rbp + 8);
        if (!is_exec(p, ret)) {
            break;
        }
        if (!(w->bridged && w->n == 2 && w->frames[1] == ret)) {
            w->frames[w->n++] = ret;
        }
        if (next <= rbp) {
            break;
        }
        rbp = next;
    }
#undef LOAD
}

/* ------------------------------------------------------------------ */
/* Helpers                                                            */

static uint64_t g_cps; /* ClockCycles per second */

static double cyc_us(uint64_t c)
{
    return (double)c * 1e6 / (double)g_cps;
}

static const char *state_name(int s)
{
    switch (s) {
    case STATE_DEAD: return "DEAD";
    case STATE_RUNNING: return "RUNNING";
    case STATE_READY: return "READY";
    case STATE_STOPPED: return "STOPPED";
    case STATE_SEND: return "SEND";
    case STATE_RECEIVE: return "RECEIVE";
    case STATE_REPLY: return "REPLY";
    case STATE_WAITPAGE: return "WAITPAGE";
    case STATE_SIGSUSPEND: return "SIGSUSPEND";
    case STATE_SIGWAITINFO: return "SIGWAITINFO";
    case STATE_NANOSLEEP: return "NANOSLEEP";
    case STATE_MUTEX: return "MUTEX";
    case STATE_CONDVAR: return "CONDVAR";
    case STATE_JOIN: return "JOIN";
    case STATE_INTR: return "INTR";
    case STATE_SEM: return "SEM";
    case STATE_MQ_SEND: return "MQ_SEND";
    case STATE_MQ_RECEIVE: return "MQ_RECEIVE";
    case STATE_RWLOCK_READ: return "RWLOCK_READ";
    case STATE_RWLOCK_WRITE: return "RWLOCK_WRITE";
    case STATE_BARRIER: return "BARRIER";
    default: return "OTHER";
    }
}

static void exe_name(pid_t pid, char *out, size_t outlen)
{
    char path[64];
    snprintf(path, sizeof path, "/proc/%d/exefile", (int)pid);
    int fd = open(path, O_RDONLY);
    ssize_t n = fd >= 0 ? read(fd, out, outlen - 1) : -1;
    if (fd >= 0) {
        close(fd);
    }
    if (n <= 0) {
        snprintf(out, outlen, "pid %d", (int)pid);
        return;
    }
    out[n] = '\0';
    char *nl = strchr(out, '\n');
    if (nl != NULL) {
        *nl = '\0';
    }
}

static void sleep_until(struct timespec *next, long period_ns)
{
    next->tv_nsec += period_ns;
    while (next->tv_nsec >= 1000000000L) {
        next->tv_nsec -= 1000000000L;
        next->tv_sec++;
    }
    clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, next, NULL);
}

static FILE *g_csv;
static int g_failures;

static void verdict(const char *probe, int pass, const char *fmt, ...)
    __attribute__((format(printf, 3, 4)));

static void verdict(const char *probe, int pass, const char *fmt, ...)
{
    va_list ap;
    printf("RESULT %s %s ", probe, pass > 0 ? "PASS" : pass == 0 ? "FAIL" : "INFO");
    va_start(ap, fmt);
    vprintf(fmt, ap);
    va_end(ap);
    printf("\n");
    if (pass == 0) {
        g_failures++;
    }
}

/* ------------------------------------------------------------------ */
/* basic: P1-P4                                                       */

static void cmd_basic(struct proc *p, const struct info *in, int graded)
{
    /* P1: thread iteration with the "next higher tid" rule. */
    procfs_status st;
    int nthreads = 0, named_ok = 0, ipinval = 0;
    pthread_t tids[MAX_THREADS];
    procfs_status sts[MAX_THREADS];
    for (pthread_t tid = 1; nthreads < MAX_THREADS; tid = st.tid + 1) {
        int err = tidstatus(p, tid, &st);
        if (err == ESRCH) {
            break;
        }
        if (err != EOK) {
            verdict("P1", 0, "devctl(DCMD_PROC_TIDSTATUS) err=%d (%s)", err, strerror(err));
            return;
        }
        tids[nthreads] = st.tid;
        sts[nthreads++] = st;
        if (st.flags & _DEBUG_FLAG_IPINVAL) {
            ipinval++;
        }
        printf("  thread tid=%d state=%s prio=%u last_cpu=%u ip=0x%" PRIx64 " sp=0x%" PRIx64
               " stkbase=0x%" PRIx64 " stksize=%u flags=0x%x blocked.pid=%d\n",
               (int)st.tid, state_name(st.state), st.priority, st.last_cpu, (uint64_t)st.ip,
               (uint64_t)st.sp, (uint64_t)st.stkbase, (unsigned)st.stksize, (unsigned)st.flags,
               (st.state == STATE_SEND || st.state == STATE_REPLY) ? (int)st.blocked.connect.pid : -1);
    }
    if (graded) {
        for (int i = 0; i < in->nthreads; i++) {
            for (int j = 0; j < nthreads; j++) {
                if (tids[j] == in->tids[i]) {
                    named_ok++;
                }
            }
        }
    }
    verdict("P1", nthreads > 0 && (!graded || named_ok == in->nthreads),
            "threads=%d info_threads_found=%d/%d ipinval=%d", nthreads, named_ok,
            graded ? in->nthreads : 0, ipinval);

    /* P2: registers without stopping the process. */
    int regs_ok = 0, rip_match = 0, rsp_match = 0;
    uint64_t rbps[MAX_THREADS];
    for (int i = 0; i < nthreads; i++) {
        uint64_t rip = 0, rsp = 0, rbp = 0;
        int err = get_regs(p, tids[i], &rip, &rsp, &rbp);
        rbps[i] = 0;
        if (err != EOK) {
            printf("  tid=%d GETGREG err=%d (%s)\n", (int)tids[i], err, strerror(err));
            continue;
        }
        regs_ok++;
        rbps[i] = rbp;
        rip_match += rip == (uint64_t)sts[i].ip;
        rsp_match += rsp == (uint64_t)sts[i].sp;
        printf("  tid=%d rip=0x%" PRIx64 " rsp=0x%" PRIx64 " rbp=0x%" PRIx64 " (state %s)\n",
               (int)tids[i], rip, rsp, rbp, state_name(sts[i].state));
    }
    verdict("P2", regs_ok == nthreads && nthreads > 0,
            "getgreg_ok=%d/%d rip_eq_tidstatus=%d rsp_eq_tidstatus=%d (running threads may differ)",
            regs_ok, nthreads, rip_match, rsp_match);

    /* P3/P4 need the map. */
    int err = load_maps(p);
    if (err != EOK) {
        verdict("P4", 0, "devctl(DCMD_PROC_MAPINFO) err=%d (%s)", err, strerror(err));
        return;
    }

    /* P3: one saved frame at rbp, return address inside an executable map. */
    int frames_ok = 0, tried = 0;
    for (int i = 0; i < nthreads; i++) {
        if (rbps[i] == 0) {
            continue;
        }
        uint64_t frame[2];
        tried++;
        if (read_mem(p, rbps[i], frame, sizeof frame) == (ssize_t)sizeof frame &&
            is_exec(p, frame[1])) {
            frames_ok++;
            printf("  tid=%d [rbp]=0x%" PRIx64 " [rbp+8]=0x%" PRIx64 " (return address in text)\n",
                   (int)tids[i], frame[0], frame[1]);
        }
    }
    verdict("P3", tried > 0 && frames_ok > 0, "valid_saved_frames=%d/%d", frames_ok, tried);

    /* P4: executable mappings, their paths, and where the graded function lives. */
    int exec_maps = 0, paths = 0;
    char path[PATH_MAX];
    const struct range *ra = graded ? find_range(in, "spin_a") : NULL;
    int located = 0;
    for (int i = 0; i < p->nmaps; i++) {
        const procfs_mapinfo *m = &p->maps[i];
        if (!(m->flags & PROT_EXEC)) {
            continue;
        }
        exec_maps++;
        path[0] = '\0';
        if (map_path(p, m->vaddr, path, sizeof path) == EOK && path[0] != '\0') {
            paths++;
        }
        printf("  map vaddr=0x%" PRIx64 " size=0x%" PRIx64 " off=0x%" PRIx64 " flags=0x%x %s\n",
               (uint64_t)m->vaddr, (uint64_t)m->size, (uint64_t)m->offset, (unsigned)m->flags,
               path);
        if (ra != NULL && ra->lo >= m->vaddr && ra->lo < m->vaddr + m->size) {
            /* File offset of the code = addr - vaddr + segment file offset.
             * For a PIE the load bias is vaddr - offset (text is usually at
             * file offset 0); the host check runs addr2line on (addr - bias). */
            uint64_t bias = (uint64_t)m->vaddr - (uint64_t)m->offset;
            printf("  CHECK on host: ntox86_64-addr2line -f -e nftarget 0x%" PRIx64
                   "   (expect: spin_a)\n", ra->lo - bias);
            located = 1;
        }
    }
    struct {
        procfs_debuginfo info;
        char buf[PATH_MAX];
    } base;
    memset(&base, 0, sizeof base);
    err = devctl(p->ctl, DCMD_PROC_MAPDEBUG_BASE, &base, sizeof base, NULL);
    if (err == EOK) {
        printf("  MAPDEBUG_BASE vaddr=0x%" PRIx64 " path=%s\n", (uint64_t)base.info.vaddr,
               base.info.path);
    } else {
        printf("  MAPDEBUG_BASE err=%d (%s)\n", err, strerror(err));
    }
    verdict("P4", exec_maps > 0 && paths > 0 && (!graded || located),
            "exec_maps=%d with_path=%d target_text_located=%d base_ok=%d", exec_maps, paths,
            located, err == EOK);
}

/* ------------------------------------------------------------------ */
/* stale: P5                                                          */

/* The THREADCTL page does not say the hold has taken effect when devctl
 * returns. If the hold reaches another CPU asynchronously, reads made right
 * after it race the stop. Poll TIDSTATUS until the thread leaves RUNNING.
 * Cap: 200 us, about 10% of a 499 Hz period, so a hold that never lands
 * costs a bounded slice of the sampling budget. Returns the poll count, or
 * -1 on timeout; *st holds the last status read. */
#define HOLD_WAIT_US 200u

static int wait_stopped(struct proc *p, pthread_t tid, procfs_status *st)
{
    uint64_t cap = g_cps / (1000000u / HOLD_WAIT_US);
    uint64_t t0 = ClockCycles();
    for (int loops = 1;; loops++) {
        if (tidstatus(p, tid, st) != EOK || st->tid != tid) {
            return -1;
        }
        if (st->state != STATE_RUNNING) {
            return loops;
        }
        if (ClockCycles() - t0 > cap) {
            return -1;
        }
    }
}

/* P5 variants. HOLD_NOWAIT reads right after the hold devctl (the old probe);
 * HOLD_WAIT polls until the thread has stopped. Reporting both separates
 * "hold works but lands late" from "hold does not freeze the thread". */
enum { V_NOHOLD, V_HOLD_NOWAIT, V_HOLD_WAIT, V_COUNT };

/* 1000 samples per variant puts the 95% interval on share_a at about +/-2.8
 * points around 0.70, inside the 3-point pass band (docs/qnx-probes.md). */
#define P5_MIN_SAMPLES 1000
static const char *const k_variant[V_COUNT] = {"nohold", "hold", "hold+wait"};

struct stale_stats {
    int n, in_a, in_b, other, agree, running, ipinval, held_fail;
    int reg_n, reg_agree, ret_ok; /* GETGREG: rip agrees with the phase; [rbp+8] in worker_main */
    int wait_timeouts;
    long wait_loops;
    uint64_t cyc_total;
};

static int phase_of(const struct range *ra, const struct range *rb, uint64_t ip)
{
    return in_range(ra, ip) ? 1 : in_range(rb, ip) ? 2 : 0;
}

static void stale_sample(struct proc *p, const struct info *in, pthread_t tid, int variant,
                         struct stale_stats *s)
{
    const struct range *ra = find_range(in, "spin_a");
    const struct range *rb = find_range(in, "spin_b");
    const struct range *caller = find_range(in, "worker_main");
    procfs_status st;
    int phase = 0;
    uint64_t t0 = ClockCycles();
    int held = 0;
    int err = EOK;
    if (variant != V_NOHOLD) {
        held = hold(p, tid) == EOK;
        if (!held) {
            s->held_fail++;
        }
    }
    if (held && variant == V_HOLD_WAIT) {
        int loops = wait_stopped(p, tid, &st);
        if (loops < 0) {
            s->wait_timeouts++;
        } else {
            s->wait_loops += loops;
        }
    } else {
        err = tidstatus(p, tid, &st);
    }
    /* The sampler unwinds from GETGREG's rbp, so grade it in the same sample:
     * a fresh ip with a stale frame pointer gives stacks that look right and
     * are not. spin_a and spin_b are leaves with frames, so [rbp+8] is the
     * return address into worker_main. */
    uint64_t rip = 0, rsp = 0, rbp = 0, ret = 0;
    int regs = get_regs(p, tid, &rip, &rsp, &rbp) == EOK;
    int ret_read = regs && read_mem(p, rbp + 8, &ret, sizeof ret) == (ssize_t)sizeof ret;
    /* Read the live phase right after the registers: the gap is microseconds,
     * the phases last 3 and 7 ms, so a fresh ip agrees almost always. */
    ssize_t got = read_mem(p, in->phase_addr, &phase, sizeof phase);
    if (held) {
        cont(p, tid);
    }
    s->cyc_total += ClockCycles() - t0;
    if (err != EOK || st.tid != tid || got != (ssize_t)sizeof phase) {
        return;
    }
    s->n++;
    s->running += st.state == STATE_RUNNING;
    s->ipinval += (st.flags & _DEBUG_FLAG_IPINVAL) != 0;
    int where = phase_of(ra, rb, st.ip);
    s->in_a += where == 1;
    s->in_b += where == 2;
    s->other += where == 0;
    s->agree += where != 0 && where == phase;
    int rwhere = regs ? phase_of(ra, rb, rip) : 0;
    if (regs) {
        s->reg_n++;
        s->reg_agree += rwhere != 0 && rwhere == phase;
        s->ret_ok += ret_read && in_range(caller, ret);
    }
    if (g_csv != NULL) {
        fprintf(g_csv, "%s,%d,%s,%u,0x%" PRIx64 ",%d,%d,0x%" PRIx64 ",%d,%d\n", k_variant[variant],
                (int)tid, state_name(st.state), st.last_cpu, (uint64_t)st.ip, where, phase,
                rip, rwhere, ret_read && in_range(caller, ret));
    }
}

static void stale_report(int variant, const struct stale_stats *s)
{
    double n = s->n > 0 ? (double)s->n : 1.0;
    double rn = s->reg_n > 0 ? (double)s->reg_n : 1.0;
    double inrange = (double)(s->in_a + s->in_b) / n;
    double agree = (double)s->agree / n;
    double reg_agree = (double)s->reg_agree / rn;
    double ret_ok = (double)s->ret_ok / rn;
    double share_a = (s->in_a + s->in_b) > 0 ? (double)s->in_a / (double)(s->in_a + s->in_b) : 0;
    /* Pass rule (docs/qnx-probes.md P5): agreement with the live phase >= 95%
     * for both the TIDSTATUS ip and the GETGREG rip, the return address at
     * [rbp+8] inside worker_main >= 95%, and the 70:30 split recovered within
     * 3 points. 95% leaves room for the microsecond race between reading the
     * registers and reading g_phase, and for samples in a prologue. */
    int pass = s->n >= P5_MIN_SAMPLES && agree >= 0.95 && reg_agree >= 0.95 && ret_ok >= 0.95 &&
               share_a >= 0.67 && share_a <= 0.73;
    verdict("P5", pass,
            "variant=%s samples=%d in_spin=%.3f phase_agree=%.3f greg_agree=%.3f rbp_ret_ok=%.3f "
            "share_a=%.3f (truth 0.700) running=%d ipinval=%d hold_fail=%d",
            k_variant[variant], s->n, inrange, agree, reg_agree, ret_ok, share_a, s->running,
            s->ipinval, s->held_fail);
    if (variant == V_HOLD_WAIT) {
        verdict("P5", -1, "variant=%s mean_wait_polls=%.2f wait_timeouts=%d (cap %u us)",
                k_variant[variant],
                s->n > s->wait_timeouts ? (double)s->wait_loops / (double)(s->n - s->wait_timeouts)
                                        : 0.0,
                s->wait_timeouts, HOLD_WAIT_US);
    }
}

static void cmd_stale(struct proc *p, const struct info *in, int nsamples, int hz, const char *which)
{
    if (strcmp(in->mode, "spin") != 0 || in->nthreads < 1 || in->phase_addr == 0) {
        verdict("P5", 0, "needs nftarget in spin mode (info mode=%s)", in->mode);
        return;
    }
    if (!in->ranges_ordered) {
        verdict("P5", 0, "nftarget's function ranges are not in source order; rebuild with "
                         "-fno-toplevel-reorder -fno-reorder-functions");
        return;
    }
    if (load_maps(p) != EOK) {
        verdict("P5", 0, "MAPINFO failed");
        return;
    }
    int do_nohold = strcmp(which, "hold") != 0;
    int do_hold = strcmp(which, "nohold") != 0 && p->writable;
    if (strcmp(which, "nohold") != 0 && !p->writable) {
        printf("  hold variant skipped: /proc/%d/ctl could not be opened for writing\n",
               (int)p->pid);
    }
    pthread_t tid = in->tids[0];
    struct stale_stats s[V_COUNT];
    memset(s, 0, sizeof s);
    int on[V_COUNT] = {do_nohold, do_hold, do_hold};
    int variants[V_COUNT];
    int nv = 0;
    for (int v = 0; v < V_COUNT; v++) {
        if (on[v]) {
            variants[nv++] = v;
        }
    }
    if (nv == 0) {
        verdict("P5", 0, "no variant can run (-m %s)", which);
        return;
    }
    long period = 1000000000L / hz;
    struct timespec next;
    clock_gettime(CLOCK_MONOTONIC, &next);
    /* Rotate the variants in blocks of 50 so drift hits each equally. -n is
     * per variant, so every variant gets the full sample count. */
    for (int i = 0; i < nsamples * nv; i++) {
        int v = variants[(i / 50) % nv];
        stale_sample(p, in, tid, v, &s[v]);
        /* Period jitter of +/-10% keeps the ticks from locking onto the
         * workload's 10 ms cycle. */
        long jitter = (long)(rand() % 21 - 10) * period / 100;
        sleep_until(&next, period + jitter);
    }
    for (int k = 0; k < nv; k++) {
        stale_report(variants[k], &s[variants[k]]);
    }
    if (do_hold) {
        verdict("P5", -1,
                "cost_us_per_sample nohold=%.1f hold=%.1f hold+wait=%.1f (INTERNAL)",
                s[V_NOHOLD].n ? cyc_us(s[V_NOHOLD].cyc_total) / s[V_NOHOLD].n : 0.0,
                s[V_HOLD_NOWAIT].n ? cyc_us(s[V_HOLD_NOWAIT].cyc_total) / s[V_HOLD_NOWAIT].n : 0.0,
                s[V_HOLD_WAIT].n ? cyc_us(s[V_HOLD_WAIT].cyc_total) / s[V_HOLD_WAIT].n : 0.0);
    }
    printf("  Note: run once with target and probe on different CPUs (on -C 1 / on -C 0) and once\n"
           "  with both on CPU 0 and the probe at a higher priority (-P 60). See qnx-probes.md.\n");
}

/* ------------------------------------------------------------------ */
/* walk: P6, P8, P9                                                   */

struct walk_stats {
    int n, reach, reach_bridged, depth_sum;
    uint64_t cyc;
};

static int reaches(const struct info *in, const struct walk *w)
{
    const struct range *root = find_range(in, "worker_main");
    for (int i = 0; i < w->n; i++) {
        if (in_range(root, w->frames[i])) {
            return 1;
        }
    }
    return 0;
}

#ifdef HAVE_LIBUNWIND
static int unwind_remote(pid_t pid, pthread_t tid, struct walk *w)
{
    memset(w, 0, sizeof *w);
    errno = 0;
    unw_addr_space_t as = unw_create_addr_space(&unw_nto_accessors, 0);
    if (as == NULL) {
        lib_fail("unw_create_addr_space");
        return -1;
    }
    errno = 0;
    void *uni = unw_nto_create(pid, tid); /* holds the thread */
    if (uni == NULL) {
        lib_fail("unw_nto_create");
        unw_destroy_addr_space(as);
        return -1;
    }
    unw_cursor_t c;
    int ir = unw_init_remote(&c, as, uni);
    if (ir != 0) {
        errno = -ir;
        lib_fail("unw_init_remote");
    }
    if (ir == 0) {
        do {
            unw_word_t ip = 0;
            if (unw_get_reg(&c, UNW_REG_IP, &ip) != 0 || ip == 0) {
                break;
            }
            w->frames[w->n++] = (uint64_t)ip;
        } while (w->n < MAX_FRAMES && unw_step(&c) > 0);
    }
    unw_nto_destroy(uni); /* continues the thread */
    unw_destroy_addr_space(as);
    return 0;
}
#endif

#ifdef HAVE_LIBBACKTRACE
static int backtrace_remote(pid_t pid, pthread_t tid, struct walk *w)
{
    memset(w, 0, sizeof *w);
    bt_accessor_t acc;
    bt_addr_t pc[MAX_FRAMES];
    errno = 0;
    if (bt_init_accessor(&acc, BT_PROCESS, pid, tid) == -1) {
        lib_fail("bt_init_accessor");
        return -1;
    }
    errno = 0;
    int cnt = bt_get_backtrace(&acc, pc, MAX_FRAMES);
    if (cnt < 0) {
        lib_fail("bt_get_backtrace");
    }
    for (int i = 0; i < cnt && i < MAX_FRAMES; i++) {
        w->frames[w->n++] = (uint64_t)pc[i];
    }
    bt_release_accessor(&acc);
    return cnt >= 0 ? 0 : -1;
}
#endif

static void walk_report(const char *probe, const char *method, const struct walk_stats *s,
                        int with_bridge)
{
    double n = s->n ? (double)s->n : 1.0;
    double r = (double)s->reach / n;
    double rb = (double)s->reach_bridged / n;
    /* Pass rule: >= 95% of stacks reach the thread entry (worker_main). */
    int pass = s->n >= 50 && (r >= 0.95 || (with_bridge && rb >= 0.95));
    verdict(probe, pass, "method=%s stacks=%d reach_root=%.3f avg_depth=%.1f cost_us=%.1f (INTERNAL)",
            method, s->n, r, s->n ? (double)s->depth_sum / n : 0.0,
            s->n ? cyc_us(s->cyc) / n : 0.0);
    if (with_bridge) {
        verdict(probe, -1, "method=%s+bridge reach_root=%.3f", method, rb);
    }
}

static void cmd_walk(struct proc *p, const struct info *in, int nsamples, int hz)
{
    if (load_maps(p) != EOK) {
        verdict("P6", 0, "MAPINFO failed");
        return;
    }
    struct walk_stats fp, unw, bt;
    memset(&fp, 0, sizeof fp);
    memset(&unw, 0, sizeof unw);
    memset(&bt, 0, sizeof bt);
    long period = 1000000000L / hz;
    struct timespec next;
    clock_gettime(CLOCK_MONOTONIC, &next);
    for (int i = 0; i < nsamples; i++) {
        pthread_t tid = in->tids[i % (in->nthreads > 0 ? in->nthreads : 1)];
        procfs_status st;
        uint64_t rip, rsp, rbp;
        uint64_t t0 = ClockCycles();
        int held = p->writable && hold(p, tid) == EOK;
        /* Same wait as P5's hold+wait variant: do not read the stack of a
         * thread the hold has not reached yet. A timeout still walks; the
         * stack may then be torn, which the reach rate shows. */
        int ok = (held ? wait_stopped(p, tid, &st) >= 0 || st.tid == tid
                       : tidstatus(p, tid, &st) == EOK && st.tid == tid) &&
                 get_regs(p, tid, &rip, &rsp, &rbp) == EOK;
        struct walk w, wb;
        if (ok) {
            fp_walk(p, &st, rip, rsp, rbp, 0, &w);
            fp_walk(p, &st, rip, rsp, rbp, 1, &wb);
        }
        if (held) {
            cont(p, tid);
        }
        fp.cyc += ClockCycles() - t0;
        if (ok) {
            fp.n++;
            fp.depth_sum += w.n;
            fp.reach += reaches(in, &w);
            fp.reach_bridged += reaches(in, &wb);
            if (g_csv != NULL) {
                fprintf(g_csv, "fp,%d,%s,%d,%d,%d\n", (int)tid, state_name(st.state), w.n,
                        reaches(in, &w), reaches(in, &wb));
            }
        }
#ifdef HAVE_LIBUNWIND
        t0 = ClockCycles();
        if (unwind_remote(p->pid, tid, &w) == 0) {
            unw.cyc += ClockCycles() - t0;
            unw.n++;
            unw.depth_sum += w.n;
            unw.reach += reaches(in, &w);
        }
#endif
#ifdef HAVE_LIBBACKTRACE
        t0 = ClockCycles();
        if (backtrace_remote(p->pid, tid, &w) == 0) {
            bt.cyc += ClockCycles() - t0;
            bt.n++;
            bt.depth_sum += w.n;
            bt.reach += reaches(in, &w);
        }
#endif
        sleep_until(&next, period);
    }
    if (p->writable) {
        walk_report("P6", "framepointer", &fp, 1);
    } else {
        verdict("P6", -1, "method=framepointer run without a hold (-w 0): stacks=%d reach_root=%.3f",
                fp.n, fp.n ? (double)fp.reach_bridged / fp.n : 0.0);
    }
    if (g_libfail.n > 0) {
        printf("RESULT %s INFO library walk could not start %d times; first failure: %s: %s (errno %d)\n",
#ifdef HAVE_LIBUNWIND
               "P8",
#else
               "P9",
#endif
               g_libfail.n, g_libfail.step, strerror(g_libfail.err), g_libfail.err);
    }
#ifdef HAVE_LIBUNWIND
    walk_report("P8", "libunwind-nto", &unw, 0);
#else
    verdict("P8", -1, "skipped: built without HAVE_LIBUNWIND (make qnx-unwind)");
#endif
#ifdef HAVE_LIBBACKTRACE
    walk_report("P9", "libbacktrace", &bt, 0);
#else
    verdict("P9", -1, "skipped: built without HAVE_LIBBACKTRACE (discontinued in 8.0)");
#endif
}

/* ------------------------------------------------------------------ */
/* server: P10                                                        */

static void cmd_server(struct proc *p, const struct info *in, int nsamples, int hz)
{
    int total = 0, blocked = 0, on_self = 0;
    long period = 1000000000L / hz;
    struct timespec next;
    clock_gettime(CLOCK_MONOTONIC, &next);
    pid_t last_server = -1;
    for (int i = 0; i < nsamples; i++) {
        for (int t = 0; t < in->nthreads; t++) {
            procfs_status st;
            if (tidstatus(p, in->tids[t], &st) != EOK || st.tid != in->tids[t]) {
                continue;
            }
            total++;
            if (st.state == STATE_REPLY || st.state == STATE_SEND) {
                blocked++;
                on_self += st.blocked.connect.pid == p->pid;
                last_server = st.blocked.connect.pid;
            }
        }
        sleep_until(&next, period);
    }
    char name[PATH_MAX];
    name[0] = '\0';
    if (last_server > 0) {
        exe_name(last_server, name, sizeof name);
    }
    double share = total ? (double)blocked / total : 0.0;
    if (strcmp(in->mode, "reply") == 0) {
        /* Pass rule: >= 90% of client samples REPLY-blocked on our own pid. */
        verdict("P10", share >= 0.90 && on_self == blocked,
                "mode=reply samples=%d send_or_reply=%.3f on_own_pid=%d server=%s", total, share,
                on_self, name);
    } else {
        verdict("P10", -1, "mode=%s samples=%d send_or_reply=%.3f last_server_pid=%d name=%s",
                in->mode, total, share, (int)last_server, name);
    }
}

/* ------------------------------------------------------------------ */
/* cost: P7 (internal only)                                           */

static void cmd_cost(struct proc *p, const struct info *in)
{
    enum { N = 2000 };
    pthread_t tid = in->nthreads > 0 ? in->tids[0] : 1;
    procfs_status st;
    uint64_t rip, rsp, rbp;
    uint64_t c_tid = 0, c_reg = 0, c_mem = 0, c_hold = 0;
    for (int i = 0; i < N; i++) {
        uint64_t t0 = ClockCycles();
        tidstatus(p, tid, &st);
        uint64_t t1 = ClockCycles();
        get_regs(p, tid, &rip, &rsp, &rbp);
        uint64_t t2 = ClockCycles();
        read_mem(p, st.sp, g_stack, 8192);
        uint64_t t3 = ClockCycles();
        if (p->writable) {
            hold(p, tid);
            cont(p, tid);
        }
        uint64_t t4 = ClockCycles();
        c_tid += t1 - t0;
        c_reg += t2 - t1;
        c_mem += t3 - t2;
        c_hold += t4 - t3;
    }
    verdict("P7", -1,
            "INTERNAL-DO-NOT-PUBLISH us/op: tidstatus=%.2f curthread+getgreg=%.2f pread8k=%.2f "
            "hold+cont=%.2f",
            cyc_us(c_tid) / N, cyc_us(c_reg) / N, cyc_us(c_mem) / N,
            p->writable ? cyc_us(c_hold) / N : -1.0);
}

/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* preempt: which READY thread did the probe push off the CPU?        */

/* Run on the same CPU as nftarget contend, above its priority (-P). Then at
 * every tick both workers are READY, and exactly one of them was running when
 * the probe's timer fired: the one whose number is in g_cur. This command
 * reads g_cur as the truth and asks whether anything /proc reports about the
 * two threads tells them apart, and how often two selection rules get it
 * right:
 *   rule "moved"     every READY thread whose sutime changed since the last
 *                    tick and whose last_cpu is the probe's CPU
 *   rule "one"       at most one such thread per tick: if two qualify, the one
 *                    that was not picked at the tick before (it took over)
 */
#define PK_MAX 16
struct pkey {
    uint32_t flags, tid_flags;
    int syscall, why, what, prio;
    int n_run, n_wait;
};

static void pkey_add(struct pkey *k, int *nk, const procfs_status *st, int is_run)
{
    for (int i = 0; i < *nk; i++) {
        if (k[i].flags == st->flags && k[i].tid_flags == st->tid_flags &&
            k[i].syscall == st->syscall && k[i].why == st->why && k[i].what == st->what &&
            k[i].prio == st->priority) {
            if (is_run) k[i].n_run++; else k[i].n_wait++;
            return;
        }
    }
    if (*nk < PK_MAX) {
        struct pkey *e = &k[(*nk)++];
        memset(e, 0, sizeof *e);
        e->flags = st->flags; e->tid_flags = st->tid_flags; e->syscall = st->syscall;
        e->why = st->why; e->what = st->what; e->prio = st->priority;
        if (is_run) e->n_run = 1; else e->n_wait = 1;
    }
}

static void cmd_preempt(struct proc *p, const struct info *in, int nsamples, int hz)
{
    if (strcmp(in->mode, "contend") != 0 || in->nthreads != 2 || in->cur_addr == 0) {
        verdict("P12", 0, "needs nftarget in contend mode (info mode=%s)", in->mode);
        return;
    }
    int mycpu = SchedGetCpuNum();
    uint64_t prev_su[2] = {0, 0};
    int have_prev = 0, last_pick = -1;
    int n = 0, both_ready = 0, moved_hit = 0, moved_extra = 0, moved_ticks2 = 0;
    int one_hit = 0, one_wrong = 0, one_none = 0, newcomer_right = 0;
    uint64_t min_delta = UINT64_MAX;
    struct pkey keys[PK_MAX];
    int nk = 0;
    long period = 1000000000L / hz;
    struct timespec next;
    clock_gettime(CLOCK_MONOTONIC, &next);
    for (int i = 0; i < nsamples + 1; i++) {
        int cur = 0;
        procfs_status st[2];
        int ok = read_mem(p, in->cur_addr, &cur, sizeof cur) == (ssize_t)sizeof cur &&
                 tidstatus(p, in->tids[0], &st[0]) == EOK && st[0].tid == in->tids[0] &&
                 tidstatus(p, in->tids[1], &st[1]) == EOK && st[1].tid == in->tids[1];
        if (ok && have_prev && (cur == 1 || cur == 2)) {
            int truth = cur - 1;
            int cand[2], nc = 0;
            n++;
            if (st[0].state == STATE_READY && st[1].state == STATE_READY) both_ready++;
            for (int t = 0; t < 2; t++) {
                uint64_t d = st[t].sutime - prev_su[t];
                if (d != 0 && d < min_delta) min_delta = d;
                cand[t] = st[t].state == STATE_READY && d != 0 && (int)st[t].last_cpu == mycpu;
                nc += cand[t];
                if (st[t].state == STATE_READY) pkey_add(keys, &nk, &st[t], t == truth);
            }
            moved_hit += cand[truth];
            moved_extra += cand[1 - truth];
            int pick = -1;
            if (nc == 1) {
                pick = cand[0] ? 0 : 1;
            } else if (nc == 2) {
                moved_ticks2++;
                pick = last_pick == 0 ? 1 : 0;
                if (last_pick >= 0 && truth != last_pick) newcomer_right++;
            }
            if (pick < 0) one_none++;
            else if (pick == truth) one_hit++;
            else one_wrong++;
            last_pick = pick;
            if (g_csv != NULL) {
                fprintf(g_csv, "%d,%d,%s,%s,%" PRIu64 ",%" PRIu64 ",%d,%d,%d\n", i, cur,
                        state_name(st[0].state), state_name(st[1].state),
                        st[0].sutime - prev_su[0], st[1].sutime - prev_su[1],
                        (int)st[0].last_cpu, (int)st[1].last_cpu, pick + 1);
            }
        }
        if (ok) {
            prev_su[0] = st[0].sutime;
            prev_su[1] = st[1].sutime;
            have_prev = 1;
        }
        long jitter = (long)(rand() % 21 - 10) * period / 100;
        sleep_until(&next, period + jitter);
    }
    double dn = n ? (double)n : 1.0;
    printf("RESULT P12 INFO ticks=%d both_workers_ready=%.3f probe_cpu=%d smallest_sutime_step_ns=%" PRIu64 "\n",
           n, both_ready / dn, mycpu, min_delta == UINT64_MAX ? 0 : min_delta);
    printf("RESULT P12 INFO what /proc reports for a READY worker, split by whether g_cur says it was the one running:\n");
    for (int i = 0; i < nk; i++) {
        printf("RESULT P12 INFO   flags=0x%x tid_flags=0x%x syscall=%d why=%d what=%d priority=%d: running %d, waiting %d\n",
               keys[i].flags, keys[i].tid_flags, keys[i].syscall, keys[i].why, keys[i].what,
               keys[i].prio, keys[i].n_run, keys[i].n_wait);
    }
    /* The error of rule "moved": threads recorded as running that were not. */
    printf("RESULT P12 INFO rule=moved running_thread_marked=%.3f other_thread_also_marked=%.3f (ticks where both moved: %d)\n",
           moved_hit / dn, moved_extra / dn, moved_ticks2);
    printf("RESULT P12 INFO when both moved, the running one was the one not picked a tick earlier in %d of %d ticks\n",
           newcomer_right, moved_ticks2);
    int pass = n >= 200 && one_hit / dn >= 0.95;
    verdict("P12", pass, "rule=one picked_the_running_thread=%.3f picked_the_other=%.3f picked_none=%.3f",
            one_hit / dn, one_wrong / dn, one_none / dn);
}

static void usage(void)
{
    fprintf(stderr,
            "usage: nfprobe basic|stale|walk|server|cost|preempt -i infofile [options]\n"
            "       nfprobe basic -p pid\n"
            "  -i file   nftarget info file (pid, tids, function ranges)\n"
            "  -p pid    any process (basic only, no grading)\n"
            "  -n N      samples (default 1000)\n"
            "  -r hz     sample rate (default 499)\n"
            "  -m which  stale variants: nohold|hold|both (default both)\n"
            "  -P prio   run the probe SCHED_FIFO at this priority\n"
            "  -w 0|1    open the target's ctl for writing (default 1); 0 leaves the\n"
            "            one write open free for libunwind-nto or libbacktrace\n"
            "  -c file   write raw samples as CSV\n");
}

int main(int argc, char **argv)
{
    if (argc < 2) {
        usage();
        return 2;
    }
    const char *cmd = argv[1];
    const char *infopath = NULL, *csvpath = NULL, *which = "both";
    pid_t pid = 0;
    int nsamples = 1000, hz = 499, prio = 0;
    for (int i = 2; i < argc; i++) {
        if (i + 1 >= argc) {
            usage();
            return 2;
        }
        if (strcmp(argv[i], "-i") == 0) {
            infopath = argv[++i];
        } else if (strcmp(argv[i], "-p") == 0) {
            pid = (pid_t)atoi(argv[++i]);
        } else if (strcmp(argv[i], "-n") == 0) {
            nsamples = atoi(argv[++i]);
        } else if (strcmp(argv[i], "-r") == 0) {
            hz = atoi(argv[++i]);
        } else if (strcmp(argv[i], "-m") == 0) {
            which = argv[++i];
        } else if (strcmp(argv[i], "-P") == 0) {
            prio = atoi(argv[++i]);
        } else if (strcmp(argv[i], "-w") == 0) {
            g_want_write = atoi(argv[++i]) != 0;
        } else if (strcmp(argv[i], "-c") == 0) {
            csvpath = argv[++i];
        } else {
            usage();
            return 2;
        }
    }
    if (hz <= 0 || hz > 5000 || nsamples <= 0) {
        usage();
        return 2;
    }

    g_cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    srand(12345); /* fixed seed: the jitter sequence is reproducible */

    if (prio > 0) {
        struct sched_param sp = { .sched_priority = prio };
        int err = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
        if (err != EOK) {
            fprintf(stderr, "nfprobe: SCHED_FIFO %d failed: %s\n", prio, strerror(err));
        }
    }

    struct info in;
    memset(&in, 0, sizeof in);
    int graded = 0;
    if (infopath != NULL) {
        if (load_info(infopath, &in) != 0) {
            return 2;
        }
        graded = 1;
    } else if (pid > 0 && strcmp(cmd, "basic") == 0) {
        in.pid = pid;
    } else {
        usage();
        return 2;
    }

    static struct proc p;
    if (proc_open(&p, in.pid) != 0) {
        return 1;
    }
    if (csvpath != NULL) {
        g_csv = fopen(csvpath, "w");
    }
    printf("nfprobe: pid %d cmd %s ctl_writable=%d cycles_per_sec=%" PRIu64 " ncpu=%d\n",
           (int)in.pid, cmd, p.writable, g_cps, (int)_syspage_ptr->num_cpu);

    if (strcmp(cmd, "basic") == 0) {
        cmd_basic(&p, &in, graded);
    } else if (strcmp(cmd, "stale") == 0) {
        cmd_stale(&p, &in, nsamples, hz, which);
    } else if (strcmp(cmd, "walk") == 0) {
        cmd_walk(&p, &in, nsamples, hz);
    } else if (strcmp(cmd, "server") == 0) {
        cmd_server(&p, &in, nsamples, hz);
    } else if (strcmp(cmd, "cost") == 0) {
        cmd_cost(&p, &in);
    } else if (strcmp(cmd, "preempt") == 0) {
        cmd_preempt(&p, &in, nsamples, hz);
    } else {
        usage();
        return 2;
    }
    if (g_csv != NULL) {
        fclose(g_csv);
    }
    return g_failures == 0 ? 0 : 1;
}
