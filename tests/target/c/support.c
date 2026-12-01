/* Test-only helpers: a growing memory sink and a backend wrapper that can
 * inject the failures a real target produces. */
#include <stdlib.h>
#include <string.h>

#include "t.h"

int t_sink_fn(void *ctx, const void *data, size_t len) {
    t_sink *s = ctx;
    s->calls++;
    if (s->stop != NULL && s->stop_at != 0 && s->calls == s->stop_at) *s->stop = 1;
    if (s->fail_from != 0 &&
        (s->fail_once ? s->calls == s->fail_from : s->calls >= s->fail_from))
        return -1;
    if (s->cap - s->len < len) {
        size_t cap = s->cap ? s->cap : 4096u;
        uint8_t *p;
        while (cap - s->len < len) cap *= 2u;
        if ((p = realloc(s->data, cap)) == NULL) return -1;
        s->data = p;
        s->cap = cap;
    }
    memcpy(s->data + s->len, data, len);
    s->len += len;
    return 0;
}

void t_sink_free(t_sink *s) {
    free(s->data);
    memset(s, 0, sizeof *s);
}

static int w_thread_next(void *ctx, uint32_t tid, nfl_thread_status *out) {
    t_wrap *w = ctx;
    int rc = w->inner.ops->thread_next(w->inner.ctx, tid, out);
    if (rc == NFL_B_OK && w->zero_stack_bounds) {
        out->stkbase = 0;
        out->stksize = 0;
    }
    if (rc == NFL_B_OK && w->running_as_ready && out->state == NFL_ST_RUNNING) out->state = NFL_ST_READY;
    return rc;
}

static int w_thread_name(void *ctx, uint32_t tid, char *buf, size_t len) {
    t_wrap *w = ctx;
    if (w->rename_at_ns != 0 && w->inner.ops->now_ns(w->inner.ctx) >= w->rename_at_ns) {
        size_t n = strlen(w->rename_to);
        if (n >= len) n = len - 1;
        memcpy(buf, w->rename_to, n);
        buf[n] = '\0';
        return NFL_B_OK;
    }
    return w->inner.ops->thread_name(w->inner.ctx, tid, buf, len);
}

static int w_hold(void *ctx, uint32_t tid) {
    t_wrap *w = ctx;
    if (w->hold_fails) return NFL_B_ERR;
    return w->inner.ops->hold(w->inner.ctx, tid);
}

static int w_release(void *ctx, uint32_t tid) {
    t_wrap *w = ctx;
    return w->inner.ops->release(w->inner.ctx, tid);
}

static int w_get_regs(void *ctx, uint32_t tid, nfl_regs *out) {
    t_wrap *w = ctx;
    return w->inner.ops->get_regs(w->inner.ctx, tid, out);
}

static long w_read_mem(void *ctx, uint64_t addr, void *buf, size_t len) {
    t_wrap *w = ctx;
    if (w->nreads < sizeof w->read_sizes / sizeof w->read_sizes[0]) w->read_sizes[w->nreads] = len;
    w->nreads++;
    if (w->read_faults) return NFL_B_FAULT;
    return w->inner.ops->read_mem(w->inner.ctx, addr, buf, len);
}

static int w_maps(void *ctx, nfl_map *out, int max) {
    t_wrap *w = ctx;
    return w->inner.ops->maps(w->inner.ctx, out, max);
}

static int w_server_name(void *ctx, int32_t pid, char *buf, size_t len) {
    t_wrap *w = ctx;
    return w->inner.ops->server_name(w->inner.ctx, pid, buf, len);
}

static uint64_t w_now_ns(void *ctx) {
    t_wrap *w = ctx;
    return w->inner.ops->now_ns(w->inner.ctx);
}

static int w_sleep_until(void *ctx, uint64_t d) {
    t_wrap *w = ctx;
    return w->inner.ops->sleep_until(w->inner.ctx, d);
}

static uint64_t w_self_cpu_ns(void *ctx) {
    t_wrap *w = ctx;
    return w->inner.ops->self_cpu_ns(w->inner.ctx);
}

static const nfl_backend_ops w_ops = {
    w_thread_next, w_thread_name, w_hold,        w_release,     w_get_regs,    w_read_mem,
    w_maps,        w_server_name, w_now_ns,      w_sleep_until, w_self_cpu_ns, NULL,
};

nfl_backend t_wrap_init(t_wrap *w, nfl_backend inner) {
    nfl_backend b;
    memset(w, 0, sizeof *w);
    w->inner = inner;
    w->ops = w_ops;
    b.ops = &w->ops;
    b.ctx = w;
    return b;
}
