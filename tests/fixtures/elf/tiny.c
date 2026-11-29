/* Relocatable-object fixture for tests/host/elf.test.ts. Rebuild with:
 * clang -target x86_64-unknown-linux-gnu -O1 -fno-asynchronous-unwind-tables -c tiny.c -o tiny.o
 */
int counter;

static __attribute__((noinline)) int helper(int x) {
    counter += x;
    return counter * 3;
}

int spin(int n) {
    int acc = 0;
    for (int i = 0; i < n; i++) acc += helper(i);
    return acc;
}

int main(void) {
    return spin(10) & 0xff;
}
