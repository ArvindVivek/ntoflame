# The four seeded issues in demo/tally, one fix each

Written by hand, not by a model. Played back in this order, they show that
each issue planted in `demo/tally/tally.c` is real: the harness measures
each fix on its own against the version before it.

1. `find_group`: linear search over every group, replaced by a hash table
2. `sort_groups`: bubble sort, replaced by `qsort`
3. `number`: `sscanf` for a few digits, replaced by a digit loop
4. `field`: rescans the line and mallocs a copy per column, replaced by one pass
