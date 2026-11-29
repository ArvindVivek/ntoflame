/* NFL1 record encoder (frozen contract, 2026-11-28).
 *
 * Encodes the records of nfl_format.h into a caller-owned buffer, little
 * endian, with no allocation. Each nfl_put_* appends one whole record or
 * nothing: when the record does not fit it returns NFL_W_FULL and leaves the
 * buffer unchanged, so the caller can flush and retry. Strings longer than
 * NFL_STR_MAX are cut at NFL_STR_MAX bytes.
 */
#ifndef NFL_WRITER_H
#define NFL_WRITER_H

#include <stddef.h>
#include <stdint.h>

#include "nfl_format.h"

#define NFL_W_OK 0
#define NFL_W_FULL (-1)   /* record does not fit; buffer unchanged */
#define NFL_W_INVAL (-2)  /* bad argument (nframes > NFL_MAX_FRAMES, NULL pointer) */

/* Longest string written. 1024 covers any QNX path a thread name or exefile
 * will hold, and keeps a MODULE record well under the u16 length limit. */
#define NFL_STR_MAX 1024u

/* Largest possible record, prefix included: a SAMPLE with NFL_MAX_FRAMES
 * frames (4 + 32 + 64 * 8 = 548 bytes). A buffer at least this big can
 * always take one more record after a flush. */
#define NFL_REC_MAX_BYTES (4u + NFL_SAMPLE_FIXED_BYTES + 8u * NFL_MAX_FRAMES)

typedef struct nfl_buf {
    uint8_t *data;
    size_t len; /* bytes used */
    size_t cap; /* bytes available */
} nfl_buf;

typedef struct nfl_module {
    uint64_t vaddr;
    uint64_t size;
    uint64_t file_offset;
    uint32_t prot;        /* PROT_* bits as reported by the target */
    uint8_t build_id[20]; /* GNU build-id, zero-filled if unknown */
    const char *path;
} nfl_module;

typedef struct nfl_sample {
    uint64_t t_ns;     /* monotonic ns since the header's start */
    uint32_t tid;
    uint8_t state;     /* NFL_ST_* */
    uint8_t flags;     /* NFL_SF_* */
    uint8_t priority;
    uint16_t last_cpu;
    uint16_t nframes;  /* <= NFL_MAX_FRAMES; frames[0] is the ip */
    int32_t blocked_pid;  /* -1 when not SEND/REPLY blocked */
    int32_t blocked_chid; /* -1 when not SEND/REPLY blocked */
} nfl_sample;

typedef struct nfl_end {
    uint64_t ticks;
    uint64_t samples;
    uint64_t dropped;
    uint64_t elapsed_ns;
    uint64_t sampler_cpu_ns;
} nfl_end;

void nfl_buf_init(nfl_buf *b, uint8_t *mem, size_t cap);
void nfl_buf_reset(nfl_buf *b); /* len = 0 after a flush */

/* The header copies magic and version itself; the caller fills the rest. */
int nfl_put_header(nfl_buf *b, const nfl_header *h);
int nfl_put_module(nfl_buf *b, const nfl_module *m);
int nfl_put_thread(nfl_buf *b, uint32_t tid, const char *name);
int nfl_put_sample(nfl_buf *b, const nfl_sample *s, const uint64_t *frames);
int nfl_put_server(nfl_buf *b, uint32_t pid, const char *name);
int nfl_put_end(nfl_buf *b, const nfl_end *e);

#endif /* NFL_WRITER_H */
