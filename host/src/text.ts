// Terminal-safe text. Thread, function, module and server names come from the
// profiled target (and explain's strings from the model), so a name could carry
// ANSI escapes that take over the viewer's terminal. Every such string goes
// through safeText before it reaches a text output.

const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;

function hex(c: string): string {
  return `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`;
}

/** Replaces every C0 and C1 control character, newlines included, with a visible \xNN escape. */
export function safeText(s: string): string {
  return s.replace(CONTROL, hex);
}

/** Like safeText, but keeps newlines, for multi-line text that is meant to break. */
export function safeLines(s: string): string {
  return s.replace(/\r\n/g, "\n").split("\n").map(safeText).join("\n");
}
