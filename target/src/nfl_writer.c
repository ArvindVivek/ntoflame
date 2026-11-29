/* NFL1 record encoder. See nfl_writer.h and nfl_format.h.
 *
 * Every integer is written byte by byte, little endian, so the output does
 * not depend on host byte order or struct padding. */
#include "nfl_writer.h"

#include <string.h>

#define PREFIX_BYTES 4u /* u8 type, u8 reserved, u16 payload length */

static uint8_t *w8(uint8_t *p, uint8_t v) {
    p[0] = v;
    return p + 1;
}

static uint8_t *w16(uint8_t *p, uint16_t v) {
    p[0] = (uint8_t)(v & 0xffu);
    p[1] = (uint8_t)(v >> 8);
    return p + 2;
}

static uint8_t *w32(uint8_t *p, uint32_t v) {
    unsigned i;
    for (i = 0; i < 4; i++) p[i] = (uint8_t)(v >> (8u * i));
    return p + 4;
}

static uint8_t *w64(uint8_t *p, uint64_t v) {
    unsigned i;
    for (i = 0; i < 8; i++) p[i] = (uint8_t)(v >> (8u * i));
    return p + 8;
}

static uint8_t *wstr(uint8_t *p, const char *s, size_t n) {
    p = w16(p, (uint16_t)n);
    memcpy(p, s, n);
    return p + n;
}

/* strlen capped at NFL_STR_MAX, so an unterminated or huge string is cut. */
static size_t str_len(const char *s) {
    size_t n = 0;
    while (n < NFL_STR_MAX && s[n] != '\0') n++;
    return n;
}

static int buf_ok(const nfl_buf *b) {
    return b != NULL && b->data != NULL && b->len <= b->cap;
}

/* Reserve room for one record; NULL when it does not fit. */
static uint8_t *begin(nfl_buf *b, size_t total) {
    if (b->cap - b->len < total) return NULL;
    return b->data + b->len;
}

static uint8_t *prefix(uint8_t *p, unsigned type, size_t payload) {
    p = w8(p, (uint8_t)type);
    p = w8(p, 0);
    return w16(p, (uint16_t)payload);
}

void nfl_buf_init(nfl_buf *b, uint8_t *mem, size_t cap) {
    b->data = mem;
    b->len = 0;
    b->cap = cap;
}

void nfl_buf_reset(nfl_buf *b) { b->len = 0; }

int nfl_put_header(nfl_buf *b, const nfl_header *h) {
    uint8_t *p;
    if (!buf_ok(b) || h == NULL) return NFL_W_INVAL;
    if ((p = begin(b, NFL_HEADER_BYTES)) == NULL) return NFL_W_FULL;
    memcpy(p, NFL_MAGIC, 4);
    p += 4;
    p = w16(p, (uint16_t)NFL_VERSION);
    p = w16(p, h->mode);
    p = w32(p, h->pid);
    p = w32(p, h->hz);
    p = w64(p, h->start_ns);
    p = w32(p, h->jitter_pct);
    p = w32(p, h->ncpu);
    p = w32(p, h->flags);
    p = w32(p, h->seed);
    (void)w64(p, 0);
    b->len += NFL_HEADER_BYTES;
    return NFL_W_OK;
}

int nfl_put_module(nfl_buf *b, const nfl_module *m) {
    size_t n, payload;
    uint8_t *p;
    if (!buf_ok(b) || m == NULL || m->path == NULL) return NFL_W_INVAL;
    n = str_len(m->path);
    payload = NFL_MODULE_FIXED_BYTES + 2u + n;
    if ((p = begin(b, PREFIX_BYTES + payload)) == NULL) return NFL_W_FULL;
    p = prefix(p, NFL_REC_MODULE, payload);
    p = w64(p, m->vaddr);
    p = w64(p, m->size);
    p = w64(p, m->file_offset);
    p = w32(p, m->prot);
    memcpy(p, m->build_id, 20);
    p += 20;
    (void)wstr(p, m->path, n);
    b->len += PREFIX_BYTES + payload;
    return NFL_W_OK;
}

static int put_id_str(nfl_buf *b, unsigned type, uint32_t id, const char *s) {
    size_t n, payload;
    uint8_t *p;
    if (!buf_ok(b) || s == NULL) return NFL_W_INVAL;
    n = str_len(s);
    payload = 4u + 2u + n;
    if ((p = begin(b, PREFIX_BYTES + payload)) == NULL) return NFL_W_FULL;
    p = prefix(p, type, payload);
    p = w32(p, id);
    (void)wstr(p, s, n);
    b->len += PREFIX_BYTES + payload;
    return NFL_W_OK;
}

int nfl_put_thread(nfl_buf *b, uint32_t tid, const char *name) {
    return put_id_str(b, NFL_REC_THREAD, tid, name);
}

int nfl_put_server(nfl_buf *b, uint32_t pid, const char *name) {
    return put_id_str(b, NFL_REC_SERVER, pid, name);
}

int nfl_put_sample(nfl_buf *b, const nfl_sample *s, const uint64_t *frames) {
    size_t payload;
    unsigned i;
    uint8_t *p;
    if (!buf_ok(b) || s == NULL || s->nframes > NFL_MAX_FRAMES) return NFL_W_INVAL;
    if (s->nframes > 0 && frames == NULL) return NFL_W_INVAL;
    payload = NFL_SAMPLE_FIXED_BYTES + 8u * (size_t)s->nframes;
    if ((p = begin(b, PREFIX_BYTES + payload)) == NULL) return NFL_W_FULL;
    p = prefix(p, NFL_REC_SAMPLE, payload);
    p = w64(p, s->t_ns);
    p = w32(p, s->tid);
    p = w8(p, s->state);
    p = w8(p, s->flags);
    p = w8(p, s->priority);
    p = w8(p, 0);
    p = w16(p, s->last_cpu);
    p = w16(p, s->nframes);
    p = w32(p, (uint32_t)s->blocked_pid);
    p = w32(p, (uint32_t)s->blocked_chid);
    p = w32(p, 0);
    for (i = 0; i < s->nframes; i++) p = w64(p, frames[i]);
    b->len += PREFIX_BYTES + payload;
    return NFL_W_OK;
}

int nfl_put_end(nfl_buf *b, const nfl_end *e) {
    uint8_t *p;
    if (!buf_ok(b) || e == NULL) return NFL_W_INVAL;
    if ((p = begin(b, PREFIX_BYTES + NFL_END_BYTES)) == NULL) return NFL_W_FULL;
    p = prefix(p, NFL_REC_END, NFL_END_BYTES);
    p = w64(p, e->ticks);
    p = w64(p, e->samples);
    p = w64(p, e->dropped);
    p = w64(p, e->elapsed_ns);
    p = w64(p, e->sampler_cpu_ns);
    (void)w64(p, 0);
    b->len += PREFIX_BYTES + NFL_END_BYTES;
    return NFL_W_OK;
}
