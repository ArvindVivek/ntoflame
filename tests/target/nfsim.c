/* nfsim: record an NFL1 stream from a simulated target, no QNX needed.
 *
 * nfsim -s SCENARIO -o OUT.nfl [-n TICKS | -d SECONDS] [--hz N] [--seed N]
 *       [--mode wall|cpu] [--hold never|auto|always] [--cost NS] [--no-bridge]
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "nfl_format.h"
#include "nfl_sampler.h"
#include "nfl_sim.h"

static int write_sink(void *ctx, const void *data, size_t len) {
    return fwrite(data, 1, len, (FILE *)ctx) == len ? 0 : -1;
}

static int usage(void) {
    fprintf(stderr, "usage: nfsim -s spin|reply|libc|fsync|mixed -o OUT.nfl [-n TICKS | -d SECONDS]\n"
                    "             [--hz N] [--seed N] [--mode wall|cpu] [--hold never|auto|always]\n"
                    "             [--cost NS] [--no-bridge]\n");
    return 2;
}

/* Whole decimal number into *v; 0 on success. */
static int num(const char *s, unsigned long long *v) {
    char *end;
    if (s == NULL || *s < '0' || *s > '9') return -1;
    *v = strtoull(s, &end, 10);
    return *end == '\0' ? 0 : -1;
}

int main(int argc, char **argv) {
    const char *scenario = NULL, *out = NULL;
    unsigned long long ticks = 0, v;
    double seconds = -1.0;
    long long cost = -1;
    nfl_sampler_cfg c;
    nfl_sampler_stats st;
    nfl_sim_script script;
    const nfl_sim_script *base;
    nfl_sim *sim;
    nfl_backend be;
    FILE *f;
    int i, rc;

    nfl_sampler_defaults(&c);
    for (i = 1; i < argc; i++) {
        const char *a = argv[i], *val = i + 1 < argc ? argv[i + 1] : NULL;
        if (strcmp(a, "--no-bridge") == 0) {
            c.bridge = 0;
            continue;
        }
        if (val == NULL) return usage();
        i++;
        if (strcmp(a, "-s") == 0) {
            scenario = val;
        } else if (strcmp(a, "-o") == 0) {
            out = val;
        } else if (strcmp(a, "-n") == 0) {
            if (num(val, &ticks) != 0 || ticks == 0) return usage();
        } else if (strcmp(a, "-d") == 0) {
            char *end;
            seconds = strtod(val, &end);
            if (*end != '\0' || !(seconds > 0.0) || seconds > 1.0e6) return usage();
        } else if (strcmp(a, "--hz") == 0) {
            if (num(val, &v) != 0 || v == 0 || v > 100000) return usage();
            c.hz = (uint32_t)v;
        } else if (strcmp(a, "--seed") == 0) {
            if (num(val, &v) != 0 || v > 0xffffffffull) return usage();
            c.seed = (uint32_t)v;
        } else if (strcmp(a, "--mode") == 0) {
            if (strcmp(val, "wall") == 0) c.mode = NFL_MODE_WALL;
            else if (strcmp(val, "cpu") == 0) c.mode = NFL_MODE_CPU;
            else return usage();
        } else if (strcmp(a, "--hold") == 0) {
            if (strcmp(val, "never") == 0) c.hold = NFL_HOLD_NEVER;
            else if (strcmp(val, "auto") == 0) c.hold = NFL_HOLD_AUTO;
            else if (strcmp(val, "always") == 0) c.hold = NFL_HOLD_ALWAYS;
            else return usage();
        } else if (strcmp(a, "--cost") == 0) {
            if (num(val, &v) != 0 || v > 1000000000ull) return usage();
            cost = (long long)v;
        } else {
            return usage();
        }
    }
    if (scenario == NULL || out == NULL || (ticks != 0 && seconds >= 0.0)) return usage();
    base = nfl_sim_scenario(scenario);
    if (base == NULL) {
        fprintf(stderr, "nfsim: unknown scenario '%s'\n", scenario);
        return usage();
    }
    script = *base;
    if (cost >= 0) script.cost_per_sample_ns = (uint64_t)cost;

    c.pid = NFL_SIM_PID;
    c.header_extra = NFL_HF_SIM;
    c.start_realtime_ns = 0; /* simulated time has no wall clock */
    c.ncpu = 1;
    if (ticks != 0) c.duration_ns = ticks * (1000000000ull / c.hz);
    else if (seconds >= 0.0) c.duration_ns = (uint64_t)(seconds * 1.0e9);

    sim = nfl_sim_new(&script);
    if (sim == NULL) {
        fprintf(stderr, "nfsim: out of memory\n");
        return 1;
    }
    f = fopen(out, "wb");
    if (f == NULL) {
        fprintf(stderr, "nfsim: cannot open %s\n", out);
        nfl_sim_free(sim);
        return 1;
    }
    be = nfl_sim_backend(sim);
    c.sink = write_sink;
    c.sink_ctx = f;
    rc = nfl_sampler_run(&be, &c, &st);
    if (fclose(f) != 0) rc = -1;
    nfl_sim_free(sim);

    fprintf(stderr,
            "nfsim: scenario=%s ticks=%llu samples=%llu dropped=%llu reused=%llu held=%llu "
            "truncated=%llu elapsed_ns=%llu sampler_cpu_ns=%llu exit=%d\n",
            scenario, (unsigned long long)st.ticks, (unsigned long long)st.samples,
            (unsigned long long)st.dropped, (unsigned long long)st.reused,
            (unsigned long long)st.held, (unsigned long long)st.truncated,
            (unsigned long long)st.elapsed_ns, (unsigned long long)st.sampler_cpu_ns,
            st.exit_reason);
    return rc == 0 && st.exit_reason != NFL_EXIT_ERROR ? 0 : 1;
}
