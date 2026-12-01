/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 * Only the items ntoflame uses.
 */
#ifndef NFL_QNXSTUB_SYS_NEUTRINO_H
#define NFL_QNXSTUB_SYS_NEUTRINO_H

#include <stdint.h>
#include <sys/types.h>

/* https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clockcycles.html */
uint64_t ClockCycles(void);

/* ThreadCtl() commands, also accepted by DCMD_PROC_THREADCTL.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/threadctl.html
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/process_DCMD_PROC_THREADCTL.html */
#define _NTO_TCTL_NAME 11            /* value not in docs; stub only */
#define _NTO_TCTL_ONE_THREAD_HOLD 12 /* value not in docs; stub only */
#define _NTO_TCTL_ONE_THREAD_CONT 13 /* value not in docs; stub only */

/* _NTO_TCTL_NAME data. new_name_len < 0 reads the current name into
 * name_buf (up to name_buf_len bytes); name_buf extends the structure. */
struct _thread_name {
    int new_name_len;
    int name_buf_len;
    char name_buf[1];
};

/* CPU the calling thread is running on.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/s/schedgetcpunum.html */
unsigned int SchedGetCpuNum(void);

#endif
