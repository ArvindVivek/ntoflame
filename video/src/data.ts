// Everything entry-specific that is not picture: the timeline, the narration and every number on screen.
// Each number names the file it came from. All of them are development numbers (run of 2026-11-30);
// after the quiet-machine run, change them here and nowhere else.
import clipsJson from './generated/clips.json';
import flamesJson from './generated/flames.json';
import type { FlameData } from './kit/FlameGraph';
import type { ClipData } from './kit/Terminal';
import { withVoice, type SceneSpec } from './kit/timing';
import voiceTiming from './voice-timing.json';

export const clips = clipsJson as unknown as Record<'record' | 'accuracy' | 'reply' | 'stale', ClipData>;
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
    end: 32,
    narration:
      "Picture a long day at the test bench. One process on your QNX target is taking far longer than it should, people are waiting on you, and all you want to know is where the time is going. On Linux I would run perf and look at a flame graph without even thinking about it. QNX has good tools of its own, like the profiler inside the Momentics IDE, but I missed that one-command habit in a terminal, so I built it.",
  },
  {
    id: 'demo',
    label: 'Live on QNX 8.0',
    start: 32,
    end: 63,
    narration:
      "It's called ntoflame, and this is really all there is to using it. Here I'm pointing it at SQLite's own benchmark, running on QNX 8.0. That one command copies a small agent over ssh, samples every thread's call stack 499 times a second through /proc, and brings the recording back, with no rebuild and no IDE. One more command turns it into this flame graph, where the wider a box is, the more of the time went there.",
  },
  {
    id: 'found',
    label: 'What it found',
    start: 63,
    end: 90,
    narration:
      'And here is what it found. SQLite was on the CPU for a little under half of the samples. For more than a quarter of them it was parked inside a message send, waiting for somebody else to reply. Because ntoflame labels those waits, you can read straight off the graph who that somebody was, and for seventeen percent of the samples it was devb-eide, the disk driver.',
  },
  {
    id: 'qnx',
    label: 'Why this is a QNX tool',
    start: 90,
    end: 129,
    narration:
      "That label is the part that only makes sense on QNX. File I/O here is a message to another process, so the kernel knows exactly which server a blocked thread is waiting for, and ntoflame simply asks. QNX also taught me something I didn't expect. When I read the registers of a thread running on the other CPU, about one read in four came back stale, and pausing the thread first wasn't enough. I had to pause it and then wait until it had really stopped, and after that the readings agreed 99.9 percent of the time.",
  },
  {
    id: 'trust',
    label: 'Can you trust it?',
    start: 129,
    end: 158,
    narration:
      'So can you trust what it tells you? I check it against programs where I already know the answer. This one spends exactly seventy percent of its time in a single function, and ntoflame measured 69.8 percent on two CPUs and 69.9 on one. I should be upfront that all of this ran in a QNX 8.0 virtual machine under QEMU, so these are shares of samples and not timings.',
  },
  {
    id: 'close',
    label: 'The numbers',
    start: 158,
    end: 167,
    narration: 'ntoflame is open source, and every number you just heard is sitting in the evidence folder of the repo. Thanks for watching.',
  },
  // Silent end card after the last word.
  { id: 'outro', label: '', start: 167, end: 172, narration: '' },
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
  note: 'development numbers, run of 2026-11-30',
  sampleRate: { value: 499, source: 'evidence/demo/st1-wall.agent.txt' },
  sqlite: {
    samples: 9972,
    seconds: 20,
    states: [
      { label: 'RUNNING', value: 47.7 },
      { label: 'REPLY', value: 27.6 },
      { label: 'READY', value: 24.3 },
      { label: 'MUTEX', value: 0.4 },
    ],
    statesSource: 'evidence/demo/st1-wall.report.txt',
    devb: { percent: 17.4, count: 1737, of: 9972, source: 'evidence/demo/st1-wall.folded.txt' },
    samplerCpu: { percent: 1.1, source: 'evidence/demo/st1-wall.agent.txt' },
  },
  staleRead: {
    reads: 2000,
    rows: [
      { label: 'No pause', variant: 'variant=nohold', percent: 75.3, result: 'FAIL' },
      { label: 'Pause, then read', variant: 'variant=hold', percent: 81.6, result: 'FAIL' },
      { label: 'Pause, wait until stopped', variant: 'variant=hold+wait', percent: 99.9, result: 'PASS' },
    ],
    source: 'evidence/probes/p5-nohold-2cpu.log, p5-hold-2cpu.log',
  },
  accuracy: {
    truth: 70,
    truthSource: 'evidence/accuracy/2cpu/spin-cpu.truth.txt',
    rows: [
      { label: '2 CPUs', value: 69.8, lo: 68.9, hi: 70.7, count: '6,956 of 9,969 samples', source: 'evidence/accuracy/2cpu/summary.md' },
      { label: '1 CPU', value: 69.9, lo: 69.0, hi: 70.8, count: '6,980 of 9,987 samples', source: 'evidence/accuracy/1cpu/summary.md' },
    ],
  },
  replyLabel: { percent: 99.9, count: '9,968 of 9,982 samples', source: 'evidence/accuracy/2cpu/summary.md' },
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
export const built = ['C agent on the target, reading /proc', 'TypeScript host on Node', 'Probes P1 to P11 run on the guest first'];
