/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * Every DCMD_PROC_* page gives the command as __DIOF/__DIOTF(_DCMD_PROC,
 * __PROC_SUBCMD_PROCFS + n, type). The docs give n but not the encoding, so
 * each value here is the documented n plus a stub base: value not in docs;
 * stub only. Base for the pages:
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/
 */
#ifndef NFL_QNXSTUB_SYS_PROCFS_H
#define NFL_QNXSTUB_SYS_PROCFS_H

#include <stdint.h>
#include <sys/types.h>
#include <sys/debug.h>

#define NFL_STUB_PROC_SUBCMD 0x100 /* value not in docs; stub only */

#define DCMD_PROC_MAPINFO (NFL_STUB_PROC_SUBCMD + 2)    /* process_DCMD_PROC_MAPINFO.html */
#define DCMD_PROC_MAPDEBUG (NFL_STUB_PROC_SUBCMD + 3)   /* process_DCMD_PROC_MAPDEBUG.html */
#define DCMD_PROC_TIDSTATUS (NFL_STUB_PROC_SUBCMD + 7)  /* process_DCMD_PROC_TIDSTATUS.html */
#define DCMD_PROC_CURTHREAD (NFL_STUB_PROC_SUBCMD + 8)  /* process_DCMD_PROC_CURTHREAD.html */
#define DCMD_PROC_GETGREG (NFL_STUB_PROC_SUBCMD + 10)   /* process_DCMD_PROC_GETGREG.html */
#define DCMD_PROC_THREADCTL (NFL_STUB_PROC_SUBCMD + 27) /* process_DCMD_PROC_THREADCTL.html */
/* process_DCMD_PROC_MAPDEBUG_BASE.html; n not read */
#define DCMD_PROC_MAPDEBUG_BASE (NFL_STUB_PROC_SUBCMD + 0x7f)

/* process_Thread_info.html: "procfs_status is the same as debug_thread_t". */
typedef debug_thread_t procfs_status;

/* process_DCMD_PROC_GETGREG.html: "see debug_greg_t in <sys/debug.h>". */
typedef debug_greg_t procfs_greg;

/* process_DCMD_PROC_MAPINFO.html names procfs_mapinfo but not its members.
 * inferred: vaddr, size, flags (PROT_* bits, MAP_ELF), offset, as listed in
 * docs/design.md section 2 and used by upstream libunwind-nto; types stub only. */
typedef struct _procfs_map_info {
    uint64_t vaddr;
    uint64_t size;
    uint32_t flags;
    uint64_t offset;
} procfs_mapinfo;

/* process_DCMD_PROC_MAPDEBUG.html: path "is a one-byte array; if you want to
 * get the name, you need to allocate more space for it". vaddr type: stub only. */
typedef struct _procfs_debug_info {
    uint64_t vaddr;
    char path[1];
} procfs_debuginfo;

/* process_DCMD_PROC_THREADCTL.html uses tid, cmd and data (an array: its
 * example takes sizeof(tctl.data)). Types and size of data: stub only. */
typedef struct _procfs_threadctl {
    pthread_t tid;
    int cmd;
    char data[1024]; /* value not in docs; stub only */
} procfs_threadctl;

#endif
