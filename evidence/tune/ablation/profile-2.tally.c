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

static long number(const char *s, size_t n) {
    size_t i = 0;
    long v = 0;
    int neg = 0;
    while (i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\v' || s[i] == '\f' || s[i] == '\r')) i++;
    if (i < n && (s[i] == '+' || s[i] == '-')) {
        neg = s[i] == '-';
        i++;
    }
    while (i < n && s[i] >= '0' && s[i] <= '9') {
        v = v * 10 + (s[i] - '0');
        i++;
    }
    return neg ? -v : v;
}

#define HASH_SIZE 8192
static int slots[HASH_SIZE]; /* group index + 1, 0 = empty */

/* Returns the group with this key, adding it if it is new. */
static struct group *find_group(const char *key) {
    unsigned long h = 2166136261u;
    const unsigned char *p;
    size_t len;
    for (p = (const unsigned char *)key; *p; p++) {
        h ^= *p;
        h *= 16777619u;
    }
    len = (size_t)(p - (const unsigned char *)key);
    h &= HASH_SIZE - 1;
    while (slots[h] != 0) {
        struct group *g = &groups[slots[h] - 1];
        if (strcmp(g->key, key) == 0) return g;
        h = (h + 1) & (HASH_SIZE - 1);
    }
    if (ngroups == MAX_GROUPS || len >= KEY_MAX) return NULL;
    memset(&groups[ngroups], 0, sizeof groups[ngroups]);
    memcpy(groups[ngroups].key, key, len + 1);
    slots[h] = ngroups + 1;
    return &groups[ngroups++];
}

static int cmp_group(const void *a, const void *b) {
    return strcmp(((const struct group *)a)->key, ((const struct group *)b)->key);
}

static void sort_groups(void) {
    qsort(groups, (size_t)ngroups, sizeof groups[0], cmp_group);
}

static int add_record(const char *line, size_t len) {
    size_t st[4], en[4], i, s = 0, rl, pl;
    int col = 0;
    char key[KEY_MAX];
    struct group *g;
    long q;
    for (i = 0; i <= len; i++) {
        if (i == len || line[i] == ',') {
            st[col] = s;
            en[col] = i;
            col++;
            s = i + 1;
            if (col == 4) break;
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
    q = number(line + st[2], en[2] - st[2]);
    g->records++;
    g->quantity += q;
    g->total += q * number(line + st[3], en[3] - st[3]);
    return 1;
}

static size_t put_long(char *b, long v) {
    char tmp[24];
    size_t n = 0, k = 0;
    unsigned long u = v < 0 ? 0UL - (unsigned long)v : (unsigned long)v;
    do {
        tmp[n++] = (char)('0' + u % 10);
        u /= 10;
    } while (u != 0);
    if (v < 0) b[k++] = '-';
    while (n > 0) b[k++] = tmp[--n];
    return k;
}

long tally_run(const char *csv, size_t len, char *out, size_t cap) {
    size_t pos = 0, used = 0;
    int i;
    ngroups = 0;
    memset(slots, 0, sizeof slots);
    while (pos < len) {
        const char *nl = memchr(csv + pos, '\n', len - pos);
        size_t n = nl != NULL ? (size_t)(nl - (csv + pos)) : len - pos;
        if (n > 0 && !add_record(csv + pos, n)) return -1;
        pos += n + 1;
    }
    sort_groups();
    for (i = 0; i < ngroups; i++) {
        char line[KEY_MAX + 3 * 24 + 4];
        size_t k = strlen(groups[i].key);
        memcpy(line, groups[i].key, k);
        line[k++] = ',';
        k += put_long(line + k, groups[i].records);
        line[k++] = ',';
        k += put_long(line + k, groups[i].quantity);
        line[k++] = ',';
        k += put_long(line + k, groups[i].total);
        line[k++] = '\n';
        if (k >= cap - used) return -1;
        memcpy(out + used, line, k);
        out[used + k] = '\0';
        used += k;
    }
    return (long)used;
}
