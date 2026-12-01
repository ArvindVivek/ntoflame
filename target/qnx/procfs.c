/*
 * procfs.c - the real nfl_backend: one QNX process seen through /proc.
 *
 * The only file in ntoflame that calls QNX APIs (docs/design.md 1.1). Every
 * call and its docs page is listed in docs/design.md section 2:
 *   devctl: DCMD_PROC_TIDSTATUS, DCMD_PROC_CURTHREAD, DCMD_PROC_GETGREG,
 *   DCMD_PROC_MAPINFO, DCMD_PROC_MAPDEBUG, DCMD_PROC_THREADCTL
 *   (_NTO_TCTL_ONE_THREAD_HOLD / _CONT, _NTO_TCTL_NAME);
 *   /proc/<pid>/ctl, /proc/<pid>/as (pread), /proc/<pid>/exefile;
 *   clock_gettime, clock_nanosleep.
 * devctl() and clock_nanosleep() return an errno value; they do not set errno.
 */
#ifndef __QNXNTO__
#error "procfs.c runs on QNX only; build it with qcc (make qnx)"
#endif
#if !defined(__X86_64__) && !defined(__x86_64__)
#error "procfs.c reads x86_64 registers; the hackathon guest is x86_64"
#endif

#define _QNX_SOURCE
#include <sys/types.h>
#include <devctl.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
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

#include "nfl_backend.h"
#include "nfl_buildid.h"
#include "nfl_format.h"

/* The hold has not necessarily landed when THREADCTL returns (design.md 4),
 * so poll TIDSTATUS until the thread leaves RUNNING. 200 us is about 10% of a
 * 499 Hz period: a hold that never lands costs a bounded slice of a tick.
 * Same cap as nfprobe's P5 hold+wait variant, which validates it. */
#define HOLD_WAIT_NS 200000u

/* Executable mappings are a few per loaded object; the whole map (data,
 * stacks, heap) is larger. Headroom over the first MAPINFO count absorbs
 * mappings created between the two calls. */
#define MAP_SLACK 32

typedef struct pf_ctx {
    uint32_t pid;
    int ctl;      /* /proc/<pid>/ctl */
    int as;       /* /proc/<pid>/as */
    int writable; /* ctl opened O_RDWR: THREADCTL hold/cont available */
    uint64_t last_now;
} pf_ctx;

/* devctl/errno value -> NFL_B_*. ESRCH is ambiguous (thread or process
 * gone), so ask whether the process still has any thread. */
static int pf_alive(pf_ctx *c);

static int map_err(pf_ctx *c, int err)
{
    switch (err) {
    case EOK:
        return NFL_B_OK;
    case EPERM:
    case EACCES:
        return NFL_B_PERM;
    case ESRCH:
        return pf_alive(c) ? NFL_B_ERR : NFL_B_GONE;
    default:
        return NFL_B_ERR;
    }
}

static int tidstatus(pf_ctx *c, uint32_t tid, procfs_status *st)
{
    memset(st, 0, sizeof *st);
    st->tid = (pthread_t)tid;
    return devctl(c->ctl, DCMD_PROC_TIDSTATUS, st, sizeof *st, NULL);
}

static int pf_alive(pf_ctx *c)
{
    procfs_status st;
    /* TIDSTATUS(1) returns the lowest live tid; ESRCH means none is left. */
    return tidstatus(c, 1, &st) != ESRCH;
}

static uint8_t map_state(unsigned s)
{
    switch (s) {
    case STATE_RUNNING: return NFL_ST_RUNNING;
    case STATE_READY: return NFL_ST_READY;
    case STATE_SEND: return NFL_ST_SEND;
    case STATE_RECEIVE: return NFL_ST_RECEIVE;
    case STATE_REPLY: return NFL_ST_REPLY;
    case STATE_MUTEX: return NFL_ST_MUTEX;
    /* inferred: a muon mutex is a kind of mutex; the docs only list the name. */
    case STATE_MUON_MUTEX: return NFL_ST_MUTEX;
    case STATE_CONDVAR: return NFL_ST_CONDVAR;
    case STATE_SEM: return NFL_ST_SEM;
    case STATE_NANOSLEEP: return NFL_ST_NANOSLEEP;
    case STATE_JOIN: return NFL_ST_JOIN;
    case STATE_SIGWAITINFO: return NFL_ST_SIGWAIT;
    case STATE_SIGSUSPEND: return NFL_ST_SIGWAIT;
    case STATE_INTR: return NFL_ST_INTR;
    case STATE_WAITPAGE: return NFL_ST_WAITPAGE;
    case STATE_STOPPED: return NFL_ST_STOPPED;
    case STATE_RWLOCK_READ: return NFL_ST_RWLOCK;
    case STATE_RWLOCK_WRITE: return NFL_ST_RWLOCK;
    case STATE_MQ_SEND: return NFL_ST_MQ;
    case STATE_MQ_RECEIVE: return NFL_ST_MQ;
    default: return NFL_ST_OTHER;
    }
}

static int pf_thread_next(void *vc, uint32_t tid, nfl_thread_status *out)
{
    pf_ctx *c = vc;
    procfs_status st;
    /* inferred: tids start at 1 (the TIDSTATUS example starts there). */
    uint32_t ask = tid == 0 ? 1 : tid;
    int err = tidstatus(c, ask, &st);
    if (err == ESRCH) {
        /* No thread at or above tid. With tid 1 that means no thread at all. */
        return ask <= 1 ? NFL_B_GONE : NFL_B_END;
    }
    if (err != EOK) {
        return map_err(c, err);
    }
    /* A target that is exiting while we have it open is stopped by the kernel
     * (state STOPPED, why TERMINATED, process flag _NTO_PF_TERMING) and stays
     * so until the debugger lets go: the program cannot finish. Nothing more
     * can be sampled from it, so report it gone; the agent then closes its
     * descriptors and the exit completes. Measured on QNX 8.0:
     * evidence/probes/target-exit-before.txt and target-exit-2cpu.txt. */
    if (st.state == STATE_STOPPED && st.why == _DEBUG_WHY_TERMINATED) {
        return NFL_B_GONE;
    }
    memset(out, 0, sizeof *out);
    out->tid = (uint32_t)st.tid;
    out->state = map_state(st.state);
    out->priority = st.priority;
    out->last_cpu = st.last_cpu;
    out->flags = (st.flags & _DEBUG_FLAG_IPINVAL) ? NFL_TS_IPINVAL : 0u;
    out->ip = st.ip;
    out->sp = st.sp;
    out->stkbase = st.stkbase;
    out->stksize = st.stksize;
    out->sutime_ns = st.sutime;
    out->blocked_pid = -1;
    out->blocked_chid = -1;
    /* Union member per state, as documented: connect for SEND/REPLY,
     * channel for RECEIVE (design.md 3.1: RECEIVE carries its own chid). */
    if (st.state == STATE_SEND || st.state == STATE_REPLY) {
        out->blocked_pid = (int32_t)st.blocked.connect.pid;
        out->blocked_chid = st.blocked.connect.chid;
    } else if (st.state == STATE_RECEIVE) {
        out->blocked_chid = st.blocked.channel.chid;
    }
    return NFL_B_OK;
}

static int threadctl(pf_ctx *c, uint32_t tid, int cmd, procfs_threadctl *t)
{
    t->tid = (pthread_t)tid;
    t->cmd = cmd;
    return devctl(c->ctl, DCMD_PROC_THREADCTL, t, sizeof *t, NULL);
}

static int pf_thread_name(void *vc, uint32_t tid, char *buf, size_t len)
{
    pf_ctx *c = vc;
    if (len == 0) {
        return NFL_B_ERR;
    }
    buf[0] = '\0';
    procfs_threadctl t;
    memset(&t, 0, sizeof t);
    struct _thread_name *tn = (struct _thread_name *)(void *)t.data;
    tn->new_name_len = -1; /* < 0: read the current name, set nothing */
    tn->name_buf_len = (int)(sizeof t.data - sizeof *tn);
    int err = threadctl(c, tid, _NTO_TCTL_NAME, &t);
    if (err != EOK) {
        return map_err(c, err);
    }
    /* inferred: a read may fill name_buf without a NUL; bound it ourselves. */
    size_t max = (size_t)tn->name_buf_len;
    const char *nul = memchr(tn->name_buf, '\0', max);
    size_t n = nul != NULL ? (size_t)(nul - tn->name_buf) : max;
    if (n >= len) {
        n = len - 1;
    }
    memcpy(buf, tn->name_buf, n);
    buf[n] = '\0';
    return NFL_B_OK;
}

static int hold_cmd(pf_ctx *c, uint32_t tid, int cmd)
{
    procfs_threadctl t;
    memset(&t, 0, sizeof t);
    /* ThreadCtl() takes the tid as the data pointer; through procfs the data
     * is a buffer. inferred: the tid goes at its start, as upstream
     * libunwind-nto's unw_nto_create does (same as nfprobe). */
    pthread_t ptid = (pthread_t)tid;
    memcpy(t.data, &ptid, sizeof ptid);
    return threadctl(c, tid, cmd, &t);
}

static uint64_t pf_now_ns(void *vc);

static int pf_hold(void *vc, uint32_t tid)
{
    pf_ctx *c = vc;
    int err = hold_cmd(c, tid, _NTO_TCTL_ONE_THREAD_HOLD);
    if (err != EOK) {
        return map_err(c, err);
    }
    uint64_t deadline = pf_now_ns(c) + HOLD_WAIT_NS;
    for (;;) {
        procfs_status st;
        err = tidstatus(c, tid, &st);
        if (err != EOK || (uint32_t)st.tid != tid) {
            break; /* thread gone (or the process): nothing left to release */
        }
        if (st.state != STATE_RUNNING) {
            return NFL_B_OK;
        }
        if (pf_now_ns(c) > deadline) {
            /* Never leave a thread held after reporting failure. */
            int cerr = hold_cmd(c, tid, _NTO_TCTL_ONE_THREAD_CONT);
            if (cerr != EOK) {
                fprintf(stderr, "ntoflame-agent: could not release thread %u: %s\n",
                        (unsigned)tid, strerror(cerr));
            }
            return NFL_B_ERR;
        }
    }
    if (err == EOK) {
        return NFL_B_ERR;
    }
    int m = map_err(c, err);
    return m == NFL_B_GONE ? NFL_B_GONE : NFL_B_ERR;
}

static int pf_release(void *vc, uint32_t tid)
{
    pf_ctx *c = vc;
    int err = hold_cmd(c, tid, _NTO_TCTL_ONE_THREAD_CONT);
    if (err != EOK) {
        static int shown;
        if (map_err(c, err) != NFL_B_GONE && shown++ < 5) {
            fprintf(stderr, "ntoflame-agent: could not release thread %u: %s\n",
                    (unsigned)tid, strerror(err));
        }
    }
    return err == EOK ? NFL_B_OK : map_err(c, err);
}

static int pf_get_regs(void *vc, uint32_t tid, nfl_regs *out)
{
    pf_ctx *c = vc;
    pthread_t ptid = (pthread_t)tid;
    int err = devctl(c->ctl, DCMD_PROC_CURTHREAD, &ptid, sizeof ptid, NULL);
    if (err != EOK) {
        return map_err(c, err);
    }
    procfs_greg greg;
    int size = 0;
    memset(&greg, 0, sizeof greg);
    err = devctl(c->ctl, DCMD_PROC_GETGREG, &greg, sizeof greg, &size);
    if (err != EOK) {
        return map_err(c, err);
    }
    out->ip = greg.x86_64.rip;
    out->sp = greg.x86_64.rsp;
    out->fp = greg.x86_64.rbp;
    return NFL_B_OK;
}

static long pf_read_mem(void *vc, uint64_t addr, void *buf, size_t len)
{
    pf_ctx *c = vc;
    if (len == 0) {
        return NFL_B_ERR;
    }
    /* as is indexed by virtual address; off_t is signed. */
    if (addr > (uint64_t)INT64_MAX || len > (size_t)(INT64_MAX - (int64_t)addr)) {
        return NFL_B_FAULT;
    }
    if (len > (size_t)LONG_MAX) {
        len = (size_t)LONG_MAX;
    }
    for (;;) {
        ssize_t n = pread(c->as, buf, len, (off_t)addr);
        if (n > 0) {
            return (long)n; /* a short read is still real data (nfl_backend.h) */
        }
        if (n == 0) {
            return NFL_B_FAULT; /* nothing mapped at addr */
        }
        if (errno == EINTR) {
            continue;
        }
        int err = errno;
        /* inferred: an unmapped or guard-page address fails with one of these;
         * the procfs page does not say which. */
        if (err == EFAULT || err == EIO || err == EINVAL || err == ENXIO || err == ENOMEM) {
            return NFL_B_FAULT;
        }
        return map_err(c, err);
    }
}

/* Path of the object behind a mapping (DCMD_PROC_MAPDEBUG). */
static int map_path(pf_ctx *c, uint64_t vaddr, char *out, size_t outlen)
{
    struct {
        procfs_debuginfo info;
        char buf[PATH_MAX];
    } dbg;
    memset(&dbg, 0, sizeof dbg);
    dbg.info.vaddr = vaddr;
    int err = devctl(c->ctl, DCMD_PROC_MAPDEBUG, &dbg, sizeof dbg, NULL);
    if (err == EOK) {
        dbg.buf[sizeof dbg.buf - 1] = '\0';
        snprintf(out, outlen, "%s", dbg.info.path);
    }
    return err;
}

/* Build id from the first page of the image: the mapped bytes when the
 * mapping starts at file offset 0, else the file named by MAPDEBUG. */
static void map_build_id(pf_ctx *c, nfl_map *m)
{
    static uint8_t page[NFL_BUILDID_READ_BYTES];
    size_t want = NFL_BUILDID_READ_BYTES;
    if (m->file_offset == 0) {
        if (m->size < want) {
            want = (size_t)m->size;
        }
        long got = pf_read_mem(c, m->vaddr, page, want);
        if (got > 0 && nfl_build_id(page, (size_t)got, m->build_id) == 0) {
            return;
        }
        memset(m->build_id, 0, sizeof m->build_id); /* no half-written id */
    }
    if (m->path[0] != '/') {
        return; /* no usable path: leave the id zero */
    }
    int fd = open(m->path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        return;
    }
    ssize_t n;
    do {
        n = pread(fd, page, NFL_BUILDID_READ_BYTES, 0);
    } while (n < 0 && errno == EINTR);
    (void)close(fd); /* read-only fd: a close error loses nothing */
    if (n > 0 && nfl_build_id(page, (size_t)n, m->build_id) != 0) {
        memset(m->build_id, 0, sizeof m->build_id);
    }
}

static int pf_maps(void *vc, nfl_map *out, int max)
{
    pf_ctx *c = vc;
    if (max <= 0) {
        return 0;
    }
    int n = 0;
    int err = devctl(c->ctl, DCMD_PROC_MAPINFO, NULL, 0, &n);
    if (err != EOK) {
        return map_err(c, err);
    }
    if (n < 0) {
        return NFL_B_ERR;
    }
    int cap = n + MAP_SLACK;
    procfs_mapinfo *mi = calloc((size_t)cap, sizeof *mi);
    if (mi == NULL) {
        return NFL_B_ERR;
    }
    int got = 0;
    err = devctl(c->ctl, DCMD_PROC_MAPINFO, mi, sizeof *mi * (size_t)cap, &got);
    if (err != EOK) {
        free(mi);
        return map_err(c, err);
    }
    if (got > cap) {
        fprintf(stderr, "ntoflame-agent: %d mappings, kept the first %d\n", got, cap);
        got = cap;
    }
    int k = 0;
    for (int i = 0; i < got && k < max; i++) {
        if (!(mi[i].flags & PROT_EXEC)) {
            continue;
        }
        nfl_map *m = &out[k++];
        memset(m, 0, sizeof *m);
        m->vaddr = mi[i].vaddr;
        m->size = mi[i].size;
        m->file_offset = (uint64_t)mi[i].offset;
        m->prot = mi[i].flags & (uint32_t)(PROT_READ | PROT_WRITE | PROT_EXEC);
        if (map_path(c, m->vaddr, m->path, sizeof m->path) != EOK) {
            m->path[0] = '\0'; /* anonymous executable memory (JIT): no path */
        }
        map_build_id(c, m);
    }
    free(mi);
    return k;
}

static const char *base_name(const char *p)
{
    const char *s = strrchr(p, '/');
    return s != NULL ? s + 1 : p;
}

static int pf_server_name(void *vc, int32_t pid, char *buf, size_t len)
{
    (void)vc;
    if (len == 0 || pid <= 0) {
        return NFL_B_ERR;
    }
    buf[0] = '\0';
    char path[64];
    snprintf(path, sizeof path, "/proc/%d/exefile", (int)pid);
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0) {
        return (errno == EPERM || errno == EACCES) ? NFL_B_PERM : NFL_B_ERR;
    }
    char exe[PATH_MAX];
    ssize_t n;
    do {
        n = read(fd, exe, sizeof exe - 1);
    } while (n < 0 && errno == EINTR);
    int rerr = errno;
    (void)close(fd); /* read-only fd: a close error loses nothing */
    if (n <= 0) {
        return (n < 0 && (rerr == EPERM || rerr == EACCES)) ? NFL_B_PERM : NFL_B_ERR;
    }
    exe[n] = '\0';
    exe[strcspn(exe, "\r\n")] = '\0'; /* inferred: the page does not say if a newline ends it */
    snprintf(buf, len, "%s", base_name(exe));
    return buf[0] != '\0' ? NFL_B_OK : NFL_B_ERR;
}

static uint64_t ts_ns(const struct timespec *ts)
{
    return (uint64_t)ts->tv_sec * 1000000000u + (uint64_t)ts->tv_nsec;
}

static uint64_t pf_now_ns(void *vc)
{
    pf_ctx *c = vc;
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) {
        return c->last_now; /* cannot fail for CLOCK_MONOTONIC; keep time non-decreasing */
    }
    c->last_now = ts_ns(&ts);
    return c->last_now;
}

static int pf_sleep_until(void *vc, uint64_t deadline_ns)
{
    (void)vc;
    struct timespec ts;
    ts.tv_sec = (time_t)(deadline_ns / 1000000000u);
    ts.tv_nsec = (long)(deadline_ns % 1000000000u);
    /* TIMER_PRECISE: wake at the deadline itself, not at the next clock
     * tick. The scheduler switches time-sliced threads on clock ticks, so a
     * sampler that only ever wakes on a tick looks at the instants just
     * after a switch and nowhere else. If the system refuses a precise
     * timer, the ordinary one is used from then on. */
    static int precise = 1;
    int err = EINVAL;
    if (precise) {
        err = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME | TIMER_PRECISE, &ts, NULL);
        if (err != EOK && err != EINTR) {
            precise = 0;
        }
    }
    if (!precise) {
        err = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &ts, NULL);
    }
    /* EINTR: a signal arrived; return so the sampler sees the stop flag. */
    return (err == EOK || err == EINTR) ? NFL_B_OK : NFL_B_ERR;
}

static uint64_t pf_self_cpu_ns(void *vc)
{
    (void)vc;
    struct timespec ts;
    if (clock_gettime(CLOCK_PROCESS_CPUTIME_ID, &ts) != 0) {
        return 0;
    }
    return ts_ns(&ts);
}

static int pf_self_cpu(void *vc)
{
    (void)vc;
    return (int)SchedGetCpuNum();
}

static const nfl_backend_ops k_ops_rw = {
    .thread_next = pf_thread_next,
    .thread_name = pf_thread_name,
    .hold = pf_hold,
    .release = pf_release,
    .get_regs = pf_get_regs,
    .read_mem = pf_read_mem,
    .maps = pf_maps,
    .server_name = pf_server_name,
    .now_ns = pf_now_ns,
    .sleep_until = pf_sleep_until,
    .self_cpu_ns = pf_self_cpu_ns,
    .self_cpu = pf_self_cpu,
};

/* Read-only: ctl could not be opened for writing, so there is no hold. */
static const nfl_backend_ops k_ops_ro = {
    .thread_next = pf_thread_next,
    .thread_name = pf_thread_name,
    .hold = NULL,
    .release = NULL,
    .get_regs = pf_get_regs,
    .read_mem = pf_read_mem,
    .maps = pf_maps,
    .server_name = pf_server_name,
    .now_ns = pf_now_ns,
    .sleep_until = pf_sleep_until,
    .self_cpu_ns = pf_self_cpu_ns,
    .self_cpu = pf_self_cpu,
};

/* Declared again in main.c (target/qnx has no header of its own). */
int nfl_procfs_open(uint32_t pid, int want_hold, nfl_backend *out, int *readonly);
void nfl_procfs_close(nfl_backend *be);

static void say_open_error(const char *path, int err, const char *ability)
{
    if (err == ENOENT) {
        fprintf(stderr, "ntoflame-agent: no such process (%s does not exist)\n", path);
    } else if (err == EPERM || err == EACCES) {
        fprintf(stderr,
                "ntoflame-agent: not allowed to open %s. Run as the target's user, or grant "
                "the %s ability.\n",
                path, ability);
    } else {
        fprintf(stderr, "ntoflame-agent: cannot open %s: %s\n", path, strerror(err));
    }
}

/* Opens the target. want_hold: try ctl read-write (holding needs it). On
 * success sets *readonly when holds are unavailable and returns 0; on
 * failure prints why and returns an NFL_B_* code. */
int nfl_procfs_open(uint32_t pid, int want_hold, nfl_backend *out, int *readonly)
{
    pf_ctx *c = calloc(1, sizeof *c);
    if (c == NULL) {
        fprintf(stderr, "ntoflame-agent: out of memory\n");
        return NFL_B_ERR;
    }
    c->pid = pid;
    c->ctl = -1;
    c->as = -1;
    char path[64];
    snprintf(path, sizeof path, "/proc/%u/ctl", (unsigned)pid);
    if (want_hold) {
        /* Only one process may have ctl open for writing; a debugger
         * attached makes this fail. Fall back to read-only. */
        c->ctl = open(path, O_RDWR | O_CLOEXEC);
        if (c->ctl >= 0) {
            c->writable = 1;
        } else if (errno == ENOENT) {
            say_open_error(path, errno, "PROCMGR_AID_XPROCESS_DEBUG");
            free(c);
            return NFL_B_GONE;
        } else if (errno == EPERM || errno == EACCES) {
            fprintf(stderr, "ntoflame-agent: cannot hold threads (holding needs the "
                            "PROCMGR_AID_XPROCESS_DEBUG ability); sampling without holds.\n");
        } else {
            fprintf(stderr, "ntoflame-agent: %s is already open for writing (a debugger?): %s; "
                            "sampling without holds.\n",
                    path, strerror(errno));
        }
    }
    if (c->ctl < 0) {
        c->ctl = open(path, O_RDONLY | O_CLOEXEC);
    }
    if (c->ctl < 0) {
        int err = errno;
        say_open_error(path, err, "PROCMGR_AID_XPROCESS_QUERY");
        free(c);
        return err == ENOENT ? NFL_B_GONE : (err == EPERM || err == EACCES) ? NFL_B_PERM : NFL_B_ERR;
    }
    snprintf(path, sizeof path, "/proc/%u/as", (unsigned)pid);
    c->as = open(path, O_RDONLY | O_CLOEXEC);
    if (c->as < 0) {
        int err = errno;
        say_open_error(path, err, "PROCMGR_AID_XPROCESS_MEM_READ");
        (void)close(c->ctl); /* already failing; the open error is the one to report */
        free(c);
        return err == ENOENT ? NFL_B_GONE : (err == EPERM || err == EACCES) ? NFL_B_PERM : NFL_B_ERR;
    }
    out->ops = c->writable ? &k_ops_rw : &k_ops_ro;
    out->ctx = c;
    *readonly = !c->writable;
    return NFL_B_OK;
}

void nfl_procfs_close(nfl_backend *be)
{
    pf_ctx *c = be->ctx;
    if (c == NULL) {
        return;
    }
    if (c->as >= 0 && close(c->as) != 0) {
        fprintf(stderr, "ntoflame-agent: close as: %s\n", strerror(errno));
    }
    if (c->ctl >= 0 && close(c->ctl) != 0) {
        fprintf(stderr, "ntoflame-agent: close ctl: %s\n", strerror(errno));
    }
    free(c);
    be->ctx = NULL;
    be->ops = NULL;
}
