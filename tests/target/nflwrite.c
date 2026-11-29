/* nflwrite: write one NFL1 record of each type with known values to a file.
 *
 * tests/host/roundtrip.test.ts runs it and checks every field with the
 * TypeScript reader, so the C writer and the host reader are tested against
 * each other rather than each against its own idea of the format. Values use
 * high bits, negative ids and UTF-8 on purpose.
 *
 * usage: nflwrite OUT.nfl
 */
#include <stdio.h>
#include <string.h>

#include "nfl_format.h"
#include "nfl_writer.h"

static uint8_t mem[64 * 1024];

int main(int argc, char **argv) {
    nfl_buf b;
    nfl_header h;
    nfl_module m;
    nfl_sample s;
    nfl_end e;
    char longname[NFL_STR_MAX + 100];
    uint64_t frames[3] = {0x7f0000001234ull, 0x401105ull, 0xfedcba9876543210ull};
    FILE *f;
    int i, rc = 0;

    if (argc != 2) {
        fprintf(stderr, "usage: nflwrite OUT.nfl\n");
        return 2;
    }
    nfl_buf_init(&b, mem, sizeof mem);

    memset(&h, 0, sizeof h);
    memcpy(h.magic, NFL_MAGIC, 4);
    h.version = NFL_VERSION;
    h.mode = NFL_MODE_CPU;
    h.pid = 0xfffffffeu;
    h.hz = 499;
    h.start_ns = 0x0123456789abcdefull;
    h.jitter_pct = 10;
    h.ncpu = 2;
    h.flags = NFL_HF_HOLD_AUTO | NFL_HF_READY | NFL_HF_SIM;
    h.seed = 0xdeadbeefu;
    rc |= nfl_put_header(&b, &h);

    memset(&m, 0, sizeof m);
    m.vaddr = 0x7f0000001000ull;
    m.size = 0xf000ull;
    m.file_offset = 0x1000ull;
    m.prot = 5;
    for (i = 0; i < 20; i++) m.build_id[i] = (uint8_t)(0xa0 + i);
    m.path = "/usr/lib/libc.so.6";
    rc |= nfl_put_module(&b, &m);

    rc |= nfl_put_thread(&b, 3, "w\xc3\xb6rker"); /* "wörker" */
    memset(longname, 'x', sizeof longname - 1);
    longname[sizeof longname - 1] = '\0';
    rc |= nfl_put_thread(&b, 4, longname);
    rc |= nfl_put_server(&b, 7, "devb-eide");

    memset(&s, 0, sizeof s);
    s.t_ns = 0x00000123456789abull;
    s.tid = 3;
    s.state = NFL_ST_REPLY;
    s.flags = NFL_SF_HELD | NFL_SF_BRIDGED;
    s.priority = 63;
    s.last_cpu = 1;
    s.nframes = 3;
    s.blocked_pid = 7;
    s.blocked_chid = -2;
    rc |= nfl_put_sample(&b, &s, frames);

    s.tid = 4;
    s.state = NFL_ST_RUNNING;
    s.flags = NFL_SF_IPINVAL;
    s.nframes = 0;
    s.blocked_pid = -1;
    s.blocked_chid = -1;
    rc |= nfl_put_sample(&b, &s, frames);

    e.ticks = 1000;
    e.samples = 2;
    e.dropped = 5;
    e.elapsed_ns = 2004000000ull;
    e.sampler_cpu_ns = 12345678ull;
    rc |= nfl_put_end(&b, &e);

    if (rc != NFL_W_OK) {
        fprintf(stderr, "nflwrite: encoder failed\n");
        return 1;
    }
    f = fopen(argv[1], "wb");
    if (f == NULL || fwrite(b.data, 1, b.len, f) != b.len || fclose(f) != 0) {
        fprintf(stderr, "nflwrite: cannot write %s\n", argv[1]);
        return 1;
    }
    return 0;
}
