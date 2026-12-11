# Sourced by every shell in the ntoflame take (see lib.sh, TAKE_RC). One-line functions that only shorten
# real commands; the take's MANIFEST in README.md lists them.
# guest: run a command on the QNX 8.0 guest (QEMU/KVM in WSL) in its work folder /data/nf.
guest() { ssh -n -o LogLevel=ERROR -o BatchMode=yes -p "${GUEST_PORT:-2301}" root@127.0.0.1 "cd /data/nf && $*"; }
# ntoflame: the host CLI from the built clone, run by Node directly from its TypeScript sources.
ntoflame() { node --disable-warning=ExperimentalWarning "$RUN_DIR/host/bin/ntoflame.ts" "$@"; }
# The take works in a clean folder (TAKE_WORK) so every file name on screen is bare.
[ -n "${TAKE_WORK:-}" ] && cd "$TAKE_WORK"
