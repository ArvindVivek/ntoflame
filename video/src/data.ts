// Everything entry-specific that is not picture: the timeline, the narration and the numbers from evidence/.
// The film is built on one continuous recording (footage/take.mp4, see video/take/README.md): numbers shown over
// the take come from its marks (footage/take.events.json); numbers in the graphic scenes come from evidence/ and
// name their file below. If a number changes, change it here and nowhere else.
import flamesJson from './generated/flames.json';
import type { FlameData } from './kit/FlameGraph';
import { withVoice, type SceneSpec } from './kit/timing';
import voiceTiming from './voice-timing.json';

export const flames = flamesJson as unknown as Record<'sqliteWall' | 'spinCpu', FlameData>;

export const product = {
  name: 'ntoflame',
  tagline: 'Sampling profiler and flame graphs for QNX 8.0, from the command line.',
  target: '8.0 · QEMU guest',
  disclosure: 'QNX 8.0 in a QEMU/KVM virtual machine, not device hardware',
  repo: 'github.com/ArvindVivek/ntoflame',
  license: 'Apache-2.0',
  category: 'Developer Tooling & Host Tools',
  event: 'QNX Global Hackathon 2026',
};

// Scene times and words are copied from docs/voiceover-script.md (one paragraph per scene). Take scenes (label '')
// play their stretch of the take from footage/EDL.json; the tmux status line is their header. To re-time a scene,
// change its start and end here (and the scenes after it); scripts/take.mjs refits the take to the new lengths.
const baseScenes: SceneSpec[] = [
  {
    id: 'instant',
    label: '',
    start: 0,
    end: 14,
    narration: 'A SQLite benchmark is started on a QNX 8.0 target, and the right pane then reads its thread state with pidin. Each line is true for one instant; none says where the time goes.',
  },
  { id: 'record', label: '', start: 14, end: 35, narration: 'Momentics profiles QNX programs inside the IDE. ntoflame works from a terminal: one command records the whole run. A small agent on the target samples every thread while the benchmark runs. When the run ends, the recording returns to the host: 58,172 samples at 499 a second.' },
  { id: 'report', label: '', start: 35, end: 50.7, narration: 'ntoflame report turns the recording into text, giving every thread state and every wait a share of the samples with a 95 percent range. The largest wait comes first: a message send to devb-eide, the disk driver, blocked 52.2 percent of all samples.' },
  { id: 'graph', label: '', start: 50.7, end: 70.6, narration: 'The same recording opens as a flame graph in the browser, where blocked time is drawn in blue grey and labelled with the process it waits for. A search for devb-eide lights about two thirds of the samples, and a click on the SQLite function that reads database pages, getPageNormal, shows most of those waits beneath it.' },
  {
    id: 'why-qnx',
    label: 'Why QNX',
    start: 70.6,
    end: 90.4,
    narration:
      'A file read on QNX is a message to the driver, so the kernel records which process each blocked thread waits on, and the agent reads that through the process file system. Registers read while a thread runs were right only 79.7 percent of the time, so the agent pauses each thread until it stops.',
  },
  { id: 'explain', label: '', start: 90.4, end: 108.2, narration: "ntoflame explain sends only the text report, not the recording, to a model in a live model call, and checks each suggestion's share against the report. The first of its suggestions is to keep more database pages cached, so that fewer pages are read from the disk." },
  { id: 'change', label: '', start: 108.2, end: 127.2, narration: 'The benchmark is recorded again with one option changed, a page cache of one hundred thousand pages, and ntoflame diff then compares the two recordings function by function. The largest change is in the function that reads the pages: getPageNormal falls from 63.0 to 0.7 percent.' },
  { id: 'before-after', label: 'Before and after', start: 127.2, end: 142.6, narration: 'The two flame graphs show the same benchmark before and after. The second run needed 17,263 samples instead of 58,172, with far fewer disk reads.' },
  { id: 'known', label: '', start: 142.6, end: 157.6, narration: "A last test has a known answer: a planted program pinned to one processor spends 70 percent of its time in one function. ntoflame reports 69.4 percent, and the program's own clock measures 70.0 percent." },
  {
    id: 'close',
    label: 'Measured on QNX 8.0',
    start: 157.6,
    end: 175.8,
    narration:
      "These are shares of samples, not timings, measured in a QNX 8.0 virtual machine, and each figure here is in the repository's evidence folder. ntoflame is open source under the Apache 2.0 license.",
  },
];

// With a recording (npm run voice), every scene's start and end follow its real voice: see video/README.md.
export const scenes: SceneSpec[] = withVoice(baseScenes, voiceTiming as never);

export const scene = (id: string): SceneSpec => {
  const s = scenes.find((x) => x.id === id);
  if (!s) throw new Error(`no scene "${id}"`);
  return s;
};

// ---- numbers from evidence/ (graphic scenes only) --------------------------------------------------
export const numbers = {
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
  // The page-cache change as shares (samples are time, so a sample count depends on how fast the host ran; a
  // share does not): getPageNormal, the SQLite function that reads a page, in four quiet before/after pairs.
  // The take's own pair (63.0% to 0.7%) is shown in the take; the card quotes the evidence runs.
  explain: {
    function: 'getPageNormal',
    before: { lo: 61.5, hi: 63.3, mean: 62.55 },
    after: { lo: 0.3, hi: 0.6 },
    pairs: 4,
    source: 'evidence/explain-rerun/diff.txt, explain-rerun-2..4/diff.txt',
  },
  replyLabel: { percent: 99.9, count: '9,963 of 9,971 samples', source: 'evidence/accuracy/2cpu/summary.md' },
  environment: {
    guest: 'QNX 8.0.0 x86_64 guest',
    qemu: 'QEMU 10.2.1 with KVM',
    host: 'WSL2 (Ubuntu) on a Windows 11 PC',
    source: 'evidence/accuracy/2cpu/setup.txt',
  },
};
