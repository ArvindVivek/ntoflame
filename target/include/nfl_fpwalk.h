/* Frame-pointer walker (frozen contract, 2026-11-28). See docs/design.md 5.
 *
 * Pure function over a stack snapshot already copied into our own memory:
 * it never dereferences a target address, so a corrupt chain cannot crash
 * the agent. x86_64 frame layout: [fp] = caller's fp, [fp + 8] = return
 * address.
 */
#ifndef NFL_FPWALK_H
#define NFL_FPWALK_H

#include <stddef.h>
#include <stdint.h>

/* One executable range [lo, hi). */
typedef struct nfl_range {
    uint64_t lo;
    uint64_t hi;
} nfl_range;

/* Executable ranges sorted by lo, not overlapping. */
typedef struct nfl_exec_map {
    const nfl_range *r;
    size_t n;
} nfl_exec_map;

/* Bytes [base, base + len) of the target's stack, copied from sp upward.
 * top is the address just past the thread's whole stack (stkbase + stksize),
 * or 0 when it is not known. */
typedef struct nfl_stack_view {
    const uint8_t *data;
    uint64_t base;
    size_t len;
    uint64_t top;
} nfl_stack_view;

/* A chain that goes bad this close to the top of the stack has reached the
 * thread's entry frame. Measured on QNX 8.0 (2026-11-30): the frame of a
 * pthread start routine sits 1,952 bytes below the top, and the fp saved in it
 * is not 0 because libc's thread entry is built without frame pointers. */
#define NFL_ROOT_SLACK 4096u

int nfl_exec_contains(const nfl_exec_map *x, uint64_t addr); /* binary search */

/* Walk from the registers. frames[0] = ip always (even when ip is not
 * executable). Then, if bridge is set and the u64 at [sp] is executable and
 * differs from ip, it becomes frames[1] and NFL_SF_BRIDGED is set. Then each
 * frame: stop cleanly when the saved fp is 0 (outermost frame); otherwise
 * require fp 8-byte aligned, fp >= sp, [fp, fp + 16) inside the view, the
 * return address executable, and the next fp strictly greater than this fp.
 * Any failed check, or reaching max frames with a chain left, stops the walk
 * and sets NFL_SF_TRUNCATED, with one exception: when the last frame accepted
 * lies within NFL_ROOT_SLACK bytes of stack->top, a bad saved fp or return
 * address after it is the end of the chain (the thread's entry frame), not a
 * cut. A return address equal to the bridged frame 1 is not written twice. Returns the frame count (>= 1, <= max) and ORs the
 * NFL_SF_* bits into *flags. max must be >= 1. */
unsigned nfl_fpwalk(const nfl_stack_view *stack, const nfl_exec_map *exec, uint64_t ip,
                    uint64_t sp, uint64_t fp, int bridge, uint64_t *frames, unsigned max,
                    uint8_t *flags);

#endif /* NFL_FPWALK_H */
