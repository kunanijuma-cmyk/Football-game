import { loadMuted, saveMuted } from "./save";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let sfxBus: GainNode | null = null;
let crowdBus: GainNode | null = null;
let crowdSource: AudioBufferSourceNode | null = null;
let muted = false;
let booted = false;

function context() {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC();
    master = ctx.createGain();
    sfxBus = ctx.createGain();
    crowdBus = ctx.createGain();
    sfxBus.connect(master);
    crowdBus.connect(master);
    master.connect(ctx.destination);
    muted = loadMuted();
    master.gain.value = muted ? 0 : 0.85;
    crowdBus.gain.value = 0.0001;
  }
  return ctx;
}

export function unlockAudio() {
  const c = context();
  if (c.state === "suspended") void c.resume();
  if (!booted) {
    booted = true;
    startCrowd();
  }
}

export function resumeAudio() {
  if (ctx && ctx.state === "suspended") void ctx.resume();
}

export function toggleMute() {
  context();
  muted = !muted;
  saveMuted(muted);
  master?.gain.setTargetAtTime(muted ? 0 : 0.85, ctx!.currentTime, 0.03);
  return muted;
}

export function isMuted() {
  return muted;
}

function startCrowd() {
  if (!ctx || !crowdBus || crowdSource) return;
  const len = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let brown = 0;
  for (let i = 0; i < len; i++) {
    brown = (brown + (Math.random() * 2 - 1) * 0.04) * 0.98;
    const cheer = Math.sin(i * 0.017) * 0.15 + Math.sin(i * 0.009) * 0.1;
    data[i] = brown * 0.6 + (Math.random() * 2 - 1) * 0.08 + cheer * 0.05;
  }
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 480;
  filter.Q.value = 0.6;
  src.connect(filter);
  filter.connect(crowdBus);
  src.start();
  crowdSource = src;
}

export function setCrowd(level: number) {
  if (!ctx || !crowdBus) return;
  const g = muted ? 0 : 0.015 + level * level * 0.22;
  crowdBus.gain.setTargetAtTime(g, ctx.currentTime, 0.08);
}

function burst(freq: number, dur: number, type: OscillatorType, gain: number, slide = 0) {
  if (!ctx || !sfxBus) return;
  const t = ctx.currentTime;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g);
  g.connect(sfxBus);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function noise(dur: number, gain: number, freq: number) {
  if (!ctx || !sfxBus) return;
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * dur);
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(sfxBus);
  src.start(t);
  src.stop(t + dur + 0.02);
}

export function playSfx(name: string) {
  if (!booted) return;
  const pitch = 0.94 + Math.random() * 0.12;
  switch (name) {
    case "kick":
      noise(0.09, 0.35, 900);
      burst(140 * pitch, 0.08, "sine", 0.22, -80);
      break;
    case "bounce":
      noise(0.05, 0.12, 1200);
      burst(220 * pitch, 0.05, "triangle", 0.08, -60);
      break;
    case "whistle":
      burst(1760, 0.18, "sine", 0.08);
      burst(1980, 0.22, "sine", 0.05);
      break;
    case "whistle3":
      burst(1880, 0.16, "sine", 0.08);
      window.setTimeout(() => burst(1880, 0.16, "sine", 0.08), 220);
      window.setTimeout(() => burst(2100, 0.34, "sine", 0.09), 460);
      break;
    case "post":
      burst(640 * pitch, 0.07, "square", 0.06);
      noise(0.08, 0.18, 2400);
      break;
    case "goal":
      noise(0.4, 0.3, 500);
      burst(90, 0.35, "sine", 0.3, -40);
      burst(520, 0.2, "triangle", 0.08);
      break;
    case "save":
      noise(0.12, 0.22, 800);
      burst(300, 0.1, "triangle", 0.12, -100);
      break;
    case "net":
      noise(0.2, 0.16, 1400);
      break;
    default:
      break;
  }
}
