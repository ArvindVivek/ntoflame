/* The frozen benchmark for tally. The tune loop never changes this file.
 *
 *   tally-bench             one run; prints the hashes and the run's own time
 *   tally-bench --loop S    repeats the run for S seconds (to be profiled)
 *
 * The input is made here from a fixed seed, so it is the same on every
 * machine. One line comes out:
 *
 *   input_hash=<16 hex> output_hash=<16 hex> time_ns=<n>
 *
 * frozen.json holds the two hashes. A patch that changes either is refused
 * whatever its speed. time_ns is the time inside tally_run for one run (the
 * last one with --loop), from the monotonic clock. */
#include "tally.h"

#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#define RECORDS 60000
#define REGIONS 50
#define PRODUCTS 40
#define SEED UINT64_C(20261130)
#define LINE_MAX_LEN 40
#define OUT_CAP (1u << 20)

static uint64_t next(uint64_t *s) {
    *s = *s * UINT64_C(6364136223846793005) + UINT64_C(1442695040888963407);
    return *s >> 33;
}

static uint64_t fnv(const char *p, size_t n) {
    uint64_t h = UINT64_C(0xcbf29ce484222325);
    size_t i;
    for (i = 0; i < n; i++) {
        h ^= (unsigned char)p[i];
        h *= UINT64_C(0x100000001b3);
    }
    return h;
}

static uint64_t now_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t)ts.tv_sec * UINT64_C(1000000000) + (uint64_t)ts.tv_nsec;
}

int main(int argc, char **argv) {
    uint64_t seed = SEED, start, t0 = 0, t1 = 0, loop_ns = 0;
    char *csv = malloc((size_t)RECORDS * LINE_MAX_LEN), *out = malloc(OUT_CAP);
    size_t len = 0;
    long n = 0;
    int i;
    if (argc == 3 && strcmp(argv[1], "--loop") == 0) {
        loop_ns = (uint64_t)atoi(argv[2]) * UINT64_C(1000000000);
    } else if (argc != 1) {
        fprintf(stderr, "usage: tally-bench [--loop SECONDS]\n");
        return 2;
    }
    if (csv == NULL || out == NULL) return 2;
    for (i = 0; i < RECORDS; i++) {
        unsigned region = (unsigned)(next(&seed) % REGIONS), product = (unsigned)(next(&seed) % PRODUCTS);
        unsigned quantity = 1 + (unsigned)(next(&seed) % 20), price = 100 + (unsigned)(next(&seed) % 9900);
        len += (size_t)snprintf(csv + len, LINE_MAX_LEN, "region-%02u,prod-%02u,%u,%u\n", region, product, quantity,
                                price);
    }
    start = now_ns();
    do {
        t0 = now_ns();
        n = tally_run(csv, len, out, OUT_CAP);
        t1 = now_ns();
        if (n < 0) {
            fprintf(stderr, "tally_run failed\n");
            return 1;
        }
    } while (t1 - start < loop_ns);
    printf("input_hash=%016" PRIx64 " output_hash=%016" PRIx64 " time_ns=%" PRIu64 "\n", fnv(csv, len),
           fnv(out, (size_t)n), t1 - t0);
    return 0;
}
