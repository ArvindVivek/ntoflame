/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * QNX adds EOK, the "no error" value that devctl() and clock_nanosleep()
 * return on success.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/d/devctl.html
 */
#ifndef NFL_QNXSTUB_ERRNO_H
#define NFL_QNXSTUB_ERRNO_H

#include_next <errno.h>

#ifndef EOK
#define EOK 0 /* value not in docs; stub only */
#endif

#endif
