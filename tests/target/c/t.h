/* Tiny C test harness for the portable target code (test-only). */
#ifndef NFL_T_H
#define NFL_T_H

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

#include "nfl_backend.h"
#include "nfl_format.h"
#include "nfl_writer.h"

typedef struct t_case {
    const char *name;
    void (*fn)(void);
} t_case;

extern int t_failures; /* CHECK failures so far, across all tests */

#define CHECK(c)                                                                     \
    do {                                                                             \
        if (!(c)) {                                                                  \
            t_failures++;                                                            \
            fprintf(stderr, "  %s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #c); \
        }                                                                            \
    } while (0)

#define CHECK_EQ(a, b)                                                                      \
    do {                                                                                    \
        unsigned long long a_ = (unsigned long long)(a), b_ = (unsigned long long)(b);      \
        if (a_ != b_) {                                                                     \
            t_failures++;                                                                   \
            fprintf(stderr, "  %s:%d: %s == %s failed: %llu (0x%llx) != %llu (0x%llx)\n",  \
                    __FILE__, __LINE__, #a, #b, a_, a_, b_, b_);                            \
        }                                                                                   \
    } while (0)

/* Test tables, one per module, ended by {NULL, NULL}. */
extern const t_case t_writer[];
extern const t_case t_fpwalk[];
extern const t_case t_tick[];
extern const t_case t_buildid[];
extern const t_case t_sim[];
extern const t_case t_sampler[];

/* ---- NFL1 stream reader (reader.c) */

typedef struct rd_sample {
    uint64_t t_ns;
    uint32_t tid;
    uint8_t state, flags, priority, reserved;
    uint16_t last_cpu, nframes;
    int32_t blocked_pid, blocked_chid;
    uint32_t reserved2;
    uint64_t frames[NFL_MAX_FRAMES];
} rd_sample;

typedef struct rd_named {
    uint32_t id;
    size_t idx; /* record index in the stream */
    char name[NFL_STR_MAX + 1];
} rd_named;

typedef struct rd_module {
    uint64_t vaddr, size, file_offset;
    uint32_t prot;
    uint8_t build_id[20];
    char path[NFL_STR_MAX + 1];
} rd_module;

typedef struct rd_stream {
    char magic[4];
    uint16_t version, mode;
    uint32_t pid, hz;
    uint64_t start_ns;
    uint32_t jitter_pct, ncpu, flags, seed;
    uint64_t reserved1;
    rd_module *mods;
    size_t nmods;
    rd_named *threads;
    size_t nthreads;
    rd_named *servers;
    size_t nservers;
    rd_sample *samples;
    size_t nsamples;
    size_t nrecords;
    size_t last_module_rec;  /* record index of the last MODULE */
    size_t first_sample_rec; /* record index of the first SAMPLE */
    int has_end, end_is_last;
    nfl_end end;
    uint64_t end_reserved;
} rd_stream;

/* 0 when the whole buffer parses; -1 on any malformed byte. */
int rd_parse(const uint8_t *p, size_t len, rd_stream *out);
void rd_free(rd_stream *s);

/* ---- memory sink and a wrapping backend (support.c) */

typedef struct t_sink {
    uint8_t *data;
    size_t len, cap;
    int calls;
    int fail_from;   /* 1-based call that starts failing; 0 = never */
    int fail_once;   /* only that one call fails */
    int stop_at;     /* set *stop on this call; 0 = never */
    volatile int *stop;
} t_sink;

int t_sink_fn(void *ctx, const void *data, size_t len);
void t_sink_free(t_sink *s);

typedef struct t_wrap {
    nfl_backend inner;
    nfl_backend_ops ops;
    int zero_stack_bounds; /* report stkbase/stksize 0 (unknown) */
    int hold_fails;        /* hold returns NFL_B_ERR */
    int running_as_ready;  /* thread_next reports RUNNING threads as READY, which is what a
                            * sampler sees on the one CPU it shares with them */
    int read_faults;       /* read_mem always NFL_B_FAULT */
    uint64_t rename_at_ns; /* thread_name answers rename_to from this time; 0 = never */
    const char *rename_to;
    size_t read_sizes[64]; /* lengths asked of read_mem, first 64 */
    size_t nreads;
} t_wrap;

/* A backend that forwards to inner except for the switches above. Clear
 * ops.hold afterwards to model a backend that cannot hold. */
nfl_backend t_wrap_init(t_wrap *w, nfl_backend inner);

#endif /* NFL_T_H */
