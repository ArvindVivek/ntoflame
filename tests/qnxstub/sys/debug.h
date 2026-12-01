/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 * Only the members ntoflame uses, with the documented names and types; the
 * real structures have more members, so this layout is not the real one.
 */
#ifndef NFL_QNXSTUB_SYS_DEBUG_H
#define NFL_QNXSTUB_SYS_DEBUG_H

#include <stdint.h>
#include <sys/types.h>

/* debug_thread_t (procfs_status), "Thread information":
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/process_Thread_info.html */
#define _DEBUG_FLAG_STOPPED 0x00000001u /* value not in docs; stub only */
#define _DEBUG_FLAG_IPINVAL 0x00000004u /* value not in docs; stub only */
#define _DEBUG_WHY_TERMINATED 4 /* stub only; the SDP header has it as the fifth member of the _DEBUG_WHY_ enum */

typedef struct _debug_thread_info64 {
    pid_t pid;
    pthread_t tid;
    uint32_t flags;
    uint16_t why;
    uint16_t what;
    uint64_t ip;
    uint64_t sp;
    uint64_t stkbase;
    uint32_t stksize;
    uint32_t tid_flags;
    uint8_t priority;
    uint8_t state;
    int16_t syscall;
    uint16_t last_cpu;
    union {
        struct {
            pthread_t tid;
        } join; /* STATE_JOIN */
        struct {
            uint32_t nd;
            pid_t pid;
            int32_t coid;
            int32_t chid;
            int32_t scoid;
            uint32_t flags;
        } connect; /* STATE_SEND, STATE_REPLY */
        struct {
            int32_t chid;
        } channel; /* STATE_RECEIVE */
    } blocked;
    uint64_t sutime; /* system plus user running time, ns */
    uint64_t nsec_since_block; /* documented as not supported yet, always 0 */
} debug_thread_t;

/* debug_greg_t (procfs_greg), DCMD_PROC_GETGREG:
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/process_DCMD_PROC_GETGREG.html
 * The page names the type but not its members. inferred: an x86_64 member
 * with rip/rsp/rbp, as used by upstream libunwind-nto; stub only. */
typedef union {
    struct {
        uint64_t rbp;
        uint64_t rip;
        uint64_t rsp;
    } x86_64;
} debug_greg_t;

#endif
