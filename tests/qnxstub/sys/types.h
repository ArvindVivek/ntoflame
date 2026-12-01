/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * On QNX a pthread_t is an integer thread id: DCMD_PROC_TIDSTATUS iteration
 * does tid + 1, and ThreadCtl(_NTO_TCTL_ONE_THREAD_HOLD) passes (void *)tid.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.prog/topic/process_DCMD_PROC_TIDSTATUS.html
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/threadctl.html
 * macOS makes pthread_t a pointer, so define the QNX shape first and claim
 * macOS's include guard (_PTHREAD_T) before its own definition is seen.
 * Every source checked against these stubs includes <sys/types.h> (directly
 * or through <devctl.h>) before <pthread.h> or <signal.h>.
 * glibc (Linux, WSL) already makes pthread_t an integer (unsigned long) and
 * has no guard to claim, so there the system type is kept as it is.
 */
#ifndef NFL_QNXSTUB_SYS_TYPES_H
#define NFL_QNXSTUB_SYS_TYPES_H

#if defined(__APPLE__) && !defined(_PTHREAD_T)
#define _PTHREAD_T
typedef int pthread_t; /* inferred: exact integer type not in docs; stub only */
#endif

#include_next <sys/types.h>

#endif
