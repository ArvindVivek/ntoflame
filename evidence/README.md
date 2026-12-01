# Evidence

Empty until the Windows phase. Each file committed here is listed below with what it
shows and the command that produced it. Raw captures go in `evidence/raw/` (gitignored).

| Folder | Contents | Produced by |
|---|---|---|
| `host-tests/` | Host test counts per platform (no QNX involved): `2026-11-30-windows-wsl.md` compares native Windows, WSL and the Mac gate, and records the spin-test load runs | `make test` in WSL; `npm test` and `npm run typecheck` on Windows |
| `probes/` | QNX probe logs and CSVs | `docs/windows-runbook.md` section 4 |
| `accuracy/1cpu/`, `accuracy/2cpu/` | Planted-workload profiles and reports | runbook section 6 |
| `demo/` | SQLite speedtest1 flame graphs (SVG, speedscope JSON) | runbook section 6 |
