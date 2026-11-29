/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * devctl() returns EOK or an errno value; it does not report failure as -1.
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/d/devctl.html
 */
#ifndef NFL_QNXSTUB_DEVCTL_H
#define NFL_QNXSTUB_DEVCTL_H

#include <sys/types.h>
#include <unistd.h>

int devctl(int filedes, int dcmd, void *dev_data_ptr, size_t n_bytes, int *dev_info_ptr);

#endif
