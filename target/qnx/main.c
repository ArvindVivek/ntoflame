/*
 * main.c - ntoflame-agent: sample one QNX process and write an NFL1 stream.
 *
 *   ntoflame-agent -p PID [-r HZ] [-d SECS] [-o FILE] [--mode wall|cpu] [--ready]
 *                  [--hold auto|always|never] [--tid TID ...] [--seed N]
 *   defaults: -r 499, -d 10, -o /tmp/ntoflame.nfl, --mode wall, --hold auto
 *   -d 0 records until Ctrl-C or the target exits; -o - writes to stdout.
 *
 * Exit codes:
 *   0  recording complete (time limit, SIGINT/SIGTERM, or the target exited)
 *   1  recording failed (output write error, or no thread could be read)
 *   2  bad command line
 *   3  could not attach (no such process, or a missing ability)
 *
 * Wires procfs.c (the QNX backend) into the portable sampler (sampler.c).
 * QNX APIs used here: _syspage_ptr->num_cpu, clock_gettime, sigaction.
 */
#ifndef __QNXNTO__
#error "ntoflame-agent runs on QNX only; build it with qcc (make qnx)"
#endif

#define _QNX_SOURCE
#include <sys/types.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <pthread.h>
#include <sched.h>
#include <sys/syspage.h>

#include "nfl_backend.h"
#include "nfl_format.h"
#include "nfl_sampler.h"

#define EXIT_OK 0
#define EXIT_FAILED 1
#define EXIT_USAGE 2
#define EXIT_ATTACH 3

#define DEFAULT_OUT "/tmp/ntoflame.nfl"
/* Above a few kHz each tick costs more than its period on one CPU, and the
 * kernel timer resolution is 1 ms by default (procnto -C). */
#define MAX_HZ 5000u
/* One day: a guard against a typo, not a design limit. */
#define MAX_SECS 86400u

/* Implemented in procfs.c (target/qnx has no header of its own). */
int nfl_procfs_open(uint32_t pid, int want_hold, nfl_backend *out, int *readonly);
void nfl_procfs_close(nfl_backend *be);

static volatile int g_stop;

static void on_signal(int sig)
{
    (void)sig;
    g_stop = 1;
}

/* The sampler hands over its records once per tick. Writing each tick straight
 * to the file makes the agent wait on the filesystem server every tick; when the
 * target is itself keeping that server busy (an fsync loop), most ticks are then
 * missed. Measured on the QNX 8.0 guest: 72% of ticks skipped without this
 * buffer. So records collect in memory and reach the file in large pieces. */
#define SINK_BYTES (4u * 1024u * 1024u)

typedef struct sink {
    int fd;
    int err; /* errno of the first failed write, 0 if none */
    uint8_t *buf; /* NULL: no memory for the buffer, write through */
    size_t len;
} sink;

static int sink_write_fd(sink *s, const uint8_t *p, size_t len)
{
    while (len > 0) {
        ssize_t n = write(s->fd, p, len);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            s->err = errno;
            return 1;
        }
        if (n == 0) {
            s->err = EIO;
            return 1;
        }
        p += n;
        len -= (size_t)n;
    }
    return 0;
}

static int sink_flush(sink *s)
{
    size_t n = s->len;
    s->len = 0;
    return n > 0 ? sink_write_fd(s, s->buf, n) : 0;
}

static int sink_write(void *vs, const void *data, size_t len)
{
    sink *s = vs;
    if (s->err != 0) {
        return 1;
    }
    if (s->buf == NULL) {
        return sink_write_fd(s, data, len);
    }
    if (len > SINK_BYTES - s->len && sink_flush(s) != 0) {
        return 1;
    }
    if (len > SINK_BYTES) {
        return sink_write_fd(s, data, len);
    }
    memcpy(s->buf + s->len, data, len);
    s->len += len;
    return 0;
}

static void usage(FILE *fp)
{
    fprintf(fp,
            "usage: ntoflame-agent -p PID [-r HZ] [-d SECS] [-o FILE] [--mode wall|cpu] [--ready]\n"
            "                      [--hold auto|always|never] [--tid TID ...] [--seed N]\n"
            "  -p PID        process to sample\n"
            "  -r HZ         samples per second (default 499)\n"
            "  -d SECS       how long to record; 0 means until Ctrl-C or the process exits\n"
            "                (default 10)\n"
            "  -o FILE       output file, or - for stdout (default " DEFAULT_OUT ")\n"
            "  --mode wall   sample every thread whatever it is doing (default)\n"
            "  --mode cpu    sample only threads that are running on a CPU\n"
            "  --ready       in cpu mode, also sample threads waiting for a CPU\n"
            "  --hold auto   pause each thread for the few microseconds its stack is read\n"
            "                (default; a thread still blocked in the same place is not\n"
            "                read again); always: the same; never: no pauses\n"
            "  --tid TID ... sample only these threads\n"
            "  --seed N      seed for the tick jitter, to replay a run's tick timing\n"
            "  --priority N  run the agent at this priority. On a one-CPU system the\n"
            "                default is one above the target's highest thread, so a busy\n"
            "                target cannot keep the agent off the CPU; with more CPUs\n"
            "                the default, and 0, leave the priority alone\n");
}

static int parse_u32(const char *s, uint32_t lo, uint32_t hi, uint32_t *out)
{
    if (s == NULL || *s == '\0' || *s == '-') {
        return -1;
    }
    char *end = NULL;
    errno = 0;
    unsigned long long v = strtoull(s, &end, 10);
    if (errno != 0 || end == s || *end != '\0' || v < lo || v > hi) {
        return -1;
    }
    *out = (uint32_t)v;
    return 0;
}

static uint64_t realtime_ns(void)
{
    struct timespec ts;
    if (clock_gettime(CLOCK_REALTIME, &ts) != 0) {
        return 0;
    }
    return (uint64_t)ts.tv_sec * 1000000000u + (uint64_t)ts.tv_nsec;
}

static const char *end_reason(int why, double secs, char *buf, size_t len)
{
    switch (why) {
    case NFL_EXIT_DURATION: return "the time limit was reached";
    case NFL_EXIT_STOPPED: return "it was stopped by a signal";
    case NFL_EXIT_GONE:
        snprintf(buf, len, "the target exited after %.1f s", secs);
        return buf;
    default: return "of an error";
    }
}

/* Run above the target. At equal priority a target that never blocks keeps the
 * agent off its CPU until the time slice ends: on the one-CPU QNX 8.0 guest
 * the agent got 37 of 996 ticks against a spinning thread, and those ticks
 * fall on slice boundaries, not at random. want < 0 means one above the
 * target's highest thread; the priority is only ever raised. Returns 1 if it
 * was raised. */
#define PRIO_AUTO (-1)
#define PRIO_MAX 255

static int raise_priority(const nfl_backend *be, int want)
{
    struct sched_param sp;
    int policy = SCHED_RR;
    if (want == 0 || pthread_getschedparam(pthread_self(), &policy, &sp) != 0) {
        return 0;
    }
    if (want < 0) {
        nfl_thread_status ts;
        uint32_t tid = 1;
        int top = 0;
        while (be->ops->thread_next(be->ctx, tid, &ts) == NFL_B_OK) {
            if (ts.priority > top) {
                top = ts.priority;
            }
            if (ts.tid == UINT32_MAX) {
                break;
            }
            tid = ts.tid + 1;
        }
        want = top < PRIO_MAX ? top + 1 : PRIO_MAX;
    }
    if (want <= sp.sched_priority) {
        return 0;
    }
    int had = sp.sched_priority;
    sp.sched_priority = want;
    int err = pthread_setschedparam(pthread_self(), policy, &sp);
    if (err != 0) {
        fprintf(stderr,
                "ntoflame-agent: could not raise the agent's priority from %d to %d (%s); a target "
                "that never blocks may make it miss ticks.\n",
                had, want, strerror(err));
        return 0;
    }
    return 1;
}

int main(int argc, char **argv)
{
    nfl_sampler_cfg cfg;
    nfl_sampler_defaults(&cfg);
    uint32_t pid = 0, secs = 10, seed = 0;
    int prio = PRIO_AUTO;
    int have_seed = 0;
    const char *outpath = DEFAULT_OUT;
    static uint32_t tids[NFL_MAX_TIDS];
    int ntids = 0;

    for (int i = 1; i < argc; i++) {
        const char *a = argv[i];
        const char *v = i + 1 < argc ? argv[i + 1] : NULL;
        if (strcmp(a, "-h") == 0 || strcmp(a, "--help") == 0) {
            usage(stdout);
            return EXIT_OK;
        } else if (strcmp(a, "--ready") == 0) {
            cfg.include_ready = 1;
            continue;
        } else if (strcmp(a, "--tid") == 0) {
            int took = 0;
            uint32_t t;
            while (i + 1 < argc && parse_u32(argv[i + 1], 1, UINT32_MAX, &t) == 0) {
                if (ntids == NFL_MAX_TIDS) {
                    fprintf(stderr, "ntoflame-agent: at most %d --tid values\n", NFL_MAX_TIDS);
                    return EXIT_USAGE;
                }
                tids[ntids++] = t;
                took++;
                i++;
            }
            if (took == 0) {
                fprintf(stderr, "ntoflame-agent: --tid needs at least one thread id\n");
                return EXIT_USAGE;
            }
            continue;
        }
        if (v == NULL) {
            fprintf(stderr, "ntoflame-agent: %s needs a value\n", a);
            usage(stderr);
            return EXIT_USAGE;
        }
        i++;
        if (strcmp(a, "-p") == 0) {
            if (parse_u32(v, 1, INT32_MAX, &pid) != 0) {
                fprintf(stderr, "ntoflame-agent: -p wants a process id, got \"%s\"\n", v);
                return EXIT_USAGE;
            }
        } else if (strcmp(a, "-r") == 0) {
            if (parse_u32(v, 1, MAX_HZ, &cfg.hz) != 0) {
                fprintf(stderr, "ntoflame-agent: -r wants 1 to %u samples per second\n", MAX_HZ);
                return EXIT_USAGE;
            }
        } else if (strcmp(a, "-d") == 0) {
            if (parse_u32(v, 0, MAX_SECS, &secs) != 0) {
                fprintf(stderr, "ntoflame-agent: -d wants 0 to %u seconds\n", MAX_SECS);
                return EXIT_USAGE;
            }
        } else if (strcmp(a, "-o") == 0) {
            outpath = v;
        } else if (strcmp(a, "--mode") == 0) {
            if (strcmp(v, "wall") == 0) {
                cfg.mode = NFL_MODE_WALL;
            } else if (strcmp(v, "cpu") == 0) {
                cfg.mode = NFL_MODE_CPU;
            } else {
                fprintf(stderr, "ntoflame-agent: --mode is wall or cpu\n");
                return EXIT_USAGE;
            }
        } else if (strcmp(a, "--hold") == 0) {
            if (strcmp(v, "auto") == 0) {
                cfg.hold = NFL_HOLD_AUTO;
            } else if (strcmp(v, "always") == 0) {
                cfg.hold = NFL_HOLD_ALWAYS;
            } else if (strcmp(v, "never") == 0) {
                cfg.hold = NFL_HOLD_NEVER;
            } else {
                fprintf(stderr, "ntoflame-agent: --hold is auto, always or never\n");
                return EXIT_USAGE;
            }
        } else if (strcmp(a, "--priority") == 0) {
            uint32_t pr;
            if (parse_u32(v, 0, PRIO_MAX, &pr) != 0) {
                fprintf(stderr, "ntoflame-agent: --priority wants 0 to %d\n", PRIO_MAX);
                return EXIT_USAGE;
            }
            prio = (int)pr;
        } else if (strcmp(a, "--seed") == 0) {
            if (parse_u32(v, 0, UINT32_MAX, &seed) != 0) {
                fprintf(stderr, "ntoflame-agent: --seed wants a number\n");
                return EXIT_USAGE;
            }
            have_seed = 1;
        } else {
            fprintf(stderr, "ntoflame-agent: unknown option %s\n", a);
            usage(stderr);
            return EXIT_USAGE;
        }
    }
    if (pid == 0) {
        fprintf(stderr, "ntoflame-agent: -p PID is required\n");
        usage(stderr);
        return EXIT_USAGE;
    }
    if (cfg.include_ready && cfg.mode != NFL_MODE_CPU) {
        fprintf(stderr, "ntoflame-agent: note: --ready only matters with --mode cpu\n");
    }

    sink out = {.fd = -1, .err = 0, .buf = NULL, .len = 0};
    int to_stdout = strcmp(outpath, "-") == 0;
    if (to_stdout) {
        if (isatty(STDOUT_FILENO)) {
            fprintf(stderr, "ntoflame-agent: will not write binary data to a terminal; "
                            "use -o FILE or a pipe\n");
            return EXIT_USAGE;
        }
        out.fd = STDOUT_FILENO;
    } else {
        int oflags = O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC;
#ifdef O_NOFOLLOW
        oflags |= O_NOFOLLOW; /* the default lives in /tmp: never follow a planted symlink */
#endif
        out.fd = open(outpath, oflags, 0600); /* holds another process's stack memory */
        if (out.fd < 0) {
            fprintf(stderr, "ntoflame-agent: cannot write %s: %s\n", outpath, strerror(errno));
            return EXIT_USAGE;
        }
    }

    nfl_backend be = {0};
    int readonly = 0;
    int rc = nfl_procfs_open(pid, cfg.hold != NFL_HOLD_NEVER, &be, &readonly);
    if (rc != NFL_B_OK) {
        if (!to_stdout) {
            (void)close(out.fd);
            (void)unlink(outpath); /* do not leave an empty recording behind */
        }
        return EXIT_ATTACH;
    }

    /* By default only where it is needed. With a second CPU the agent finds
     * one that is free. Raising the priority there did not help and made the
     * split between threads worse (two never-blocking workers sharing a CPU:
     * 57.6% and 42.5% RUNNING against the 48.3% and 45.8% their own CPU
     * clocks gave; without it 49.7% and 49.2% against 49.7% and 48.5%), and
     * it moved what wall mode reports for SQLite (RUNNING 39.3% against
     * 59.7% in one pair of runs). See evidence/probes/priority-2cpu.txt. */
    uint32_t ncpu = _syspage_ptr->num_cpu; /* inferred: member not listed on the _syspage_ptr page */
    if (prio == PRIO_AUTO && ncpu > 1) {
        prio = 0;
    }
    int raised = raise_priority(&be, prio);

    struct sigaction sa;
    memset(&sa, 0, sizeof sa);
    sa.sa_handler = on_signal; /* no SA_RESTART: a signal ends the tick sleep at once */
    if (sigemptyset(&sa.sa_mask) != 0 || sigaction(SIGINT, &sa, NULL) != 0 ||
        sigaction(SIGTERM, &sa, NULL) != 0) {
        fprintf(stderr, "ntoflame-agent: cannot install signal handlers: %s\n", strerror(errno));
        nfl_procfs_close(&be);
        return EXIT_FAILED;
    }
    sa.sa_handler = SIG_IGN; /* a closed pipe on stdout becomes EPIPE, not a silent kill */
    if (sigaction(SIGPIPE, &sa, NULL) != 0) {
        fprintf(stderr, "ntoflame-agent: cannot ignore SIGPIPE: %s\n", strerror(errno));
    }

    /* Not for a pipe: a reader of stdout wants the records as they happen. */
    out.buf = to_stdout ? NULL : malloc(SINK_BYTES);

    cfg.pid = pid;
    cfg.duration_ns = (uint64_t)secs * 1000000000u;
    cfg.start_realtime_ns = realtime_ns();
    cfg.seed = have_seed ? seed : (uint32_t)(cfg.start_realtime_ns ^ (cfg.start_realtime_ns >> 32) ^ pid);
    cfg.ncpu = ncpu;
    /* The thread the agent pushes off a CPU at a tick shows as READY, not
     * RUNNING. Measured on the QNX 8.0 guest without this: 0 CPU-mode samples
     * in 20 s on one CPU, because the agent is always the running thread
     * there (evidence/probes/priority-1cpu.txt). In wall mode it is applied
     * only where the agent is sure to preempt. */
    cfg.count_preempted = cfg.mode == NFL_MODE_CPU || ncpu == 1 || raised;
    /* On one CPU a thread below the agent's priority cannot run while the
     * agent does, so its stack cannot change under the read and it needs no
     * pause (probe P5, same-CPU case). Not pausing also leaves the order of
     * the threads waiting for the CPU as it was. */
    if (ncpu == 1) {
        struct sched_param me;
        int pol;
        if (pthread_getschedparam(pthread_self(), &pol, &me) == 0 && me.sched_priority > 0 &&
            me.sched_priority <= PRIO_MAX) {
            cfg.skip_hold_below = (uint8_t)me.sched_priority;
        }
    }
    cfg.readonly = readonly;
    cfg.tids = ntids > 0 ? tids : NULL;
    cfg.ntids = ntids;
    cfg.stop = &g_stop;
    cfg.sink = sink_write;
    cfg.sink_ctx = &out;

    nfl_sampler_stats st;
    memset(&st, 0, sizeof st);
    int ran = nfl_sampler_run(&be, &cfg, &st);
    nfl_procfs_close(&be);

    if (out.buf != NULL && out.err == 0) {
        (void)sink_flush(&out);
    }
    free(out.buf);
    if (!to_stdout && close(out.fd) != 0 && out.err == 0) {
        out.err = errno;
    }
    if (out.err != 0) {
        fprintf(stderr, "ntoflame-agent: writing %s failed: %s\n", to_stdout ? "stdout" : outpath,
                strerror(out.err));
        return EXIT_FAILED;
    }

    double el = (double)st.elapsed_ns / 1e9;
    double cpu = st.elapsed_ns > 0 ? 100.0 * (double)st.sampler_cpu_ns / (double)st.elapsed_ns : 0.0;
    double drop = st.ticks + st.dropped > 0
                      ? 100.0 * (double)st.dropped / (double)(st.ticks + st.dropped)
                      : 0.0;
    char why[64];
    fprintf(stderr,
            "ntoflame-agent: recorded %" PRIu64 " samples of process %u over %.1f s at %u per second "
            "(%" PRIu64 " ticks, %" PRIu64 " skipped because the agent fell behind, %.1f%%); "
            "%" PRIu64 " threads paused for their sample, %" PRIu64 " pauses failed, %" PRIu64
            " idle stacks reused, %" PRIu64 " stacks cut short, %" PRIu64
            " with no valid instruction address; the agent used %.1f%% of one CPU; it ended because "
            "%s%s; output: %s\n",
            st.samples, (unsigned)pid, el, (unsigned)cfg.hz, st.ticks, st.dropped, drop, st.held,
            st.hold_failed, st.reused, st.truncated, st.ipinval, cpu,
            end_reason(st.exit_reason, el, why, sizeof why),
            readonly && cfg.hold != NFL_HOLD_NEVER ? " (threads were never paused: read-only access)"
                                                   : "",
            to_stdout ? "stdout" : outpath);
    if (ran != 0 || st.exit_reason == NFL_EXIT_ERROR) {
        return EXIT_FAILED;
    }
    return EXIT_OK;
}
