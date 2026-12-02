// Everything entry-specific that is not picture: the timeline, the narration and every number on screen.
// Each number names the file it came from. All of them are the quiet-machine run of 2026-12-01 (one guest, idle PC);
// if a number changes, change it here and nowhere else.
import clipsJson from './generated/clips.json';
import flamesJson from './generated/flames.json';
import type { FlameData } from './kit/FlameGraph';
import type { ClipData } from './kit/Terminal';
import { withVoice, type SceneSpec } from './kit/timing';
import voiceTiming from './voice-timing.json';

export const clips = clipsJson as unknown as Record<'record' | 'accuracy' | 'reply' | 'stale' | 'diff', ClipData>;
export const flames = flamesJson as unknown as Record<'sqliteWall' | 'spinCpu', FlameData>;

export const product = {
  name: 'ntoflame',
  tagline: 'Sampling profiler and flame graphs for QNX 8.0, from the command line.',
  target: '8.0 · QEMU guest',
  repo: 'github.com/ArvindVivek/ntoflame',
  license: 'Apache-2.0',
  category: 'Developer Tooling',
  event: 'QNX Global Hackathon 2026',
};

// Scene times and words are copied from docs/voiceover-script.md. To re-time a scene, change its
// start and end here (and the scenes after it); cues inside a scene follow the words automatically.
const baseScenes: SceneSpec[] = [
  {
    id: 'problem',
    label: 'The problem',
    start: 0,
    end: 26,
    narration:
      "A test engineer has a QNX target on the bench. One process on it runs far more slowly than expected, and the only evidence so far is a list of running threads that shows nothing unusual. QNX already offers a profiler inside the Momentics IDE, but a single terminal command that produces a flame graph is missing, and ntoflame was written to supply it.",
  },
  {
    id: 'demo',
    label: 'Live on QNX 8.0',
    start: 26,
    end: 54,
    narration:
      "Here ntoflame is applied to the benchmark that ships with SQLite, running on QNX 8.0. One command copies a small agent to the target over ssh. The agent samples every thread's stack 499 times a second through /proc, and the recording returns to the host with no rebuild. A second command produces a flame graph, in which the width of each box shows its share of the samples.",
  },
  {
    id: 'found',
    label: 'What it found',
    start: 54,
    end: 79,
    narration:
      "The graph shows SQLite running on the processor in about forty percent of the samples, and blocked in a message send, which on QNX means waiting for another process to reply, in about a third. ntoflame labels each wait with the process being waited on, and for about a quarter of all samples that process was devb-eide, the disk driver.",
  },
  {
    id: 'qnx',
    label: 'Why this is a QNX tool',
    start: 79,
    end: 114,
    narration:
      "This labelling depends on QNX itself. File access works by sending a message to a separate server process, so the kernel records which server each blocked thread is waiting for, and the tool reads it directly. A subtlety appeared as well. Reading the registers of a thread on the other processor gave a stale value about one time in five, even after the thread had been paused. The sampler therefore waits until the thread has actually stopped, after which the readings agreed essentially every time.",
  },
  {
    id: 'trust',
    label: 'Can you trust it?',
    start: 114,
    end: 139,
    narration:
      "To confirm the figures, ntoflame was checked against a program with a known answer. The test program spends exactly seventy percent of its time in one function, and ntoflame reported 70.0 percent on two processors and 70.6 on one. These runs took place in a QNX 8.0 virtual machine under QEMU, so the figures are shares of samples and not timings.",
  },
  {
    id: 'claude',
    label: "Claude's suggestion",
    start: 139,
    end: 160,
    narration:
      "Claude was then asked to read the SQLite profile and suggest a change, and its first suggestion was a larger page cache. After that single change, the page reads on over sixty percent of the stacks nearly vanished, and the whole run needed around sixty percent fewer samples.",
  },
  {
    id: 'close',
    label: 'Close',
    start: 160,
    end: 169,
    narration:
      "ntoflame is open source, and every number in this video is in the evidence folder of the repository. Thank you for watching.",
  },
  // Silent end card after the last word.
  { id: 'outro', label: '', start: 169, end: 174, narration: '' },
];

// With a recording (npm run voice), every scene's start and end follow its real voice: see video/README.md.
export const scenes: SceneSpec[] = withVoice(baseScenes, voiceTiming as never);

export const scene = (id: string): SceneSpec => {
  const s = scenes.find((x) => x.id === id);
  if (!s) throw new Error(`no scene "${id}"`);
  return s;
};

// ---- numbers -----------------------------------------------------------------------------------
export const numbers = {
  note: 'quiet-machine run of 2026-12-01',
  sampleRate: { value: 499, source: 'evidence/demo/st1-wall.agent.txt' },
  sqlite: {
    samples: 9978,
    seconds: 20,
    states: [
      { label: 'RUNNING', value: 39.1 },
      { label: 'REPLY', value: 35.3 },
      { label: 'READY', value: 24.6 },
      { label: 'MUTEX', value: 1.0 },
    ],
    statesSource: 'evidence/demo/st1-wall.report.txt',
    devb: { percent: 24.0, count: 2393, of: 9978, source: 'evidence/demo/st1-wall.folded.txt' },
    samplerCpu: { percent: 1.2, source: 'evidence/demo/st1-wall.agent.txt' },
  },
  staleRead: {
    reads: 2000,
    rows: [
      { label: 'No pause', variant: 'variant=nohold', percent: 79.7, result: 'FAIL' },
      { label: 'Pause, then read', variant: 'variant=hold', percent: 82.3, result: 'FAIL' },
      { label: 'Pause, wait until stopped', variant: 'variant=hold+wait', percent: 99.9, result: 'PASS' },
    ],
    source: 'evidence/probes/p5-nohold-2cpu.log, p5-hold-2cpu.log',
  },
  accuracy: {
    truth: 70,
    truthSource: 'evidence/accuracy/2cpu/spin-cpu.truth.txt',
    rows: [
      { label: '2 CPUs', value: 70.0, lo: 69.1, hi: 70.9, count: '6,929 of 9,896 samples', source: 'evidence/accuracy/2cpu/summary.md' },
      { label: '1 CPU', value: 70.6, lo: 69.7, hi: 71.5, count: '7,045 of 9,976 samples', source: 'evidence/accuracy/1cpu/summary.md' },
    ],
  },
  // Claude's first suggestion (a larger page cache), applied once; four before/after pairs of two whole runs each.
  explain: {
    function: 'getPageNormal',
    before: 63.3,
    after: 0.3,
    pairs: [
      { before: 40670, after: 24725 },
      { before: 40118, after: 16175 },
      { before: 39659, after: 15110 },
      { before: 39652, after: 25900 },
    ],
    source: 'evidence/explain-rerun*/diff.txt, summary.txt; evidence/defects/after_bimodal_root_cause.txt',
  },
  replyLabel: { percent: 99.9, count: '9,963 of 9,971 samples', source: 'evidence/accuracy/2cpu/summary.md' },
  environment: {
    guest: 'QNX 8.0.0 x86_64 guest',
    uname: 'QNX ntoflame 8.0.0 2026/10/30-09:10:05EDT x86pc x86_64',
    qemu: 'QEMU 10.2.1 with KVM',
    host: 'WSL2 (Ubuntu) on a Windows 11 PC',
    source: 'evidence/accuracy/2cpu/setup.txt',
  },
};

// Context shown in scene 1, from README.md "Where it fits". No market statistics are shown:
// neither this repo nor the planning repo's docs/04-market-and-judges.md has a sourced one.
export const context = {
  source: 'README.md, "Where it fits"',
  tools: [
    { name: 'System Profiler', what: 'every kernel event, viewed in the IDE' },
    { name: 'pidin', what: 'what each thread is doing right now' },
    { name: 'Application Profiler', what: 'where a program spends time, inside the IDE' },
  ],
  gap: 'one command in a terminal, out comes a flame graph',
};

// "How it was built", from docs/submission-form.md (facts only; no counts that are not in evidence/).
export const built = ['C agent on the target, reading /proc', 'TypeScript host on Node', 'Probes P1 to P12 run on the guest first'];
