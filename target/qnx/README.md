# target/qnx

The only directory that calls QNX APIs. Built only by `make qnx` on the Windows host.

Planned files (docs/design.md, section 1.1): `procfs.c` (the real `nfl_backend`) and
`main.c` (the `ntoflame-agent` entry). Every QNX call made here must be listed, with its
docs URL, in `docs/design.md` section 2.
