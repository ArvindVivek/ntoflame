/* M1.2: the frame-pointer walker on synthetic stacks. */
#include <string.h>

#include "nfl_fpwalk.h"
#include "t.h"

#define BASE 0x7ffd00000000ull /* address of stk[0] */
#define IP 0x401310ull
#define RA 0x401230ull         /* return addresses inside the exec ranges */
#define RB 0x401120ull
#define RC 0x7f0000001040ull
#define NOEXEC 0x12345678ull

static uint8_t stk[1024];
static const nfl_range exec_r[] = {{0x400000, 0x410000}, {0x7f0000001000ull, 0x7f0000010000ull}};
static const nfl_exec_map exec = {exec_r, 2};

static void put(uint64_t addr, uint64_t v) {
    unsigned i;
    for (i = 0; i < 8; i++) stk[addr - BASE + i] = (uint8_t)(v >> (8u * i));
}

static nfl_stack_view view(size_t len) {
    nfl_stack_view v;
    v.data = stk;
    v.base = BASE;
    v.len = len;
    v.top = 0; /* stack top unknown: every bad chain end is a cut */
    return v;
}

/* Frame record at fp: [fp] = next, [fp + 8] = ret. */
static void rec(uint64_t fp, uint64_t next, uint64_t ret) {
    put(fp, next);
    put(fp + 8, ret);
}

static void reset(void) { memset(stk, 0, sizeof stk); }

static void exec_lookup(void) {
    const nfl_exec_map empty = {NULL, 0};
    CHECK(nfl_exec_contains(&exec, 0x400000));
    CHECK(nfl_exec_contains(&exec, 0x40ffff));
    CHECK(!nfl_exec_contains(&exec, 0x410000));
    CHECK(!nfl_exec_contains(&exec, 0x3fffff));
    CHECK(nfl_exec_contains(&exec, 0x7f0000001000ull));
    CHECK(!nfl_exec_contains(&exec, 0x7f0000000fffull));
    CHECK(!nfl_exec_contains(&exec, 0x7f0000010000ull));
    CHECK(!nfl_exec_contains(&exec, 0x500000));
    CHECK(!nfl_exec_contains(&empty, 0x400000));
    CHECK(!nfl_exec_contains(NULL, 0x400000));
}

static void good_chain(void) {
    nfl_stack_view v;
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    rec(BASE + 0x40, BASE + 0x80, RA);
    rec(BASE + 0x80, BASE + 0xc0, RB);
    rec(BASE + 0xc0, 0, RC);
    v = view(0x100);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 4);
    CHECK_EQ(f[0], IP);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(f[2], RB);
    CHECK_EQ(f[3], RC);
    CHECK_EQ(fl, 0); /* [sp] is 0, not executable: no bridge */
}

static void fp_zero_is_clean(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[4];
    uint8_t fl = 0;
    reset();
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, 0, 1, f, 4, &fl), 1);
    CHECK_EQ(f[0], IP);
    CHECK_EQ(fl, 0);
}

static void ip_kept_when_not_exec(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[4];
    uint8_t fl = 0;
    reset();
    rec(BASE + 0x40, 0, RA);
    CHECK_EQ(nfl_fpwalk(&v, &exec, NOEXEC, BASE, BASE + 0x40, 1, f, 4, &fl), 2);
    CHECK_EQ(f[0], NOEXEC);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(fl, 0);
}

static void misaligned_fp(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    rec(BASE + 0x44, 0, RA);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x44, 1, f, 8, &fl);
    CHECK_EQ(n, 1);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    /* Misaligned further up: frames before it are kept. */
    reset();
    rec(BASE + 0x40, BASE + 0x83, RA);
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 2);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
}

static void loop_and_backwards(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    rec(BASE + 0x40, BASE + 0x40, RA); /* points at itself */
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 2);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    reset();
    rec(BASE + 0x40, BASE + 0x80, RA);
    rec(BASE + 0x80, BASE + 0x40, RB); /* goes back down: a two-frame loop */
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 3);
    CHECK_EQ(f[2], RB);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
}

static void non_exec_return(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    rec(BASE + 0x40, BASE + 0x80, RA);
    rec(BASE + 0x80, 0, NOEXEC);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 2);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
}

/* The window ends where a guard page would: the chain runs off it. */
static void chain_off_the_view(void) {
    nfl_stack_view v;
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    rec(BASE + 0x40, BASE + 0x78, RA);
    rec(BASE + 0x78, 0, RB); /* [0x78, 0x88) crosses a 0x80-byte view */
    v = view(0x80);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 2);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    v = view(0x88); /* one byte more and it fits */
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 3);
    CHECK_EQ(f[2], RB);
    CHECK_EQ(fl, 0);
    /* fp far above the view, and fp below sp. */
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x100000, 1, f, 8, &fl);
    CHECK_EQ(n, 1);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE + 0x48, BASE + 0x40, 0, f, 8, &fl);
    CHECK_EQ(n, 1);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    /* An empty view (no stack read) truncates any chain. */
    v = view(0);
    fl = 0;
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl), 1);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
}

static void max_frames(void) {
    nfl_stack_view v = view(sizeof stk);
    uint64_t f[16];
    uint8_t fl = 0;
    unsigned n, k;
    reset();
    for (k = 0; k < 10; k++) rec(BASE + 0x20 + 0x20 * k, k == 9 ? 0 : BASE + 0x40 + 0x20 * k, RA + k);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x20, 1, f, 4, &fl);
    CHECK_EQ(n, 4);
    CHECK_EQ(f[3], RA + 2);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x20, 1, f, 11, &fl); /* exactly fits */
    CHECK_EQ(n, 11);
    CHECK_EQ(f[10], RA + 9);
    CHECK_EQ(fl, 0);
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x20, 1, f, 10, &fl); /* one short */
    CHECK_EQ(n, 10);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x20, 1, f, 1, &fl);
    CHECK_EQ(n, 1);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
}

/* A frameless leaf: its return address sits at [sp], fp is the caller's. */
static void bridge_from_sp(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    put(BASE, RA);
    rec(BASE + 0x40, 0, RB);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 3);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(f[2], RB);
    CHECK_EQ(fl, NFL_SF_BRIDGED);
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 0, f, 8, &fl); /* bridge off */
    CHECK_EQ(n, 2);
    CHECK_EQ(f[1], RB);
    CHECK_EQ(fl, 0);
}

static void bridge_no_duplicate(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    unsigned n;
    reset();
    put(BASE, RA);
    rec(BASE + 0x40, BASE + 0x80, RA); /* first chain frame repeats [sp] */
    rec(BASE + 0x80, 0, RB);
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl);
    CHECK_EQ(n, 3);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(f[2], RB);
    CHECK_EQ(fl, NFL_SF_BRIDGED);
    /* Without the bridge the same chain shows RA once from the chain. */
    fl = 0;
    n = nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 0, f, 8, &fl);
    CHECK_EQ(n, 3);
    CHECK_EQ(f[1], RA);
    CHECK_EQ(f[2], RB);
}

static void bridge_rejected(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    reset();
    put(BASE, IP); /* equal to ip */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, 0, 1, f, 8, &fl), 1);
    CHECK_EQ(fl, 0);
    put(BASE, NOEXEC); /* not executable */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, 0, 1, f, 8, &fl), 1);
    CHECK_EQ(fl, 0);
    put(BASE + 0xf8, RA); /* sp whose word runs off the view */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE + 0xfc, 0, 1, f, 8, &fl), 1);
    CHECK_EQ(fl, 0);
    put(BASE, RA); /* max 1 leaves no room for the bridge */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, 0, 1, f, 1, &fl), 1);
    CHECK_EQ(fl, 0);
}

static void flags_are_ored(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = NFL_SF_HELD;
    reset();
    put(BASE, RA);
    rec(BASE + 0x40, BASE + 0x40, RB);
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl), 3);
    CHECK_EQ(fl, NFL_SF_HELD | NFL_SF_BRIDGED | NFL_SF_TRUNCATED);
}

/* A pthread's entry frame on QNX: the fp saved in it is whatever libc's thread
 * entry left in rbp. Near the top of the stack that ends the chain cleanly;
 * the same bad fp deep in the stack is still a cut. */
static void thread_entry_near_top(void) {
    nfl_stack_view v = view(0x100);
    uint64_t f[8];
    uint8_t fl = 0;
    reset();
    rec(BASE + 0x40, BASE + 0x80, RA);
    rec(BASE + 0x80, 0x1234567, RB); /* garbage fp, outside the view */
    v.top = BASE + 0x100 + 0x700;    /* entry frame 0x780 below the top */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl), 3);
    CHECK_EQ(f[2], RB);
    CHECK_EQ(fl, 0);
    rec(BASE + 0x80, BASE + 0x40, RB); /* garbage fp that points backwards */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl), 3);
    CHECK_EQ(fl, 0);
    rec(BASE + 0x80, BASE + 0xc0, RB); /* garbage fp to a frame with no return address */
    rec(BASE + 0xc0, 0, NOEXEC);
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl), 3);
    CHECK_EQ(fl, 0);
    v.top = BASE + 0x100 + 2u * NFL_ROOT_SLACK; /* same chain, far from the top */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, BASE + 0x40, 1, f, 8, &fl), 3);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
    fl = 0;
    v.top = BASE + 0x100 + 0x700; /* near the top, but no frame was accepted */
    CHECK_EQ(nfl_fpwalk(&v, &exec, IP, BASE, 0x1234567, 1, f, 8, &fl), 1);
    CHECK_EQ(fl, NFL_SF_TRUNCATED);
}

const t_case t_fpwalk[] = {
    {"fpwalk: exec range lookup", exec_lookup},
    {"fpwalk: good chain", good_chain},
    {"fpwalk: fp 0 stops cleanly", fp_zero_is_clean},
    {"fpwalk: ip kept even when not executable", ip_kept_when_not_exec},
    {"fpwalk: misaligned fp truncates", misaligned_fp},
    {"fpwalk: loop and backwards fp truncate", loop_and_backwards},
    {"fpwalk: non-exec return truncates", non_exec_return},
    {"fpwalk: chain running off the view truncates", chain_off_the_view},
    {"fpwalk: max frames", max_frames},
    {"fpwalk: bridge from [sp]", bridge_from_sp},
    {"fpwalk: bridged frame not written twice", bridge_no_duplicate},
    {"fpwalk: bridge rejected when not a return address", bridge_rejected},
    {"fpwalk: flags are ORed in", flags_are_ored},
    {"fpwalk: a bad chain end near the stack top is the thread entry", thread_entry_near_top},
    {NULL, NULL},
};
