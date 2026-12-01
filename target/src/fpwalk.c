/* Frame-pointer walker. See nfl_fpwalk.h and docs/design.md 5.
 *
 * Every read goes through view_u64, which bounds-checks against the copied
 * stack window, so no target address is ever dereferenced. */
#include "nfl_fpwalk.h"

#include "nfl_format.h"

int nfl_exec_contains(const nfl_exec_map *x, uint64_t addr) {
    size_t lo = 0, hi;
    if (x == NULL || x->r == NULL) return 0;
    hi = x->n;
    while (lo < hi) {
        size_t mid = lo + (hi - lo) / 2;
        if (addr < x->r[mid].lo) {
            hi = mid;
        } else if (addr >= x->r[mid].hi) {
            lo = mid + 1;
        } else {
            return 1;
        }
    }
    return 0;
}

/* True when [addr, addr + n) lies inside the view; overflow-safe. */
static int in_view(const nfl_stack_view *v, uint64_t addr, uint64_t n) {
    uint64_t off;
    if (v == NULL || v->data == NULL || addr < v->base) return 0;
    off = addr - v->base;
    return off <= (uint64_t)v->len && (uint64_t)v->len - off >= n;
}

/* Little-endian u64 at addr; the caller has checked in_view. */
static uint64_t view_u64(const nfl_stack_view *v, uint64_t addr) {
    const uint8_t *p = v->data + (size_t)(addr - v->base);
    uint64_t x = 0;
    unsigned i;
    for (i = 0; i < 8; i++) x |= (uint64_t)p[i] << (8u * i);
    return x;
}

/* True when the frame record at last (the last one accepted) is close enough
 * to the top of the thread's stack to be the thread's entry frame. */
static int at_root(const nfl_stack_view *v, uint64_t last) {
    return v != NULL && v->top != 0 && last != 0 && last < v->top &&
           v->top - last <= NFL_ROOT_SLACK;
}

unsigned nfl_fpwalk(const nfl_stack_view *stack, const nfl_exec_map *exec, uint64_t ip,
                    uint64_t sp, uint64_t fp, int bridge, uint64_t *frames, unsigned max,
                    uint8_t *flags) {
    unsigned n = 0;
    uint8_t f = 0;
    int dedup = 0; /* the next chain return address may repeat the bridged frame */
    uint64_t last = 0; /* address of the last frame record accepted */
    if (frames == NULL || max == 0) return 0;
    frames[n++] = ip;

    if (bridge && n < max && in_view(stack, sp, 8)) {
        uint64_t cand = view_u64(stack, sp);
        if (cand != ip && nfl_exec_contains(exec, cand)) {
            frames[n++] = cand;
            f |= NFL_SF_BRIDGED;
            dedup = 1;
        }
    }

    while (fp != 0) {
        uint64_t ret, next;
        if (n >= max) {
            f |= NFL_SF_TRUNCATED;
            break;
        }
        if ((fp & 7u) != 0 || fp < sp || !in_view(stack, fp, 16)) {
            if (!at_root(stack, last)) f |= NFL_SF_TRUNCATED;
            break;
        }
        ret = view_u64(stack, fp + 8);
        next = view_u64(stack, fp);
        if (!nfl_exec_contains(exec, ret)) {
            if (!at_root(stack, last)) f |= NFL_SF_TRUNCATED;
            break;
        }
        /* Only the first chain frame can duplicate the bridge: deeper repeats
         * are real (recursion returns to the same call site many times). */
        if (!(dedup && ret == frames[1])) frames[n++] = ret;
        dedup = 0;
        last = fp;
        if (next != 0 && next <= fp) {
            if (!at_root(stack, last)) f |= NFL_SF_TRUNCATED;
            break;
        }
        fp = next;
    }

    if (flags != NULL) *flags |= f;
    return n;
}
