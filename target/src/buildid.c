/* GNU build-id from an ELF64 LE image prefix. See nfl_buildid.h.
 *
 * Every offset read from the image is checked against len before use, so a
 * corrupt or truncated header can only make the lookup fail. */
#include "nfl_buildid.h"

#include <string.h>

#define EHDR_BYTES 64u   /* sizeof(Elf64_Ehdr) */
#define PHDR_BYTES 56u   /* sizeof(Elf64_Phdr) */
#define PT_NOTE 4u
#define NT_GNU_BUILD_ID 3u

static uint16_t r16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }

static uint32_t r32(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) |
           ((uint32_t)p[3] << 24);
}

static uint64_t r64(const uint8_t *p) { return (uint64_t)r32(p) | ((uint64_t)r32(p + 4) << 32); }

static uint64_t align4(uint64_t x) { return (x + 3u) & ~(uint64_t)3u; }

/* Search one note segment [off, off + size), already known to lie in the image. */
static int scan_notes(const uint8_t *img, uint64_t off, uint64_t size, uint8_t out[20]) {
    uint64_t pos = 0;
    while (size - pos >= 12u) {
        const uint8_t *n = img + off + pos;
        uint64_t namesz = r32(n), descsz = r32(n + 4), type = r32(n + 8);
        uint64_t name_off = pos + 12u;
        uint64_t desc_off = name_off + align4(namesz);
        if (desc_off > size || align4(descsz) > size - desc_off) return -1;
        if (type == NT_GNU_BUILD_ID && namesz == 4u &&
            memcmp(img + off + name_off, "GNU", 4) == 0 && descsz > 0) {
            size_t k = descsz < 20u ? (size_t)descsz : 20u;
            memset(out, 0, 20);
            memcpy(out, img + off + desc_off, k);
            return 0;
        }
        pos = desc_off + align4(descsz);
    }
    return -1;
}

int nfl_build_id(const uint8_t *img, size_t len, uint8_t out[20]) {
    uint64_t phoff, i;
    unsigned phentsize, phnum;
    if (img == NULL || out == NULL || len < EHDR_BYTES) return -1;
    if (img[0] != 0x7f || img[1] != 'E' || img[2] != 'L' || img[3] != 'F') return -1;
    if (img[4] != 2u /* ELFCLASS64 */ || img[5] != 1u /* ELFDATA2LSB */) return -1;
    phoff = r64(img + 0x20);
    phentsize = r16(img + 0x36);
    phnum = r16(img + 0x38);
    if (phentsize < PHDR_BYTES) return -1;
    for (i = 0; i < phnum; i++) {
        const uint8_t *ph;
        uint64_t at = phoff + i * phentsize, off, size;
        if (at < phoff || at > len || len - at < PHDR_BYTES) return -1;
        ph = img + at;
        if (r32(ph) != PT_NOTE) continue;
        off = r64(ph + 8);
        size = r64(ph + 32); /* p_filesz */
        if (off > len || size > len - off) continue; /* note lies past the prefix */
        if (scan_notes(img, off, size, out) == 0) return 0;
    }
    return -1;
}
