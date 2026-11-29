/* GNU build-id from a mapped ELF image (frozen contract, 2026-11-28).
 *
 * Portable: works on bytes the caller already read from the start of a
 * mapping whose file offset is 0 (the ELF header, program headers and, in
 * every binary we have seen, the PT_NOTE segment fit in the first 4 KiB).
 */
#ifndef NFL_BUILDID_H
#define NFL_BUILDID_H

#include <stddef.h>
#include <stdint.h>

/* How much the caller should read from the mapping start. One page. */
#define NFL_BUILDID_READ_BYTES 4096u

/* Parse an ELF64 little-endian image prefix. Walks PT_NOTE segments that
 * lie inside [img, img + len) for a note named "GNU" of type 3
 * (NT_GNU_BUILD_ID). Copies up to 20 bytes into out (zero-filled when the id
 * is shorter) and returns 0; returns -1 when the image is not ELF64 LE, or
 * no build-id note lies inside the prefix. Never reads past len. */
int nfl_build_id(const uint8_t *img, size_t len, uint8_t out[20]);

#endif /* NFL_BUILDID_H */
