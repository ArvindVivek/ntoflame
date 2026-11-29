# ntoflame build and test entry points.
#
#   make test   everything that runs on the Mac (or any POSIX host): strict C
#               build of the portable code, the target smoke tests, the host
#               unit tests and the TypeScript typecheck. No QNX SDK needed.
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
BUILD   := build
NPM     ?= npm

.PHONY: test test-c test-host typecheck qnx qnx-unwind clean

test: test-c test-host typecheck

$(BUILD):
	mkdir -p $(BUILD)

# The portable target workload. Built with the host compiler for the smoke
# tests; the same file is cross-built for QNX by `make qnx`.
$(BUILD)/nftarget: probes/nftarget.c | $(BUILD)
	$(CC) $(CSTRICT) $(CPROBE) -pthread -o $@ probes/nftarget.c

test-c: $(BUILD)/nftarget

test-host: $(BUILD)/nftarget
	$(NPM) test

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

# Optional: the probe with libunwind-nto (P8) and libbacktrace (P9) compiled
# in. Either library may be absent from the SDP; build failures here are an
# answer, not a blocker (see docs/day1-probes.md).
qnx-unwind: | $(QBUILD)
	$(QCC) $(QCCFLAGS) -DHAVE_LIBUNWIND -o $(QBUILD)/nfprobe-unwind probes/nfprobe.c \
	    -lunwind-nto -lunwind-generic
	-$(QCC) $(QCCFLAGS) -DHAVE_LIBBACKTRACE -o $(QBUILD)/nfprobe-bt probes/nfprobe.c \
	    -lbacktrace

clean:
	rm -rf build
