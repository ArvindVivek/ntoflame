// Folded stacks (stackcollapse format): "frame;frame;frame count" per unique stack.
import type { Profile } from "./types.ts";

// ";" separates frames and a newline ends the line, so neither may appear in a name.
function clean(name: string): string {
  return name.replace(/;/g, ":").replace(/\r\n|[\r\n]/g, " ");
}

// `name (tid N)`, or `tid N` for an unnamed thread. Shared with the speedscope writer.
export function threadLabel(profile: Profile, tid: number): string {
  const name = profile.threads[String(tid)] ?? "";
  return name === "" ? `tid ${tid}` : `${name} (tid ${tid})`;
}

export function fold(profile: Profile, opts?: { perThread?: boolean }): string {
  const perThread = opts?.perThread === true;
  const names = profile.frames.map((f) => clean(f.name));
  const counts = new Map<string, number>();

  for (const s of profile.samples) {
    const parts = s.stack.map((i) => names[i] ?? `[bad frame ${i}]`);
    if (perThread) parts.unshift(clean(threadLabel(profile, s.tid)));
    // A sample with no frames at all has nothing to draw.
    if (parts.length === 0) continue;
    const key = parts.join(";");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  // Plain code-unit comparison, not localeCompare, so output does not depend on the locale.
  const rows = [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return rows.map(([stack, n]) => `${stack} ${n}\n`).join("");
}
