/* C unit test runner: runs every table and prints one summary line. */
#include <stdio.h>

#include "t.h"

int t_failures = 0;

int main(void) {
    const t_case *tables[] = {t_writer, t_fpwalk, t_tick, t_buildid, t_sim, t_sampler};
    unsigned i;
    int passed = 0, failed = 0;
    for (i = 0; i < sizeof tables / sizeof tables[0]; i++) {
        const t_case *c;
        for (c = tables[i]; c->name != NULL; c++) {
            int before = t_failures;
            c->fn();
            if (t_failures == before) {
                passed++;
            } else {
                failed++;
                fprintf(stderr, "FAIL %s\n", c->name);
            }
        }
    }
    printf("C tests: %d passed, %d failed\n", passed, failed);
    return failed == 0 ? 0 : 1;
}
