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

static long number(const char *s, const char *e) {
    unsigned long v = 0;
    int neg = 0;
    while (s < e && (*s == ' ' || *s == '\t' || *s == '\n' || *s == '\v' || *s == '\f' || *s == '\r')) s++;
    if (s < e && (*s == '+' || *s == '-')) {
        neg = *s == '-';
        s++;
    }
    if (s >= e || *s < '0' || *s > '9') return 0;
    while (s < e && *s >= '0' && *s <= '9') {
        v = v * 10 + (unsigned long)(*s - '0');
        s++;
    }
    return neg ? (long)(0UL - v) : (long)v;
}

#define HASH_SIZE 8192
static int htab[HASH_SIZE]; /* group index + 1, 0 = empty */

/* Returns the group with this key, adding it if it is new. */
static struct group *find_group(const char *key) {
    unsigned long h = 2166136261UL;
    const unsigned char *p;
    size_t slot;
    for (p = (const unsigned char *)key; *p; p++) h = ((h ^ *p) * 16777619UL) & 0xffffffffUL;
    slot = (size_t)(h & (HASH_SIZE - 1));
    while (htab[slot] != 0) {
        struct group *g = &groups[htab[slot] - 1];
        if (strcmp(g->key, key) == 0) return g;
        slot = (slot + 1) & (HASH_SIZE - 1);
    }
    if (ngroups == MAX_GROUPS || strlen(key) >= KEY_MAX) return NULL;
    memset(&groups[ngroups], 0, sizeof groups[ngroups]);
    strcpy(groups[ngroups].key, key);
    htab[slot] = ngroups + 1;
    return &groups[ngroups++];
}

static int cmp_group(const void *a, const void *b) {
    return strcmp(((const struct group *)a)->key, ((const struct group *)b)->key);
}

static void sort_groups(void) {
    if (ngroups > 1) qsort(groups, (size_t)ngroups, sizeof groups[0], cmp_group);
}

static int add_record(const char *line, size_t e0, size_t e1, size_t e2, size_t e3) {
    size_t st[4], en[4], klen;
    char key[KEY_MAX];
    struct group *g;
    long q;
    st[0] = 0;
    en[0] = e0;
    st[1] = e0 + 1;
    en[1] = e1;
    st[2] = e1 + 1;
    en[2] = e2;
    st[3] = e2 + 1;
    en[3] = e3;
    klen = (en[0] - st[0]) + 1 + (en[1] - st[1]);
    if (klen >= KEY_MAX) return 0;
    memcpy(key, line + st[0], en[0] - st[0]);
    key[en[0] - st[0]] = ',';
    memcpy(key + (en[0] - st[0]) + 1, line + st[1], en[1] - st[1]);
    key[klen] = '\0';
    g = find_group(key);
    if (g == NULL) return 0;
    q = number(line + st[2], line + en[2]);
    g->records++;
    g->quantity += q;
    g->total += q * number(line + st[3], line + en[3]);
    return 1;
}

long tally_run(const char *csv, size_t len, char *out, size_t cap) {
    size_t pos = 0, used = 0;
    int i;
    ngroups = 0;
    memset(htab, 0, sizeof htab);
    while (pos < len) {
        const char *s = csv + pos;
        size_t rem = len - pos, n, j = 0;
        size_t c[4] = {0, 0, 0, 0};
        int nc = 0;
        while (j < rem && s[j] != '\n') {
            if (s[j] == ',') {
                c[nc++] = j;
                if (nc == 4) break;
            }
            j++;
        }
        if (nc == 4) {
            const char *nl = memchr(s + j, '\n', rem - j);
            n = nl != NULL ? (size_t)(nl - s) : rem;
        } else {
            n = j;
        }
        if (n > 0) {
            if (nc < 3) return -1;
            if (!add_record(s, c[0], c[1], c[2], nc == 4 ? c[3] : n)) return -1;
        }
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
