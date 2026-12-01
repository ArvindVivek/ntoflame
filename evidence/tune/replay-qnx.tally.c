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

/* Returns a copy of column n (counted from 0) of the line, or NULL. */
static char *field(const char *line, size_t len, int n) {
    size_t i, start = 0;
    int col = 0;
    for (i = 0; i <= len; i++) {
        if (i == len || line[i] == ',') {
            if (col == n) {
                char *s = malloc(i - start + 1);
                if (s == NULL) return NULL;
                memcpy(s, line + start, i - start);
                s[i - start] = '\0';
                return s;
            }
            col++;
            start = i + 1;
        }
    }
    return NULL;
}

static long number(const char *s) {
    long v = 0;
    sscanf(s, "%ld", &v);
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

static void sort_groups(void) {
    int i, j;
    for (i = 0; i < ngroups; i++) {
        for (j = 0; j + 1 < ngroups - i; j++) {
            if (strcmp(groups[j].key, groups[j + 1].key) > 0) {
                struct group t = groups[j];
                groups[j] = groups[j + 1];
                groups[j + 1] = t;
            }
        }
    }
}

static int add_record(const char *line, size_t len) {
    char *region = field(line, len, 0);
    char *product = field(line, len, 1);
    char *quantity = field(line, len, 2);
    char *price = field(line, len, 3);
    char key[KEY_MAX * 2];
    int ok = 0;
    if (region != NULL && product != NULL && quantity != NULL && price != NULL) {
        struct group *g;
        snprintf(key, sizeof key, "%s,%s", region, product);
        g = find_group(key);
        if (g != NULL) {
            long q = number(quantity);
            g->records++;
            g->quantity += q;
            g->total += q * number(price);
            ok = 1;
        }
    }
    free(region);
    free(product);
    free(quantity);
    free(price);
    return ok;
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
