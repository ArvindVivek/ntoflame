/* Stub for the Mac syntax check only; never shipped, never a real QNX header.
 *
 * The 27 thread state names listed in "Thread life cycle":
 *   https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/kernel_Life_Cycle.html
 * The docs give no numeric values. ntoflame never writes these numbers out;
 * it maps the names to its own NFL_ST_* codes. All values: value not in docs;
 * stub only (distinct so a switch over them compiles).
 */
#ifndef NFL_QNXSTUB_SYS_STATES_H
#define NFL_QNXSTUB_SYS_STATES_H

#define STATE_BARRIER 1
#define STATE_CONDVAR 2
#define STATE_DEAD 3
#define STATE_INTR 4
#define STATE_INTR_ATTACH_EV 5
#define STATE_JOIN 6
#define STATE_MQ_RECEIVE 7
#define STATE_MQ_SEND 8
#define STATE_MUON_MUTEX 9
#define STATE_MUTEX 10
#define STATE_NANOSLEEP 11
#define STATE_PIPE 12
#define STATE_READY 13
#define STATE_RECEIVE 14
#define STATE_REPLY 15
#define STATE_RUNNING 16
#define STATE_RWLOCK_READ 17
#define STATE_RWLOCK_WRITE 18
#define STATE_SEM 19
#define STATE_SEND 20
#define STATE_SEND_NOTIFY 21
#define STATE_SIGSUSPEND 22
#define STATE_SIGWAITINFO 23
#define STATE_STOPPED 24
#define STATE_TIMER_DELEGATE 25
#define STATE_TRACEBUFFER 26
#define STATE_WAITPAGE 27

#endif
