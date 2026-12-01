/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * Replaces macOS's <pthread.h>, which marks pthread_t _Nullable and so cannot
 * take QNX's integer pthread_t (see sys/types.h here). Only what
 * probes/nfprobe.c uses.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/p/pthread_self.html
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/p/pthread_setschedparam.html
 */
#ifndef NFL_QNXSTUB_PTHREAD_H
#define NFL_QNXSTUB_PTHREAD_H

#include <sys/types.h>
#include <sched.h>

pthread_t pthread_self(void);
int pthread_setschedparam(pthread_t thread, int policy, const struct sched_param *param);
/* https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/p/pthread_getschedparam.html */
int pthread_getschedparam(pthread_t thread, int *policy, struct sched_param *param);

#endif
