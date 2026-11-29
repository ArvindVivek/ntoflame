/* M1.1: the NFL1 encoder, byte for byte against nfl_format.h. */
#include <string.h>

#include "t.h"

static uint64_t le(const uint8_t *p, unsigned n) {
    uint64_t v = 0;
    unsigned i;
    for (i = 0; i < n; i++) v |= (uint64_t)p[i] << (8u * i);
    return v;
}

static nfl_header sample_header(void) {
    nfl_header h;
    memset(&h, 0, sizeof h);
    h.mode = NFL_MODE_CPU;
    h.pid = 0x01020304u;
    h.hz = 499;
    h.start_ns = 0x1122334455667788ull;
    h.jitter_pct = 10;
    h.ncpu = 2;
    h.flags = NFL_HF_HOLD_AUTO | NFL_HF_SIM;
    h.seed = 0xdeadbeefu;
    h.reserved1 = 0xffffffffffffffffull; /* must not leak into the stream */
    return h;
}

static void header_layout(void) {
    uint8_t mem[64];
    nfl_buf b;
    nfl_header h = sample_header();
    nfl_buf_init(&b, mem, sizeof mem);
    memcpy(h.magic, "XXXX", 4); /* the writer sets magic and version itself */
    h.version = 99;
    CHECK_EQ(nfl_put_header(&b, &h), NFL_W_OK);
    CHECK_EQ(b.len, NFL_HEADER_BYTES);
    CHECK(memcmp(mem, "NFL1", 4) == 0);
    CHECK_EQ(le(mem + 4, 2), NFL_VERSION);
    CHECK_EQ(le(mem + 6, 2), NFL_MODE_CPU);
    CHECK_EQ(mem[8], 0x04);
    CHECK_EQ(mem[11], 0x01);
    CHECK_EQ(le(mem + 12, 4), 499);
    CHECK_EQ(mem[16], 0x88);
    CHECK_EQ(le(mem + 16, 8), 0x1122334455667788ull);
    CHECK_EQ(le(mem + 24, 4), 10);
    CHECK_EQ(le(mem + 28, 4), 2);
    CHECK_EQ(le(mem + 32, 4), NFL_HF_HOLD_AUTO | NFL_HF_SIM);
    CHECK_EQ(le(mem + 36, 4), 0xdeadbeefu);
    CHECK_EQ(le(mem + 40, 8), 0);
}

static void module_layout(void) {
    uint8_t mem[256];
    nfl_buf b;
    nfl_module m;
    unsigned i;
    memset(&m, 0, sizeof m);
    m.vaddr = 0x400000;
    m.size = 0x10000;
    m.file_offset = 0x1000;
    m.prot = 0x500;
    for (i = 0; i < 20; i++) m.build_id[i] = (uint8_t)(i + 1);
    m.path = "/bin/x";
    nfl_buf_init(&b, mem, sizeof mem);
    CHECK_EQ(nfl_put_module(&b, &m), NFL_W_OK);
    CHECK_EQ(b.len, 4 + NFL_MODULE_FIXED_BYTES + 2 + 6);
    CHECK_EQ(mem[0], NFL_REC_MODULE);
    CHECK_EQ(mem[1], 0);
    CHECK_EQ(le(mem + 2, 2), NFL_MODULE_FIXED_BYTES + 2 + 6);
    CHECK_EQ(le(mem + 4, 8), 0x400000);
    CHECK_EQ(le(mem + 12, 8), 0x10000);
    CHECK_EQ(le(mem + 20, 8), 0x1000);
    CHECK_EQ(le(mem + 28, 4), 0x500);
    CHECK_EQ(mem[32], 1);
    CHECK_EQ(mem[51], 20);
    CHECK_EQ(le(mem + 52, 2), 6);
    CHECK(memcmp(mem + 54, "/bin/x", 6) == 0);
}

static void thread_server_end_layout(void) {
    uint8_t mem[256];
    nfl_buf b;
    nfl_end e;
    uint8_t *p;
    nfl_buf_init(&b, mem, sizeof mem);
    CHECK_EQ(nfl_put_thread(&b, 7, "main"), NFL_W_OK);
    CHECK_EQ(b.len, 4 + 4 + 2 + 4);
    CHECK_EQ(mem[0], NFL_REC_THREAD);
    CHECK_EQ(le(mem + 2, 2), 10);
    CHECK_EQ(le(mem + 4, 4), 7);
    CHECK_EQ(le(mem + 8, 2), 4);
    CHECK(memcmp(mem + 10, "main", 4) == 0);

    p = mem + b.len;
    CHECK_EQ(nfl_put_server(&b, 1, ""), NFL_W_OK);
    CHECK_EQ(p[0], NFL_REC_SERVER);
    CHECK_EQ(le(p + 2, 2), 6);
    CHECK_EQ(le(p + 4, 4), 1);
    CHECK_EQ(le(p + 8, 2), 0);

    p = mem + b.len;
    e.ticks = 1;
    e.samples = 2;
    e.dropped = 3;
    e.elapsed_ns = 4;
    e.sampler_cpu_ns = 5;
    CHECK_EQ(nfl_put_end(&b, &e), NFL_W_OK);
    CHECK_EQ(p[0], NFL_REC_END);
    CHECK_EQ(le(p + 2, 2), NFL_END_BYTES);
    CHECK_EQ(le(p + 4, 8), 1);
    CHECK_EQ(le(p + 12, 8), 2);
    CHECK_EQ(le(p + 20, 8), 3);
    CHECK_EQ(le(p + 28, 8), 4);
    CHECK_EQ(le(p + 36, 8), 5);
    CHECK_EQ(le(p + 44, 8), 0);
    CHECK_EQ(b.len, 14 + 10 + 4 + NFL_END_BYTES);
}

static void sample_layout(void) {
    uint8_t mem[NFL_REC_MAX_BYTES];
    nfl_buf b;
    nfl_sample s;
    uint64_t f[NFL_MAX_FRAMES];
    unsigned i;
    memset(&s, 0, sizeof s);
    s.t_ns = 123456789;
    s.tid = 3;
    s.state = NFL_ST_REPLY;
    s.flags = NFL_SF_HELD | NFL_SF_BRIDGED;
    s.priority = 10;
    s.last_cpu = 0x0102;
    s.nframes = 2;
    s.blocked_pid = -1;
    s.blocked_chid = 0x7fffffff;
    f[0] = 0x401010;
    f[1] = 0x7f0000001040ull;
    nfl_buf_init(&b, mem, sizeof mem);
    CHECK_EQ(nfl_put_sample(&b, &s, f), NFL_W_OK);
    CHECK_EQ(b.len, 4 + NFL_SAMPLE_FIXED_BYTES + 16);
    CHECK_EQ(mem[0], NFL_REC_SAMPLE);
    CHECK_EQ(le(mem + 2, 2), NFL_SAMPLE_FIXED_BYTES + 16);
    CHECK_EQ(le(mem + 4, 8), 123456789);
    CHECK_EQ(le(mem + 12, 4), 3);
    CHECK_EQ(mem[16], NFL_ST_REPLY);
    CHECK_EQ(mem[17], NFL_SF_HELD | NFL_SF_BRIDGED);
    CHECK_EQ(mem[18], 10);
    CHECK_EQ(mem[19], 0);
    CHECK_EQ(le(mem + 20, 2), 0x0102);
    CHECK_EQ(le(mem + 22, 2), 2);
    CHECK_EQ(le(mem + 24, 4), 0xffffffffu);
    CHECK_EQ(le(mem + 28, 4), 0x7fffffff);
    CHECK_EQ(le(mem + 32, 4), 0);
    CHECK_EQ(le(mem + 36, 8), 0x401010);
    CHECK_EQ(le(mem + 44, 8), 0x7f0000001040ull);

    /* The largest record fits NFL_REC_MAX_BYTES exactly. */
    for (i = 0; i < NFL_MAX_FRAMES; i++) f[i] = i;
    s.nframes = NFL_MAX_FRAMES;
    nfl_buf_init(&b, mem, sizeof mem);
    CHECK_EQ(nfl_put_sample(&b, &s, f), NFL_W_OK);
    CHECK_EQ(b.len, NFL_REC_MAX_BYTES);
}

/* Each put returns FULL with len unchanged one byte short, then fits. */
static void full_is_all_or_nothing(void) {
    uint8_t mem[2048];
    nfl_buf b;
    nfl_header h = sample_header();
    nfl_module m;
    nfl_sample s;
    nfl_end e;
    uint64_t f[3] = {1, 2, 3};
    size_t need[6];
    int k;
    memset(&m, 0, sizeof m);
    m.path = "/lib/libc.so";
    memset(&s, 0, sizeof s);
    s.nframes = 3;
    memset(&e, 0, sizeof e);
    need[0] = NFL_HEADER_BYTES;
    need[1] = 4 + NFL_MODULE_FIXED_BYTES + 2 + strlen(m.path);
    need[2] = 4 + 4 + 2 + 3;
    need[3] = 4 + NFL_SAMPLE_FIXED_BYTES + 24;
    need[4] = 4 + 4 + 2 + 6;
    need[5] = 4 + NFL_END_BYTES;
    for (k = 0; k < 6; k++) {
        int pass;
        for (pass = 0; pass < 2; pass++) {
            int rc = NFL_W_INVAL;
            /* 5 bytes already used, then room for need - 1 or need bytes. */
            nfl_buf_init(&b, mem, 5 + need[k] - (pass == 0 ? 1 : 0));
            b.len = 5;
            memset(mem, 0xee, sizeof mem);
            switch (k) {
            case 0: rc = nfl_put_header(&b, &h); break;
            case 1: rc = nfl_put_module(&b, &m); break;
            case 2: rc = nfl_put_thread(&b, 1, "abc"); break;
            case 3: rc = nfl_put_sample(&b, &s, f); break;
            case 4: rc = nfl_put_server(&b, 1, "fs-sim"); break;
            default: rc = nfl_put_end(&b, &e); break;
            }
            if (pass == 0) {
                CHECK_EQ(rc, NFL_W_FULL);
                CHECK_EQ(b.len, 5);
                CHECK_EQ(mem[5], 0xee); /* nothing written */
            } else {
                CHECK_EQ(rc, NFL_W_OK);
                CHECK_EQ(b.len, 5 + need[k]);
            }
        }
    }
}

static void long_strings_truncated(void) {
    static char longname[3000];
    static uint8_t mem[4096];
    nfl_buf b;
    nfl_module m;
    memset(longname, 'a', sizeof longname - 1);
    longname[sizeof longname - 1] = '\0';
    nfl_buf_init(&b, mem, sizeof mem);
    CHECK_EQ(nfl_put_thread(&b, 1, longname), NFL_W_OK);
    CHECK_EQ(le(mem + 8, 2), NFL_STR_MAX);
    CHECK_EQ(b.len, 4 + 4 + 2 + NFL_STR_MAX);
    memset(&m, 0, sizeof m);
    m.path = longname;
    nfl_buf_reset(&b);
    CHECK_EQ(b.len, 0);
    CHECK_EQ(nfl_put_module(&b, &m), NFL_W_OK);
    CHECK_EQ(le(mem + 2, 2), NFL_MODULE_FIXED_BYTES + 2 + NFL_STR_MAX);
    CHECK_EQ(le(mem + 52, 2), NFL_STR_MAX);
}

static void bad_arguments(void) {
    uint8_t mem[NFL_REC_MAX_BYTES * 2];
    nfl_buf b;
    nfl_sample s;
    nfl_module m;
    uint64_t f[NFL_MAX_FRAMES + 1];
    memset(&s, 0, sizeof s);
    memset(&m, 0, sizeof m);
    memset(f, 0, sizeof f);
    nfl_buf_init(&b, mem, sizeof mem);
    s.nframes = NFL_MAX_FRAMES + 1;
    CHECK_EQ(nfl_put_sample(&b, &s, f), NFL_W_INVAL);
    s.nframes = 1;
    CHECK_EQ(nfl_put_sample(&b, &s, NULL), NFL_W_INVAL);
    s.nframes = 0;
    CHECK_EQ(nfl_put_sample(&b, &s, NULL), NFL_W_OK); /* no frames needed */
    CHECK_EQ(nfl_put_sample(NULL, &s, f), NFL_W_INVAL);
    CHECK_EQ(nfl_put_sample(&b, NULL, f), NFL_W_INVAL);
    CHECK_EQ(nfl_put_module(&b, &m), NFL_W_INVAL); /* NULL path */
    CHECK_EQ(nfl_put_thread(&b, 1, NULL), NFL_W_INVAL);
    CHECK_EQ(nfl_put_server(&b, 1, NULL), NFL_W_INVAL);
    CHECK_EQ(nfl_put_header(&b, NULL), NFL_W_INVAL);
    CHECK_EQ(nfl_put_end(&b, NULL), NFL_W_INVAL);
    CHECK_EQ(b.len, 4 + NFL_SAMPLE_FIXED_BYTES);
}

/* A whole stream with every record type decodes back field for field. */
static void round_trip(void) {
    static uint8_t mem[8192];
    nfl_buf b;
    nfl_header h = sample_header();
    nfl_module m;
    nfl_sample s;
    nfl_end e;
    uint64_t f[3] = {0x401310, 0x401230, 0x7f0000001040ull};
    rd_stream rd;
    unsigned i;
    memset(&m, 0, sizeof m);
    m.vaddr = 0x7f0000001000ull;
    m.size = 0xf000;
    m.file_offset = 0x1000;
    m.prot = 0x500;
    for (i = 0; i < 20; i++) m.build_id[i] = 0x22;
    m.path = "/sim/lib/libc.so.6";
    memset(&s, 0, sizeof s);
    s.t_ns = 2004008;
    s.tid = 2;
    s.state = NFL_ST_MUTEX;
    s.flags = NFL_SF_REUSED;
    s.priority = 10;
    s.last_cpu = 1;
    s.nframes = 3;
    s.blocked_pid = -1;
    s.blocked_chid = -1;
    e.ticks = 10;
    e.samples = 1;
    e.dropped = 2;
    e.elapsed_ns = 20040080;
    e.sampler_cpu_ns = 40000;

    nfl_buf_init(&b, mem, sizeof mem);
    CHECK_EQ(nfl_put_header(&b, &h), NFL_W_OK);
    CHECK_EQ(nfl_put_module(&b, &m), NFL_W_OK);
    CHECK_EQ(nfl_put_thread(&b, 2, "worker"), NFL_W_OK);
    CHECK_EQ(nfl_put_server(&b, 7, "fs-sim"), NFL_W_OK);
    CHECK_EQ(nfl_put_sample(&b, &s, f), NFL_W_OK);
    CHECK_EQ(nfl_put_end(&b, &e), NFL_W_OK);

    CHECK_EQ(rd_parse(mem, b.len, &rd), 0);
    CHECK_EQ(rd.mode, NFL_MODE_CPU);
    CHECK_EQ(rd.pid, 0x01020304u);
    CHECK_EQ(rd.hz, 499);
    CHECK_EQ(rd.start_ns, 0x1122334455667788ull);
    CHECK_EQ(rd.jitter_pct, 10);
    CHECK_EQ(rd.ncpu, 2);
    CHECK_EQ(rd.flags, NFL_HF_HOLD_AUTO | NFL_HF_SIM);
    CHECK_EQ(rd.seed, 0xdeadbeefu);
    CHECK_EQ(rd.nrecords, 5);
    CHECK_EQ(rd.nmods, 1);
    if (rd.nmods == 1) {
        CHECK_EQ(rd.mods[0].vaddr, m.vaddr);
        CHECK_EQ(rd.mods[0].size, m.size);
        CHECK_EQ(rd.mods[0].file_offset, m.file_offset);
        CHECK_EQ(rd.mods[0].prot, m.prot);
        CHECK(memcmp(rd.mods[0].build_id, m.build_id, 20) == 0);
        CHECK(strcmp(rd.mods[0].path, m.path) == 0);
    }
    CHECK_EQ(rd.nthreads, 1);
    if (rd.nthreads == 1) {
        CHECK_EQ(rd.threads[0].id, 2);
        CHECK(strcmp(rd.threads[0].name, "worker") == 0);
    }
    CHECK_EQ(rd.nservers, 1);
    if (rd.nservers == 1) {
        CHECK_EQ(rd.servers[0].id, 7);
        CHECK(strcmp(rd.servers[0].name, "fs-sim") == 0);
    }
    CHECK_EQ(rd.nsamples, 1);
    if (rd.nsamples == 1) {
        const rd_sample *x = &rd.samples[0];
        CHECK_EQ(x->t_ns, s.t_ns);
        CHECK_EQ(x->tid, s.tid);
        CHECK_EQ(x->state, s.state);
        CHECK_EQ(x->flags, s.flags);
        CHECK_EQ(x->priority, s.priority);
        CHECK_EQ(x->last_cpu, s.last_cpu);
        CHECK_EQ(x->nframes, 3);
        CHECK_EQ(x->blocked_pid, -1);
        CHECK_EQ(x->blocked_chid, -1);
        for (i = 0; i < 3; i++) CHECK_EQ(x->frames[i], f[i]);
    }
    CHECK(rd.has_end && rd.end_is_last);
    CHECK_EQ(rd.end.ticks, 10);
    CHECK_EQ(rd.end.samples, 1);
    CHECK_EQ(rd.end.dropped, 2);
    CHECK_EQ(rd.end.elapsed_ns, 20040080);
    CHECK_EQ(rd.end.sampler_cpu_ns, 40000);
    rd_free(&rd);
}

const t_case t_writer[] = {
    {"writer: header layout", header_layout},
    {"writer: module layout", module_layout},
    {"writer: thread, server and end layout", thread_server_end_layout},
    {"writer: sample layout", sample_layout},
    {"writer: FULL leaves the buffer unchanged", full_is_all_or_nothing},
    {"writer: long strings are truncated", long_strings_truncated},
    {"writer: bad arguments", bad_arguments},
    {"writer: round trip through the reader", round_trip},
    {NULL, NULL},
};
