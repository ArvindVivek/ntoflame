// Flame graph SVG: structure, colors, escaping and golden files.
// Regenerate the golden files after an intended change with:
//   UPDATE_GOLDEN=1 node --test tests/host/svg.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { NFL_ST_CONDVAR, NFL_ST_MUTEX, NFL_ST_REPLY, NFL_ST_RUNNING } from "../../host/src/format.ts";
import { FLAME_THEMES, escapeXml, frameClass, toSvg } from "../../host/src/svg.ts";
import type { FlameTheme } from "../../host/src/svg.ts";
import type { FrameInfo, FrameKind, Profile, ProfileSample } from "../../host/src/types.ts";

// ---- A small strict XML reader (no dependencies) -------------------------

interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string; // direct text and CDATA, entities decoded
}

const NAME = /^[A-Za-z_][A-Za-z0-9_.:-]*/;
const ENTITY = /&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/g;

function decode(raw: string, where: string): string {
  assert.ok(!raw.includes("<"), `raw "<" in ${where}`);
  assert.ok(!/&(?!(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);)/.test(raw), `bare "&" in ${where}`);
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
  return raw.replace(ENTITY, (_, e: string) => {
    if (e.startsWith("#x")) return String.fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(Number.parseInt(e.slice(1), 10));
    return named[e] ?? "";
  });
}

/** Parses a document and throws on anything that is not well-formed XML. */
function parseXml(src: string): XmlNode {
  let i = 0;
  if (src.startsWith("<?xml")) {
    const end = src.indexOf("?>");
    assert.ok(end > 0, "unterminated XML declaration");
    i = end + 2;
  }
  const doc: XmlNode = { name: "#document", attrs: {}, children: [], text: "" };
  const stack: XmlNode[] = [doc];
  const top = (): XmlNode => stack[stack.length - 1]!;

  while (i < src.length) {
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      assert.ok(end > 0, "unterminated comment");
      i = end + 3;
    } else if (src.startsWith("<![CDATA[", i)) {
      const end = src.indexOf("]]>", i + 9);
      assert.ok(end > 0, "unterminated CDATA section");
      assert.ok(stack.length > 1, "CDATA outside the root element");
      top().text += src.slice(i + 9, end);
      i = end + 3;
    } else if (src.startsWith("</", i)) {
      const m = NAME.exec(src.slice(i + 2));
      assert.ok(m, `bad closing tag at ${i}`);
      const close = src.indexOf(">", i);
      assert.equal(src.slice(i + 2 + m[0].length, close).trim(), "", `junk in closing tag </${m[0]}>`);
      assert.ok(stack.length > 1, `closing tag </${m[0]}> with nothing open`);
      assert.equal(m[0], top().name, `closing tag </${m[0]}> does not match <${top().name}>`);
      stack.pop();
      i = close + 1;
    } else if (src[i] === "<") {
      const m = NAME.exec(src.slice(i + 1));
      assert.ok(m, `bad tag at ${i}: ${src.slice(i, i + 20)}`);
      const node: XmlNode = { name: m[0], attrs: {}, children: [], text: "" };
      i += 1 + m[0].length;
      let selfClosing = false;
      for (;;) {
        const ws = /^\s*/.exec(src.slice(i, i + 200))![0].length;
        i += ws;
        if (src.startsWith("/>", i)) {
          selfClosing = true;
          i += 2;
          break;
        }
        if (src[i] === ">") {
          i += 1;
          break;
        }
        assert.ok(ws > 0, `missing space before attribute in <${node.name}> at ${i}`);
        const a = NAME.exec(src.slice(i, i + 200));
        assert.ok(a, `bad attribute name in <${node.name}> at ${i}`);
        i += a[0].length;
        assert.equal(src[i], "=", `attribute ${a[0]} in <${node.name}> has no value`);
        const quote = src[i + 1];
        assert.ok(quote === '"' || quote === "'", `attribute ${a[0]} in <${node.name}> is not quoted`);
        const end = src.indexOf(quote, i + 2);
        assert.ok(end > 0, `unterminated attribute ${a[0]}`);
        assert.ok(!(a[0] in node.attrs), `duplicate attribute ${a[0]} in <${node.name}>`);
        node.attrs[a[0]] = decode(src.slice(i + 2, end), `attribute ${a[0]} of <${node.name}>`);
        i = end + 1;
      }
      assert.ok(stack.length > 1 || doc.children.length === 0, "more than one root element");
      top().children.push(node);
      if (!selfClosing) stack.push(node);
    } else {
      const next = src.indexOf("<", i);
      const end = next < 0 ? src.length : next;
      const raw = src.slice(i, end);
      if (stack.length === 1) assert.equal(raw.trim(), "", "text outside the root element");
      else top().text += decode(raw, `text of <${top().name}>`);
      i = end;
    }
  }
  assert.equal(stack.length, 1, `unclosed element <${top().name}>`);
  assert.equal(doc.children.length, 1, "expected exactly one root element");
  return doc.children[0]!;
}

function findAll(node: XmlNode, pred: (n: XmlNode) => boolean, out: XmlNode[] = []): XmlNode[] {
  if (pred(node)) out.push(node);
  for (const c of node.children) findAll(c, pred, out);
  return out;
}

function hasClass(n: XmlNode, cls: string): boolean {
  return (n.attrs["class"] ?? "").split(/\s+/).includes(cls);
}

interface Frame {
  name: string;
  module: string;
  cls: string;
  x: number; // samples
  w: number;
  depth: number;
  px: number; // pixels
  pw: number;
  label: string;
}

function framesOf(svg: string): Frame[] {
  return findAll(parseXml(svg), (n) => n.name === "g" && hasClass(n, "nfl-f")).map((g) => {
    const rect = g.children.find((c) => c.name === "rect");
    const text = g.children.find((c) => c.name === "text");
    assert.ok(rect && text, "every frame has a rect and a text");
    return {
      name: g.attrs["data-n"] ?? "",
      module: g.attrs["data-m"] ?? "",
      cls: g.attrs["class"] ?? "",
      x: Number(g.attrs["data-x"]),
      w: Number(g.attrs["data-w"]),
      depth: Number(g.attrs["data-d"]),
      px: Number(rect.attrs["x"]),
      pw: Number(rect.attrs["width"]),
      label: text.text,
    };
  });
}

function childrenOf(frames: Frame[], parent: Frame): Frame[] {
  return frames.filter((f) => f.depth === parent.depth + 1 && f.x >= parent.x && f.x + f.w <= parent.x + parent.w);
}

// ---- Fixtures ------------------------------------------------------------

type Spec = [count: number, tid: number, state: number, stack: string[]];

// "name@module" is a function in that module, "[...]" a wait leaf, "...+0x.." an unresolved address.
function frameFor(spec: string): FrameInfo {
  if (spec.startsWith("[")) return { name: spec, module: "", kind: "leaf" };
  const at = spec.lastIndexOf("@");
  const name = at >= 0 ? spec.slice(0, at) : spec;
  const module = at >= 0 ? spec.slice(at + 1) : "ioheavy";
  const kind: FrameKind = /\+0x[0-9a-f]+$/.test(name) ? "unresolved" : "func";
  return { name, module, kind };
}

function profileOf(specs: Spec[], threads: Record<string, string> = {}): Profile {
  const frames: FrameInfo[] = [];
  const index = new Map<string, number>();
  const samples: ProfileSample[] = [];
  for (const [count, tid, state, stack] of specs) {
    const ids = stack.map((spec) => {
      let id = index.get(spec);
      if (id === undefined) {
        id = frames.push(frameFor(spec)) - 1;
        index.set(spec, id);
      }
      return id;
    });
    for (let n = 0; n < count; n++) {
      samples.push({ t: samples.length * 2_000_000, tid, state, flags: 0, cpu: 0, stack: ids });
    }
  }
  return {
    format: "ntoflame-profile/1", source: "ioheavy.nfl", pid: 4242, mode: "wall", hz: 499, jitterPct: 10, ncpu: 2,
    headerFlags: 0, seed: 1, threads, servers: { "77": "fs-sim" },
    modules: [
      { path: "/data/ioheavy", file: "build/ioheavy", status: "ok" },
      { path: "/usr/lib/libc.so.6", file: null, status: "missing" },
    ],
    frames, samples, end: null, truncated: false,
  };
}

const REPLY = "[REPLY: waiting on fs-sim]";
const MUTEX = "[MUTEX: waiting for a lock]";
const CONDVAR = "[CONDVAR: waiting for a signal]";
const LIBC = "libc.so.6";

// 1,000 samples: a main thread that parses and reads, and a writer thread that mostly waits.
const demo = profileOf(
  [
    [140, 1, NFL_ST_RUNNING, ["_start", "main", "run_queries", "parse_row"]],
    [90, 1, NFL_ST_RUNNING, ["_start", "main", "run_queries", "hash_key"]],
    [260, 1, NFL_ST_REPLY, ["_start", "main", "run_queries", "read_block", `read@${LIBC}`, `MsgSendv@${LIBC}`, REPLY]],
    [60, 1, NFL_ST_MUTEX, ["_start", "main", "run_queries", "lock_cache", `pthread_mutex_lock@${LIBC}`, MUTEX]],
    [40, 1, NFL_ST_RUNNING, ["_start", "main", "run_queries", "read_block", `memcpy@${LIBC}`]],
    [20, 1, NFL_ST_RUNNING, ["_start", "main", "run_queries", `${LIBC}+0x1a2f@${LIBC}`]],
    [180, 2, NFL_ST_REPLY, ["writer_main", "flush_log", `write@${LIBC}`, `MsgSendv@${LIBC}`, REPLY]],
    [70, 2, NFL_ST_RUNNING, ["writer_main", "flush_log", "format_line"]],
    [120, 2, NFL_ST_CONDVAR, ["writer_main", `pthread_cond_wait@${LIBC}`, CONDVAR]],
    [20, 2, NFL_ST_MUTEX, ["writer_main", "flush_log", "lock_cache", `pthread_mutex_lock@${LIBC}`, MUTEX]],
  ],
  { "1": "main", "2": "writer" },
);

function goldenPath(name: string): string {
  return fileURLToPath(new URL(`../fixtures/golden/${name}`, import.meta.url));
}

function checkGolden(name: string, actual: string): void {
  const path = goldenPath(name);
  if (process.env["UPDATE_GOLDEN"] === "1") {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, actual);
  }
  assert.ok(existsSync(path), `${name} is missing; run with UPDATE_GOLDEN=1 to create it`);
  assert.equal(actual, readFileSync(path, "utf8"));
}

// ---- Tests ---------------------------------------------------------------

test("the output is well-formed XML with one svg root", () => {
  for (const svg of [toSvg(demo), toSvg(demo, { perThread: true }), toSvg(profileOf([]))]) {
    assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<svg '));
    const root = parseXml(svg);
    assert.equal(root.name, "svg");
    assert.equal(root.attrs["xmlns"], "http://www.w3.org/2000/svg");
  }
});

test("the XML reader used by these tests rejects broken documents", () => {
  assert.throws(() => parseXml("<a><b></a></b>"), /does not match/);
  assert.throws(() => parseXml("<a x=1/>"), /not quoted/);
  assert.throws(() => parseXml('<a x="1" x="2"/>'), /duplicate/);
  assert.throws(() => parseXml("<a>fish & chips</a>"), /bare "&"/);
  assert.throws(() => parseXml('<a x="a<b"/>'), /raw "<"/);
  assert.throws(() => parseXml("<a><b>"), /unclosed/);
  assert.throws(() => parseXml("<a/><b/>"), /more than one root/);
});

test("the root box covers every sample and the full drawing width", () => {
  const frames = framesOf(toSvg(demo));
  const roots = frames.filter((f) => f.depth === 0);
  assert.equal(roots.length, 1);
  const root = roots[0]!;
  assert.equal(root.name, "all samples");
  assert.equal(root.x, 0);
  assert.equal(root.w, demo.samples.length);
  assert.equal(root.px, 16);
  assert.equal(root.pw, 1200 - 2 * 16 - 1); // both gutters, and the 1 px gap on the right
  assert.equal(parseXml(toSvg(demo)).attrs["data-total"], "1000");
});

test("children never add up to more than their parent, in samples or in pixels", () => {
  for (const svg of [toSvg(demo), toSvg(demo, { perThread: true }), toSvg(demo, { width: 400 })]) {
    const frames = framesOf(svg);
    assert.ok(frames.length > 10);
    for (const parent of frames) {
      const kids = childrenOf(frames, parent);
      const samples = kids.reduce((n, k) => n + k.w, 0);
      const pixels = kids.reduce((n, k) => n + k.pw, 0);
      assert.ok(samples <= parent.w, `${parent.name}: children have ${samples} samples, parent ${parent.w}`);
      assert.ok(pixels <= parent.pw + 0.01 * kids.length, `${parent.name}: children are ${pixels} px, parent ${parent.pw}`);
      for (const k of kids) {
        assert.ok(k.px >= parent.px - 0.01 && k.px + k.pw <= parent.px + parent.pw + 0.02, `${k.name} sticks out of ${parent.name}`);
      }
    }
    // Every non-root box has exactly one parent.
    for (const f of frames.filter((x) => x.depth > 0)) {
      const parents = frames.filter((p) => p.depth === f.depth - 1 && p.x <= f.x && p.x + p.w >= f.x + f.w);
      assert.equal(parents.length, 1, `${f.name} at depth ${f.depth}`);
    }
  }
});

test("frames are merged by name and module along the path and sorted by name", () => {
  const frames = framesOf(toSvg(demo));
  const runQueries = frames.filter((f) => f.name === "run_queries");
  assert.equal(runQueries.length, 1);
  assert.equal(runQueries[0]!.w, 610);
  const kids = childrenOf(frames, runQueries[0]!);
  assert.deepEqual(kids.map((k) => k.name), ["hash_key", "libc.so.6+0x1a2f", "lock_cache", "parse_row", "read_block"]);
  assert.deepEqual(kids.map((k) => k.w), [90, 20, 60, 140, 300]);
  // The same function reached by two different paths stays two boxes.
  assert.equal(frames.filter((f) => f.name === "lock_cache").length, 2);
});

test("wait leaves get the cool wait class, unresolved frames the gray one, functions a warm one", () => {
  const frames = framesOf(toSvg(demo));
  const leaves = frames.filter((f) => f.name.startsWith("["));
  assert.equal(leaves.length, 5);
  for (const leaf of leaves) assert.match(leaf.cls, /^nfl-f nfl-wait$/);
  assert.equal(frames.find((f) => f.name === "libc.so.6+0x1a2f")!.cls, "nfl-f nfl-unres");
  assert.match(frames.find((f) => f.name === "parse_row")!.cls, /^nfl-f nfl-w[0-4][0-2]$/);
  // The reply wait sits directly on the call that sent the message.
  const reply = leaves.find((l) => l.name === REPLY && l.w === 260)!;
  const below = frames.find((f) => f.depth === reply.depth - 1 && f.x <= reply.x && f.x + f.w >= reply.x + reply.w)!;
  assert.equal(below.name, "MsgSendv");
  // The stylesheet paints that class with the hatch, and the hatch uses the wait colors.
  const svg = toSvg(demo);
  assert.match(svg, /\.nfl-wait rect\{fill:url\(#nfl-hatch\)\}/);
  assert.ok(svg.includes(`.nfl-wait-bg{fill:${FLAME_THEMES.light.wait}}`));
  assert.ok(svg.includes('<pattern id="nfl-hatch"'));
});

test("color is keyed by module: one hue per module, shades vary by function", () => {
  const frames = framesOf(toSvg(demo));
  const hue = (f: Frame): string => /nfl-w(\d)\d/.exec(f.cls)![1]!;
  const funcs = frames.filter((f) => /nfl-w\d\d/.test(f.cls));
  const byModule = new Map<string, Set<string>>();
  for (const f of funcs) byModule.set(f.module, (byModule.get(f.module) ?? new Set()).add(hue(f)));
  assert.deepEqual([...byModule.keys()].sort(), ["ioheavy", "libc.so.6"]);
  for (const hues of byModule.values()) assert.equal(hues.size, 1);
  assert.notDeepEqual(byModule.get("ioheavy"), byModule.get("libc.so.6"));
  assert.equal(frameClass("func", "spin_a", "app"), frameClass("func", "spin_a", "app"));
  assert.equal(frameClass("leaf", REPLY, ""), "nfl-wait");
});

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const c = Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

test("label text has at least 4.5:1 contrast on every fill, in both themes", () => {
  for (const [name, t] of Object.entries(FLAME_THEMES) as [string, FlameTheme][]) {
    const fills = [...t.warm.flat(), t.wait, t.waitLine, t.unresolved, t.base];
    assert.equal(t.warm.flat().length, 15);
    for (const fill of fills) {
      const ratio = contrast(t.frameInk, fill);
      assert.ok(ratio >= 4.5, `${name}: ${t.frameInk} on ${fill} is ${ratio.toFixed(2)}:1`);
    }
    assert.ok(contrast(t.ink, t.bg) >= 7, `${name}: body text on background`);
    assert.ok(contrast(t.muted, t.bg) >= 4.5, `${name}: muted text on background`);
    assert.ok(contrast(t.ink, t.field) >= 7, `${name}: text in the search box`);
  }
});

test("wait fills are cool and every running fill is warm", () => {
  const rgb = (hex: string): number[] => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  for (const t of [FLAME_THEMES.light, FLAME_THEMES.dark]) {
    for (const fill of t.warm.flat()) {
      const [r, , b] = rgb(fill) as [number, number, number];
      assert.ok(r > b + 25, `${fill} should be warm`);
    }
    for (const fill of [t.wait, t.waitLine]) {
      const [r, , b] = rgb(fill) as [number, number, number];
      assert.ok(b > r + 25, `${fill} should be cool`);
    }
  }
});

test("labels fit inside their box and are cut with an ellipsis", () => {
  const charPx = 12 * 0.62;
  for (const width of [1200, 600, 320]) {
    const frames = framesOf(toSvg(demo, { width }));
    let cut = 0;
    for (const f of frames) {
      if (f.label === "") continue;
      assert.ok(f.label.length * charPx + 2 * 5 <= f.pw + 1e-9, `"${f.label}" overflows a ${f.pw} px box at width ${width}`);
      if (f.label !== f.name) {
        cut++;
        assert.ok(f.label.endsWith("…"));
        assert.ok(f.name.startsWith(f.label.slice(0, -1)));
        assert.ok(f.label.length >= 3);
      }
    }
    if (width < 1200) assert.ok(cut > 0, `expected some cut labels at width ${width}`);
  }
});

test("names with XML special characters are escaped and survive a round trip", () => {
  const nasty = 'operator<&">(std::vector<T>&, \'x\')';
  const p = profileOf([
    [3, 1, NFL_ST_RUNNING, ["main", `${nasty}@lib<&">.so`]],
    [1, 1, NFL_ST_RUNNING, ["main", "tab\there\u0001"]],
  ]);
  p.source = 'a<b>&"c".nfl';
  p.threads = { "1": 'T<&">' };
  const svg = toSvg(p, { perThread: true });
  assert.ok(!svg.includes(nasty));
  assert.ok(svg.includes('data-n="operator&lt;&amp;&quot;&gt;(std::vector&lt;T&gt;&amp;, &#39;x&#39;)"'));
  assert.ok(svg.includes('data-m="lib&lt;&amp;&quot;&gt;.so"'));
  const root = parseXml(svg);
  const frames = framesOf(svg);
  assert.ok(frames.some((f) => f.name === nasty && f.module === 'lib<&">.so'));
  assert.ok(frames.some((f) => f.name === 'T<&"> (thread 1)'));
  assert.ok(frames.some((f) => f.name === "tab\there�"), "control characters XML forbids are replaced");
  assert.equal(findAll(root, (n) => n.name === "title")[0]!.text, 'Flame graph: a<b>&"c".nfl');
  assert.equal(escapeXml(`<&">'`), "&lt;&amp;&quot;&gt;&#39;");
  assert.equal(escapeXml("\ud800x"), "�x");
});

test("the title option replaces the default title and is escaped", () => {
  const root = parseXml(toSvg(demo, { title: "Before <fix> & after" }));
  assert.equal(findAll(root, (n) => n.name === "title")[0]!.text, "Before <fix> & after");
  assert.equal(findAll(root, (n) => hasClass(n, "nfl-title"))[0]!.text, "Before <fix> & after");
});

test("the same input gives the same bytes", () => {
  assert.equal(toSvg(demo), toSvg(demo));
  assert.equal(toSvg(demo, { perThread: true, width: 900 }), toSvg(demo, { perThread: true, width: 900 }));
  // Sample order must not matter: the layout depends only on the merged tree.
  const reversed: Profile = { ...demo, samples: [...demo.samples].reverse() };
  assert.equal(toSvg(reversed), toSvg(demo));
});

test("perThread puts one box per thread on the root", () => {
  const frames = framesOf(toSvg(demo, { perThread: true }));
  const threads = frames.filter((f) => f.depth === 1);
  assert.deepEqual(threads.map((t) => [t.name, t.w, t.cls]), [
    ["main (thread 1)", 610, "nfl-f nfl-base nfl-thread"],
    ["writer (thread 2)", 390, "nfl-f nfl-base nfl-thread"],
  ]);
  const unnamed = framesOf(toSvg({ ...demo, threads: {} }, { perThread: true }));
  assert.deepEqual(unnamed.filter((f) => f.depth === 1).map((t) => t.name), ["thread 1", "thread 2"]);
});

test("width sets the drawing width and defaults to 1200", () => {
  assert.equal(parseXml(toSvg(demo)).attrs["width"], "1200");
  const root = parseXml(toSvg(demo, { width: 800 }));
  assert.equal(root.attrs["width"], "800");
  assert.match(root.attrs["viewBox"] ?? "", /^0 0 800 \d+$/);
  assert.equal(framesOf(toSvg(demo, { width: 800 }))[0]!.pw, 800 - 32 - 1);
});

test("boxes too narrow to see are left out, and the rest keep their place", () => {
  const p = profileOf([
    [50_000, 1, NFL_ST_RUNNING, ["main", "aaa_hot"]],
    [1, 1, NFL_ST_RUNNING, ["main", "bbb_once", "deep"]],
    [49_999, 1, NFL_ST_RUNNING, ["main", "ccc_hot"]],
  ]);
  const frames = framesOf(toSvg(p));
  assert.deepEqual(frames.map((f) => f.name), ["all samples", "main", "aaa_hot", "ccc_hot"]);
  assert.equal(frames[0]!.w, 100_000);
  assert.equal(frames[3]!.x, 50_001, "the skipped box still takes its place in the row");
});

test("an empty profile draws no boxes and says so", () => {
  const svg = toSvg(profileOf([]));
  assert.equal(framesOf(svg).length, 0);
  assert.match(svg, /This profile has no samples/);
  assert.equal(parseXml(svg).attrs["data-total"], "0");
});

test("the file is self-contained: no links, images or imports", () => {
  const svg = toSvg(demo);
  const root = parseXml(svg);
  for (const n of findAll(root, () => true)) {
    for (const [k, v] of Object.entries(n.attrs)) {
      if (k === "xmlns") continue;
      assert.ok(!/https?:|^\/\//.test(v), `<${n.name} ${k}="${v}"> points outside the file`);
      assert.ok(k !== "href" && k !== "xlink:href" && k !== "src", `<${n.name}> has a ${k} attribute`);
    }
  }
  const style = findAll(root, (n) => n.name === "style")[0]!.text;
  assert.ok(!/@import|https?:/.test(style));
  assert.deepEqual(style.match(/url\([^)]*\)/g), ["url(#nfl-hatch)"]);
});

test("the inline script is valid JavaScript and cannot end its CDATA section early", () => {
  const svg = toSvg(demo);
  const scripts = findAll(parseXml(svg), (n) => n.name === "script");
  assert.equal(scripts.length, 1);
  const code = scripts[0]!.text;
  assert.ok(code.length > 1000);
  assert.ok(!code.includes("__CONFIG__"));
  assert.doesNotThrow(() => new vm.Script(code));
  assert.equal(svg.split("]]>").length, 2);
});

test("the legend names the busiest modules, blocked time and missing symbols", () => {
  const root = parseXml(toSvg(demo));
  const items = findAll(root, (n) => hasClass(n, "nfl-lg"));
  const labels = items.map((g) => g.children.find((c) => c.name === "text")!.text);
  // libc.so.6 leads: it is the innermost real code in more samples (the message sends).
  assert.deepEqual(labels, ["libc.so.6", "ioheavy", "Blocked (waiting, not on a CPU)", "No symbol name"]);
  assert.equal(items[2]!.children[0]!.attrs["class"], "nfl-wait");
});

test("golden: merged flame graph", () => {
  checkGolden("flame-demo.svg", toSvg(demo));
});

test("golden: one box per thread, custom title", () => {
  checkGolden("flame-per-thread.svg", toSvg(demo, { perThread: true, title: "ioheavy by thread" }));
});
