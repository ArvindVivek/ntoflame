# ntoflame build and test entry points.
#
#   make test   everything that runs on the Mac (or any POSIX host): strict C
#               build of the portable code and its C unit tests, a syntax check
#               of the QNX-only files against doc-derived stubs, the target
#               smoke tests, the host unit tests and the TypeScript typecheck.
#               No QNX SDK needed.
#   make qnx    cross-build the target pieces with qcc. Windows phase only:
#               needs the QNX SDP 8.0 environment (qnxsdp-env.bat) loaded.
#
# Paths are relative on purpose: the checkout path contains spaces, which make
# cannot handle in target names. Run as `make -C <repo> test`.

ifeq ($(origin CC),default)
CC      := clang
endif
CSTRICT := -std=c11 -Wall -Wextra -Werror
# Frame pointers on and functions kept in source order, so the probe can
# grade sampled ips against nftarget's own function ranges.
CPROBE  := -O1 -fno-omit-frame-pointer -fno-optimize-sibling-calls
# gcc also needs these two to keep the functions in source order. clang keeps
# the order without them and rejects them, so add them only if CC takes them.
CORDER  := $(shell $(CC) -Werror -fno-toplevel-reorder -fno-reorder-functions \
             -fsyntax-only -x c /dev/null 2>/dev/null && \
             echo -fno-toplevel-reorder -fno-reorder-functions)
BUILD   := build
NPM     ?= npm

.PHONY: test test-qnx-fixtures test-c test-host typecheck qnx qnx-syntax qnx-unwind qnx-nofp demo sqlite qnx-sqlite clean

test: test-c qnx-syntax test-host typecheck

# The same gate with nothing skipped: fetches the pinned SQLite sources (needs
# the network), builds the two QNX-made test files
# (qcc and a running guest needed), then fails if either is missing.
test-qnx-fixtures:
	scripts/fetch-sources.sh
	scripts/qnx-fixtures.sh
	NTOFLAME_REQUIRE_QNX_FIXTURES=1 $(MAKE) test

$(BUILD):
	mkdir -p $(BUILD)

# The portable target workload. Built with the host compiler for the smoke
# tests; the same file is cross-built for QNX by `make qnx`.
$(BUILD)/nftarget: probes/nftarget.c | $(BUILD)
	$(CC) $(CSTRICT) $(CPROBE) $(CORDER) -pthread -o $@ probes/nftarget.c

# The portable sampler core, its unit tests and the simulated-target recorder.
# -O1 -g keeps the tests fast and debuggable; -pedantic holds the core to C11.
CORE_SRC  := $(wildcard target/src/*.c)
CORE_HDR  := $(wildcard target/include/*.h)
CTEST_SRC := $(wildcard tests/target/c/*.c)
CCORE     := $(CSTRICT) -pedantic -O1 -g -Itarget/include

$(BUILD)/ctests: $(CORE_SRC) $(CORE_HDR) $(CTEST_SRC) tests/target/c/t.h | $(BUILD)
	$(CC) $(CCORE) -Itests/target/c -o $@ $(CORE_SRC) $(CTEST_SRC)

$(BUILD)/nfsim: $(CORE_SRC) $(CORE_HDR) tests/target/nfsim.c | $(BUILD)
	$(CC) $(CCORE) -o $@ $(CORE_SRC) tests/target/nfsim.c

test-c: $(BUILD)/nftarget $(BUILD)/ctests $(BUILD)/nfsim
	./$(BUILD)/ctests

test-host: $(BUILD)/nftarget $(BUILD)/nfsim $(BUILD)/nflwrite
	$(NPM) test

# Writes one record of each type with known values; the host tests parse it
# field for field (the C writer and the TS reader checked against each other).
$(BUILD)/nflwrite: $(CORE_SRC) $(CORE_HDR) tests/target/nflwrite.c | $(BUILD)
	$(CC) $(CCORE) -o $@ $(CORE_SRC) tests/target/nflwrite.c

# Simulated recordings and matching ELF files for trying every command on the
# Mac: build/demo/*.nfl and build/demo/bin/.
demo: $(BUILD)/nfsim
	node scripts/sim-demo.ts build/demo

typecheck:
	$(NPM) run typecheck

# ---------------------------------------------------------------- QNX ----
# qcc flags: -Vgcc_ntox86_64 selects the x86_64 target. The reorder flags keep
# spin_a..fn_end_marker in source order (nftarget checks and reports it).
QCC      ?= qcc
QCCFLAGS := -Vgcc_ntox86_64 -std=gnu11 -Wall -Wextra $(CPROBE) \
            -fno-toplevel-reorder -fno-reorder-functions
QBUILD   := $(BUILD)/qnx

$(QBUILD):
	mkdir -p $(QBUILD)

qnx: | $(QBUILD)
	$(QCC) $(QCCFLAGS) -o $(QBUILD)/nftarget probes/nftarget.c
	$(QCC) $(QCCFLAGS) -o $(QBUILD)/nfprobe probes/nfprobe.c
	$(QCC) $(QCCFLAGS) -Itarget/include -o $(QBUILD)/ntoflame-agent target/qnx/*.c target/src/*.c

# The same workload built the way the walker cannot follow: no frame pointers.
# Used by scripts/qnx-unwind-check.sh to measure what that costs (README,
# "What the walker cannot unwind").
qnx-nofp: | $(QBUILD)
	$(QCC) -Vgcc_ntox86_64 -std=gnu11 -Wall -Wextra -O2 -fomit-frame-pointer -fno-optimize-sibling-calls -fno-toplevel-reorder -fno-reorder-functions -o $(QBUILD)/nftarget-nofp probes/nftarget.c

# Mac-side check of the QNX-only files against tests/qnxstub, small headers
# written from the QNX 8.0 docs (not SDK copies). Syntax only: it catches typos
# and type errors early, not whether the devctls behave as documented.
QSTUB := -fsyntax-only -std=gnu11 -Wall -Wextra -Werror -D__QNXNTO__ -D__X86_64__ \
         -Itests/qnxstub -Itarget/include

qnx-syntax:
	$(CC) $(QSTUB) target/qnx/procfs.c
	$(CC) $(QSTUB) target/qnx/main.c
	$(CC) $(QSTUB) probes/nfprobe.c

# Optional: the probe with libunwind-nto (P8) and libbacktrace (P9) compiled
# in. Either library may be absent from the SDP; build failures here are an
# answer, not a blocker (see docs/qnx-probes.md).
qnx-unwind: | $(QBUILD)
	$(QCC) $(QCCFLAGS) -DHAVE_LIBUNWIND -o $(QBUILD)/nfprobe-unwind probes/nfprobe.c \
	    -lunwind-nto -lunwind-generic
	-$(QCC) $(QCCFLAGS) -DHAVE_LIBBACKTRACE -o $(QBUILD)/nfprobe-bt probes/nfprobe.c \
	    -lbacktrace

# ------------------------------------------------------------- demo ----
# SQLite's speedtest1 benchmark, the demo workload (design.md 6.2). Sources
# come from scripts/fetch-sources.sh into third_party/sqlite. Frame pointers
# on so the agent can walk SQLite's stacks; upstream code, so no -Werror.
SQLITE_DIR := third_party/sqlite
SQLITE_SRC := $(SQLITE_DIR)/speedtest1.c $(SQLITE_DIR)/sqlite3.c
SQLITE_FL  := -O2 -g -fno-omit-frame-pointer -I$(SQLITE_DIR) -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION

$(SQLITE_DIR)/sqlite3.c $(SQLITE_DIR)/speedtest1.c:
	@echo "SQLite sources are missing: run scripts/fetch-sources.sh first" >&2; exit 1

sqlite: $(BUILD)/speedtest1

$(BUILD)/speedtest1: $(SQLITE_SRC) | $(BUILD)
	$(CC) $(SQLITE_FL) -o $@ $(SQLITE_SRC) -lm

qnx-sqlite: $(SQLITE_SRC) | $(QBUILD)
	$(QCC) -Vgcc_ntox86_64 $(SQLITE_FL) -o $(QBUILD)/speedtest1 $(SQLITE_SRC) -lm

clean:
	rm -rf build
