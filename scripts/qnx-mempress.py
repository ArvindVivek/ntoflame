#!/usr/bin/env python3
# Hold GB of touched anonymous memory in the WSL VM until killed, so the guest's
# disk image competes with it for host memory (the memory-pressure test).
import sys, time
gb = int(sys.argv[1])
blocks = []
for _ in range(gb):
    b = bytearray(1 << 30)
    for i in range(0, len(b), 4096):
        b[i] = 1
    blocks.append(b)
print("holding", gb, "GB", flush=True)
while True:
    time.sleep(60)
