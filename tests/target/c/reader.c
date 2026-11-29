/* Test-only NFL1 decoder, written straight from nfl_format.h so the writer
 * and sampler are checked against the spec, not against themselves. */
#include <stdlib.h>
#include <string.h>

#include "t.h"

typedef struct cur {
    const uint8_t *p;
    size_t len, at;
    int bad;
} cur;

static uint64_t rd_le(cur *c, unsigned n) {
    uint64_t v = 0;
    unsigned i;
    if (c->bad || c->len - c->at < n) {
        c->bad = 1;
        return 0;
    }
    for (i = 0; i < n; i++) v |= (uint64_t)c->p[c->at + i] << (8u * i);
    c->at += n;
    return v;
}

static void rd_str(cur *c, char *out) {
    size_t n = (size_t)rd_le(c, 2);
    if (c->bad || n > NFL_STR_MAX || c->len - c->at < n) {
        c->bad = 1;
        out[0] = '\0';
        return;
    }
    memcpy(out, c->p + c->at, n);
    out[n] = '\0';
    c->at += n;
}

/* Append one zeroed element to a growing array. */
static void *grow(void **arr, size_t *n, size_t size) {
    void *p = realloc(*arr, (*n + 1u) * size);
    if (p == NULL) return NULL;
    *arr = p;
    memset((char *)p + *n * size, 0, size);
    return (char *)p + (*n)++ * size;
}

int rd_parse(const uint8_t *p, size_t len, rd_stream *s) {
    cur c;
    memset(s, 0, sizeof *s);
    s->first_sample_rec = (size_t)-1;
    c.p = p;
    c.len = len;
    c.at = 0;
    c.bad = 0;
    if (len < NFL_HEADER_BYTES) return -1;
    memcpy(s->magic, p, 4);
    c.at = 4;
    s->version = (uint16_t)rd_le(&c, 2);
    s->mode = (uint16_t)rd_le(&c, 2);
    s->pid = (uint32_t)rd_le(&c, 4);
    s->hz = (uint32_t)rd_le(&c, 4);
    s->start_ns = rd_le(&c, 8);
    s->jitter_pct = (uint32_t)rd_le(&c, 4);
    s->ncpu = (uint32_t)rd_le(&c, 4);
    s->flags = (uint32_t)rd_le(&c, 4);
    s->seed = (uint32_t)rd_le(&c, 4);
    s->reserved1 = rd_le(&c, 8);
    if (memcmp(s->magic, NFL_MAGIC, 4) != 0 || s->version != NFL_VERSION) return -1;

    while (!c.bad && c.at < len) {
        unsigned type = (unsigned)rd_le(&c, 1);
        unsigned resv = (unsigned)rd_le(&c, 1);
        size_t plen = (size_t)rd_le(&c, 2), end;
        if (c.bad || resv != 0 || len - c.at < plen) return -1;
        end = c.at + plen;
        if (s->has_end) s->end_is_last = 0;
        if (type == NFL_REC_MODULE) {
            rd_module *m = grow((void **)&s->mods, &s->nmods, sizeof *m);
            if (m == NULL) return -1;
            m->vaddr = rd_le(&c, 8);
            m->size = rd_le(&c, 8);
            m->file_offset = rd_le(&c, 8);
            m->prot = (uint32_t)rd_le(&c, 4);
            if (!c.bad && len - c.at >= 20) {
                memcpy(m->build_id, p + c.at, 20);
                c.at += 20;
            } else {
                c.bad = 1;
            }
            rd_str(&c, m->path);
            s->last_module_rec = s->nrecords;
        } else if (type == NFL_REC_THREAD || type == NFL_REC_SERVER) {
            rd_named *t = type == NFL_REC_THREAD
                              ? grow((void **)&s->threads, &s->nthreads, sizeof *t)
                              : grow((void **)&s->servers, &s->nservers, sizeof *t);
            if (t == NULL) return -1;
            t->id = (uint32_t)rd_le(&c, 4);
            t->idx = s->nrecords;
            rd_str(&c, t->name);
        } else if (type == NFL_REC_SAMPLE) {
            rd_sample *x = grow((void **)&s->samples, &s->nsamples, sizeof *x);
            unsigned i;
            if (x == NULL) return -1;
            x->t_ns = rd_le(&c, 8);
            x->tid = (uint32_t)rd_le(&c, 4);
            x->state = (uint8_t)rd_le(&c, 1);
            x->flags = (uint8_t)rd_le(&c, 1);
            x->priority = (uint8_t)rd_le(&c, 1);
            x->reserved = (uint8_t)rd_le(&c, 1);
            x->last_cpu = (uint16_t)rd_le(&c, 2);
            x->nframes = (uint16_t)rd_le(&c, 2);
            x->blocked_pid = (int32_t)(uint32_t)rd_le(&c, 4);
            x->blocked_chid = (int32_t)(uint32_t)rd_le(&c, 4);
            x->reserved2 = (uint32_t)rd_le(&c, 4);
            if (x->nframes > NFL_MAX_FRAMES || plen != NFL_SAMPLE_FIXED_BYTES + 8u * x->nframes)
                return -1;
            for (i = 0; i < x->nframes; i++) x->frames[i] = rd_le(&c, 8);
            if (s->first_sample_rec == (size_t)-1) s->first_sample_rec = s->nrecords;
        } else if (type == NFL_REC_END) {
            if (plen != NFL_END_BYTES) return -1;
            s->end.ticks = rd_le(&c, 8);
            s->end.samples = rd_le(&c, 8);
            s->end.dropped = rd_le(&c, 8);
            s->end.elapsed_ns = rd_le(&c, 8);
            s->end.sampler_cpu_ns = rd_le(&c, 8);
            s->end_reserved = rd_le(&c, 8);
            s->has_end = 1;
            s->end_is_last = 1;
        }
        /* Unknown types are skipped by length, as the spec requires. */
        if (c.bad || c.at > end) return -1;
        if (type >= NFL_REC_MODULE && type <= NFL_REC_END && c.at != end) return -1;
        c.at = end;
        s->nrecords++;
    }
    return c.bad ? -1 : 0;
}

void rd_free(rd_stream *s) {
    free(s->mods);
    free(s->threads);
    free(s->servers);
    free(s->samples);
    memset(s, 0, sizeof *s);
}
