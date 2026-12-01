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

#define TABLE_SIZE 8192
static int table[TABLE_SIZE]; /* group index + 1, 0 = empty */

/* Returns the group with this key, adding it if it is new. */
static struct group *find_group(const char *key) {
    unsigned long h = 5381;
    const unsigned char *p;
    size_t slot;
    for (p = (const unsigned char *)key; *p; p++) h = h * 33 + *p;
    slot = (size_t)(h & (TABLE_SIZE - 1));
    while (table[slot] != 0) {
        struct group *g = &groups[table[slot] - 1];
        if (strcmp(g->key, key) == 0) return g;
        slot = (slot + 1) & (TABLE_SIZE - 1);
    }
    if (ngroups == MAX_GROUPS || strlen(key) >= KEY_MAX) return NULL;
    memset(&groups[ngroups], 0, sizeof groups[ngroups]);
    strcpy(groups[ngroups].key, key);
    table[slot] = ngroups + 1;
    return &groups[ngroups++];
}

static int cmp_group(const void *a, const void *b) {
    return strcmp(((const struct group *)a)->key, ((const struct group *)b)->key);
}

static void sort_groups(void) {
    if (ngroups > 1) qsort(groups, (size_t)ngroups, sizeof groups[0], cmp_group);
}

static long fast_number(const char *s, const char *e) {
    unsigned long v = 0;
    int neg = 0, any = 0;
    while (s < e && (*s == ' ' || *s == '\t' || *s == '\n' || *s == '\v' || *s == '\f' || *s == '\r')) s++;
    if (s < e && (*s == '-' || *s == '+')) {
        neg = *s == '-';
        s++;
    }
    while (s < e && *s >= '0' && *s <= '9') {
        v = v * 10 + (unsigned long)(*s - '0');
        s++;
        any = 1;
    }
    if (!any) return 0;
    return neg ? -(long)v : (long)v;
}

static int add_record(const char *line, size_t len) {
    size_t st[4], en[4];
    size_t i, start = 0;
    int col = 0;
    char key[KEY_MAX];
    size_t rl, pl;
    struct group *g;
    long q;
    for (i = 0; i <= len && col < 4; i++) {
        if (i == len || line[i] == ',') {
            st[col] = start;
            en[col] = i;
            col++;
            start = i + 1;
        }
    }
    if (col < 4) return 0;
    rl = en[0] - st[0];
    pl = en[1] - st[1];
    if (rl + 1 + pl >= KEY_MAX) return 0;
    memcpy(key, line + st[0], rl);
    key[rl] = ',';
    memcpy(key + rl + 1, line + st[1], pl);
    key[rl + 1 + pl] = '\0';
    g = find_group(key);
    if (g == NULL) return 0;
    q = fast_number(line + st[2], line + en[2]);
    g->records++;
    g->quantity += q;
    g->total += q * fast_number(line + st[3], line + en[3]);
    return 1;
}

long tally_run(const char *csv, size_t len, char *out, size_t cap) {
    size_t pos = 0, used = 0;
    int i;
    ngroups = 0;
    memset(table, 0, sizeof table);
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
