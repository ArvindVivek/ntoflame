/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * macOS has no clock_nanosleep(); QNX declares it in <time.h>. It returns an
 * error number (0 on success), not -1.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/clock_nanosleep.html
 */
#ifndef NFL_QNXSTUB_TIME_H
#define NFL_QNXSTUB_TIME_H

#include_next <time.h>

#ifndef TIMER_ABSTIME
#define TIMER_ABSTIME 0x80000000 /* value not in docs; stub only */
#endif

#ifndef TIMER_PRECISE
#define TIMER_PRECISE 0x20000000 /* <time.h> on QNX 8.0: a timer not rounded to the clock tick */
#endif
int clock_nanosleep(clockid_t clock_id, int flags, const struct timespec *rqtp,
                    struct timespec *rmtp);

#endif
