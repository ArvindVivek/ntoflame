/* tally: reads sales records and writes one total per (region, product).
 *
 * Input: CSV text, one record per line: region,product,quantity,price_cents
 * Output: one line per group, sorted by "region,product":
 *         region,product,records,quantity,total_cents
 *
 * This header and bench.c are frozen: the tune loop may change tally.c only. */
#ifndef TALLY_H
#define TALLY_H

#include <stddef.h>

/* Returns the number of bytes written to out, or -1 on a bad record or when
 * out is too small. */
long tally_run(const char *csv, size_t len, char *out, size_t cap);

#endif
