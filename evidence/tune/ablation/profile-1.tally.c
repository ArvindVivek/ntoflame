/* tally: the part the tune loop is allowed to change. See tally.h.
 *
 * It is written the slow way on purpose. Four things in here cost more than
 * they need to (docs/tune.md names them); the tune loop's job is to find
 * them from a profile and fix them without changing the output. */
#include "tally.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAX_GROUPS 4096
#define KEY_MAX 40

struct group {
    char key[KEY_MAX]; /* "region,product" */
    long records, quantity, total;
};

static struct group groups[MAX_GROUPS];
static int ngroups;

/* Parses a decimal long from s[0..n) the way sscanf "%ld" does for plain input. */
static long number(const char *s, size_t n) {
    size_t i = 0;
    int neg = 0;
    unsigned long v = 0;
    while (i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\v' || s[i] == '\f' || s[i] == '\r')) i++;
    if (i < n && (s[i] == '+' || s[i] == '-')) {
        neg = s[i] == '-';
        i++;
    }
    while (i < n && s[i] >= '0' && s[i] <= '9') {
        v = v * 10 + (unsigned long)(s[i] - '0');
        i++;
    }
    return neg ? -(long)v : (long)v;
}

#define HASH_SIZE 8192
static int slots[HASH_SIZE]; /* group index + 1, 0 means empty */

/* Returns the group with this key, adding it if it is new. */
static struct group *find_group(const char *key) {
    unsigned long h = 2166136261u;
    const unsigned char *p;
    size_t i;
    if (ngroups == 0) memset(slots, 0, sizeof slots);
    for (p = (const unsigned char *)key; *p; p++) {
        h ^= *p;
        h *= 16777619u;
    }
    i = (size_t)(h & (HASH_SIZE - 1));
    while (slots[i] != 0) {
        struct group *g = &groups[slots[i] - 1];
        if (strcmp(g->key, key) == 0) return g;
        i = (i + 1) & (HASH_SIZE - 1);
    }
    if (ngroups == MAX_GROUPS || strlen(key) >= KEY_MAX) return NULL;
    memset(&groups[ngroups], 0, sizeof groups[ngroups]);
    strcpy(groups[ngroups].key, key);
    slots[i] = ngroups + 1;
    return &groups[ngroups++];
}

static int cmp_group(const void *a, const void *b) {
    return strcmp(((const struct group *)a)->key, ((const struct group *)b)->key);
}

static void sort_groups(void) {
    qsort(groups, (size_t)ngroups, sizeof groups[0], cmp_group);
}

static int add_record(const char *line, size_t len) {
    const char *f[4];
    size_t fl[4];
    size_t i, start = 0;
    int col = 0;
    char key[KEY_MAX];
    struct group *g;
    long q;
    for (i = 0; i <= len; i++) {
        if (i == len || line[i] == ',') {
            f[col] = line + start;
            fl[col] = i - start;
            col++;
            if (col == 4) break;
            start = i + 1;
        }
    }
    if (col < 4) return 0;
    if (fl[0] + 1 + fl[1] >= KEY_MAX) return 0;
    memcpy(key, f[0], fl[0]);
    key[fl[0]] = ',';
    memcpy(key + fl[0] + 1, f[1], fl[1]);
    key[fl[0] + 1 + fl[1]] = '\0';
    g = find_group(key);
    if (g == NULL) return 0;
    q = number(f[2], fl[2]);
    g->records++;
    g->quantity += q;
    g->total += q * number(f[3], fl[3]);
    return 1;
}

long tally_run(const char *csv, size_t len, char *out, size_t cap) {
    size_t pos = 0, used = 0;
    int i;
    ngroups = 0;
    while (pos < len) {
        const char *nl = memchr(csv + pos, '\n', len - pos);
        size_t n = nl != NULL ? (size_t)(nl - (csv + pos)) : len - pos;
        if (n > 0 && !add_record(csv + pos, n)) return -1;
        pos += n + 1;
    }
    sort_groups();
    for (i = 0; i < ngroups; i++) {
        int w = snprintf(out + used, cap - used, "%s,%ld,%ld,%ld\n", groups[i].key, groups[i].records,
                         groups[i].quantity, groups[i].total);
        if (w < 0 || (size_t)w >= cap - used) return -1;
        used += (size_t)w;
    }
    return (long)used;
}
