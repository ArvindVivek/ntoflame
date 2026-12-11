# Sourced by every shell in the ntoflame take (see lib.sh, TAKE_RC). Short names for what the take types.
# guest: run a command on the QNX 8.0 guest (QEMU/KVM in WSL), as make-clips.sh does.
guest() { ssh -n -o LogLevel=ERROR -o BatchMode=yes -p "${GUEST_PORT:-2301}" root@127.0.0.1 "$@"; }
# ntoflame: the host CLI from this clone, run by Node directly from its TypeScript sources.
ntoflame() { node --disable-warning=ExperimentalWarning "$RUN_DIR/host/bin/ntoflame.ts" "$@"; }
