# Recorded replies for the tune loop's replay run

These four replies were written by hand, not by a model. They are the fixed
script that `tests/host/tune.test.ts` and `scripts/qnx-tune.sh` play back to
check the harness itself:

1. a patch that changes only a comment (the gate must refuse it: not faster)
2. a patch to the frozen `bench.c` (refused before it is built)
3. a patch that is faster but changes the output (refused: output hash)
4. the planted fix, a hash table in `find_group` (accepted)
