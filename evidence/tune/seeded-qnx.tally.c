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

static long number(const char *s) {
    long v = 0;
    while (*s >= '0' && *s <= '9') v = v * 10 + (*s++ - '0');
    return v;
}

/* Returns the group with this key, adding it if it is new. A hash table of
 * positions in groups[] replaces the scan over every group. */
#define SLOTS 8192
static int slot[SLOTS]; /* position in groups[] plus 1; 0 is empty */

static struct group *find_group(const char *key) {
    unsigned h = 2166136261u;
    const char *p;
    if (ngroups == 0) memset(slot, 0, sizeof slot);
    for (p = key; *p != '\0'; p++) h = (h ^ (unsigned char)*p) * 16777619u;
    for (h %= SLOTS; slot[h] != 0; h = (h + 1) % SLOTS) {
        if (strcmp(groups[slot[h] - 1].key, key) == 0) return &groups[slot[h] - 1];
    }
    if (ngroups == MAX_GROUPS || strlen(key) >= KEY_MAX) return NULL;
    memset(&groups[ngroups], 0, sizeof groups[ngroups]);
    strcpy(groups[ngroups].key, key);
    slot[h] = ngroups + 1;
    return &groups[ngroups++];
}

static int by_key(const void *a, const void *b) {
    return strcmp(((const struct group *)a)->key, ((const struct group *)b)->key);
}

static void sort_groups(void) {
    qsort(groups, (size_t)ngroups, sizeof groups[0], by_key);
}

/* Finds the three commas once and reads the fields where they lie: no
 * copies, no malloc. */
static int add_record(const char *line, size_t len) {
    const char *c1 = memchr(line, ',', len), *c2, *c3;
    char key[KEY_MAX];
    struct group *g;
    long q;
    if (c1 == NULL) return 0;
    c2 = memchr(c1 + 1, ',', len - (size_t)(c1 + 1 - line));
    if (c2 == NULL) return 0;
    c3 = memchr(c2 + 1, ',', len - (size_t)(c2 + 1 - line));
    if (c3 == NULL || (size_t)(c2 - line) >= sizeof key) return 0;
    memcpy(key, line, (size_t)(c2 - line));
    key[c2 - line] = '\0';
    g = find_group(key);
    if (g == NULL) return 0;
    q = number(c2 + 1);
    g->records++;
    g->quantity += q;
    g->total += q * number(c3 + 1);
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
