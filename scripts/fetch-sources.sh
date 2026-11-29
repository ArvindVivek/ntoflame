#!/bin/sh
# Fetch the demo workload's upstream sources into third_party/ (gitignored).
#
#   third_party/sqlite/sqlite3.c, sqlite3.h   SQLite amalgamation
#   third_party/sqlite/speedtest1.c           SQLite's own benchmark, same version
#
# Both are pinned by version and SHA3-256, and the script stops on any
# mismatch. The amalgamation hash is the one sqlite.org publishes on
# https://sqlite.org/download.html; the speedtest1.c hash was recorded from
# the version-3.54.1 check-in when this script was written.
#
# Usage: scripts/fetch-sources.sh   (from anywhere; needs curl, unzip, and
# openssl 1.1.1+ or node for SHA3-256). Then `make sqlite` builds it natively
# and `make qnx-sqlite` cross-builds it with qcc.
set -eu

SQLITE_VERSION=3.54.1
SQLITE_ZIP=sqlite-amalgamation-3540100.zip
SQLITE_URL="https://sqlite.org/2026/$SQLITE_ZIP"
SQLITE_SHA3=92281c86e2957f9b9305890f9ac04204caa7b677cc868dc326d942689df28e30
SPEEDTEST_URL="https://sqlite.org/src/raw?filename=test/speedtest1.c&ci=version-$SQLITE_VERSION"
SPEEDTEST_SHA3=2e024925c6b5f56c6875b5332ad3b3a70bc0c9ec48d6c7f28a931bb7a5630891

repo=$(cd "$(dirname "$0")/.." && pwd)
dest="$repo/third_party/sqlite"
tmp="$repo/third_party/.fetch"

sha3() {
  if openssl dgst -sha3-256 /dev/null >/dev/null 2>&1; then
    openssl dgst -sha3-256 -r "$1" | cut -d' ' -f1
  else
    node -e 'process.stdout.write(require("node:crypto").createHash("sha3-256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' "$1"
  fi
}

check() { # file expected-hash label
  got=$(sha3 "$1")
  if [ "$got" != "$2" ]; then
    echo "fetch-sources: $3 has the wrong SHA3-256." >&2
    echo "  expected $2" >&2
    echo "  got      $got" >&2
    exit 1
  fi
  echo "fetch-sources: $3 SHA3-256 ok"
}

if [ -f "$dest/sqlite3.c" ] && [ -f "$dest/speedtest1.c" ] && [ "$(cat "$dest/VERSION" 2>/dev/null)" = "$SQLITE_VERSION" ]; then
  check "$dest/speedtest1.c" "$SPEEDTEST_SHA3" "speedtest1.c"
  echo "fetch-sources: SQLite $SQLITE_VERSION is already in third_party/sqlite"
  exit 0
fi

rm -rf "$tmp"
mkdir -p "$tmp" "$dest"
echo "fetch-sources: downloading SQLite $SQLITE_VERSION"
curl -fsSL -o "$tmp/$SQLITE_ZIP" "$SQLITE_URL"
check "$tmp/$SQLITE_ZIP" "$SQLITE_SHA3" "$SQLITE_ZIP"
curl -fsSL -o "$tmp/speedtest1.c" "$SPEEDTEST_URL"
check "$tmp/speedtest1.c" "$SPEEDTEST_SHA3" "speedtest1.c"

unzip -q -o "$tmp/$SQLITE_ZIP" -d "$tmp"
src="$tmp/${SQLITE_ZIP%.zip}"
cp "$src/sqlite3.c" "$src/sqlite3.h" "$tmp/speedtest1.c" "$dest/"
echo "$SQLITE_VERSION" > "$dest/VERSION"
rm -rf "$tmp"
echo "fetch-sources: SQLite $SQLITE_VERSION and speedtest1.c are in third_party/sqlite"
