/* GNU build-id lookup on hand-built ELF64 images. */
#include <string.h>

#include "nfl_buildid.h"
#include "t.h"

#define PHOFF 64u
#define NOTE_OFF 0x100u

static uint8_t img[1024];

static void p16(size_t at, uint16_t v) {
    img[at] = (uint8_t)v;
    img[at + 1] = (uint8_t)(v >> 8);
}

static void p32(size_t at, uint32_t v) {
    unsigned i;
    for (i = 0; i < 4; i++) img[at + i] = (uint8_t)(v >> (8u * i));
}

static void p64(size_t at, uint64_t v) {
    unsigned i;
    for (i = 0; i < 8; i++) img[at + i] = (uint8_t)(v >> (8u * i));
}

static void phdr(unsigned k, uint32_t type, uint64_t off, uint64_t filesz) {
    size_t at = PHOFF + 56u * k;
    p32(at, type);
    p64(at + 8, off);
    p64(at + 32, filesz);
}

/* A note at off; returns its size. */
static size_t note(size_t off, const char *name, uint32_t namesz, uint32_t type,
                   const uint8_t *desc, uint32_t descsz) {
    size_t nsz = (namesz + 3u) & ~3u, dsz = (descsz + 3u) & ~3u;
    p32(off, namesz);
    p32(off + 4, descsz);
    p32(off + 8, type);
    memcpy(img + off + 12, name, namesz);
    memcpy(img + off + 12 + nsz, desc, descsz);
    return 12 + nsz + dsz;
}

/* ELF64 LE header with phnum program headers at PHOFF. */
static void elf(uint16_t phnum) {
    memset(img, 0, sizeof img);
    img[0] = 0x7f;
    img[1] = 'E';
    img[2] = 'L';
    img[3] = 'F';
    img[4] = 2;
    img[5] = 1;
    img[6] = 1;
    p64(0x20, PHOFF);
    p16(0x36, 56);
    p16(0x38, phnum);
}

static const uint8_t id20[20] = {0xde, 0xad, 0xbe, 0xef, 1, 2,  3,  4,  5,  6,
                                 7,    8,    9,    10,   11, 12, 13, 14, 15, 16};

static void good_note(void) {
    uint8_t out[20];
    size_t a, b;
    elf(3);
    phdr(0, 1, 0, 0x200); /* PT_LOAD first: skipped */
    a = note(NOTE_OFF, "XYZ", 4, 3, id20, 8);            /* other vendor */
    b = note(NOTE_OFF + a, "GNU", 4, 1, id20, 16);        /* ABI tag, not a build-id */
    (void)note(NOTE_OFF + a + b, "GNU", 4, 3, id20, 20); /* the build-id */
    phdr(1, 4, NOTE_OFF, 0x80);
    phdr(2, 6, 0, 0);
    memset(out, 0, sizeof out);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), 0);
    CHECK(memcmp(out, id20, 20) == 0);
}

static void short_id_zero_filled(void) {
    uint8_t out[20];
    unsigned i, zeros = 1;
    elf(1);
    (void)note(NOTE_OFF, "GNU", 4, 3, id20, 8);
    phdr(0, 4, NOTE_OFF, 12 + 4 + 8);
    memset(out, 0x77, sizeof out);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), 0);
    CHECK(memcmp(out, id20, 8) == 0);
    for (i = 8; i < 20; i++) zeros &= out[i] == 0;
    CHECK(zeros);
}

static void second_note_segment(void) {
    uint8_t out[20];
    elf(2);
    (void)note(NOTE_OFF, "GNU", 4, 1, id20, 16);
    phdr(0, 4, NOTE_OFF, 12 + 4 + 16);
    (void)note(0x200, "GNU", 4, 3, id20, 20);
    phdr(1, 4, 0x200, 12 + 4 + 20);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), 0);
    CHECK(memcmp(out, id20, 20) == 0);
}

static void no_note(void) {
    uint8_t out[20];
    elf(1);
    phdr(0, 1, 0, 0x200);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    elf(0);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    elf(1); /* a PT_NOTE with only a non-GNU note */
    (void)note(NOTE_OFF, "Go", 3, 4, id20, 20);
    phdr(0, 4, NOTE_OFF, 12 + 4 + 20);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
}

static void truncated_image(void) {
    uint8_t out[20];
    elf(1);
    (void)note(NOTE_OFF, "GNU", 4, 3, id20, 20);
    phdr(0, 4, NOTE_OFF, 12 + 4 + 20);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), 0);
    CHECK_EQ(nfl_build_id(img, NOTE_OFF + 20, out), -1); /* note cut off */
    CHECK_EQ(nfl_build_id(img, PHOFF + 30, out), -1);    /* phdr cut off */
    CHECK_EQ(nfl_build_id(img, 40, out), -1);            /* header cut off */
    CHECK_EQ(nfl_build_id(img, 0, out), -1);
    /* A note whose descsz runs past its segment. */
    p32(NOTE_OFF + 4, 0x1000);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    /* Program headers past the image. */
    elf(1);
    p64(0x20, 0xfffffffffffffff0ull);
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
}

static void wrong_class(void) {
    uint8_t out[20];
    elf(1);
    (void)note(NOTE_OFF, "GNU", 4, 3, id20, 20);
    phdr(0, 4, NOTE_OFF, 12 + 4 + 20);
    img[4] = 1; /* ELFCLASS32 */
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    img[4] = 2;
    img[5] = 2; /* big endian */
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    img[5] = 1;
    img[1] = 'X'; /* not ELF */
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    img[1] = 'E';
    p16(0x36, 32); /* phentsize too small */
    CHECK_EQ(nfl_build_id(img, sizeof img, out), -1);
    CHECK_EQ(nfl_build_id(NULL, sizeof img, out), -1);
}

const t_case t_buildid[] = {
    {"buildid: GNU note found among others", good_note},
    {"buildid: short id is zero-filled", short_id_zero_filled},
    {"buildid: found in a second PT_NOTE", second_note_segment},
    {"buildid: no note", no_note},
    {"buildid: truncated image", truncated_image},
    {"buildid: wrong class, data or magic", wrong_class},
    {NULL, NULL},
};
