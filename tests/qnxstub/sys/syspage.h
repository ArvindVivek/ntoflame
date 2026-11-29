/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * SYSPAGE_ENTRY(entry) returns a pointer to that system page entry; the
 * qtime entry has uint64_t cycles_per_sec (ClockCycles() ticks per second).
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/s/syspage_entry.html
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/s/_syspage_ptr.html
 */
#ifndef NFL_QNXSTUB_SYS_SYSPAGE_H
#define NFL_QNXSTUB_SYS_SYSPAGE_H

#include <stdint.h>

struct qtime_entry {
    uint64_t cycles_per_sec;
};

/* inferred: num_cpu (CPUs in the system) is a member; the pages above do
 * not list the structure's members. Type: stub only. */
struct syspage_entry {
    uint16_t num_cpu;
};

extern struct syspage_entry *_syspage_ptr;

/* Real macro walks _syspage_ptr; this one only has the documented shape. */
struct qtime_entry *nfl_stub_syspage_qtime(void);
#define SYSPAGE_ENTRY(entry) (nfl_stub_syspage_##entry())

#endif
