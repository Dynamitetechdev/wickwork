import { attached, checkAlert, checkDrawing, judge, judgeCloses } from './alerts';
import { fetchBars, onAnyTick } from './feed';
import { notify, unnotify } from './notify';
import { useSession, useSettings } from './store';
import { fmt, fullLabel, getSymbol, type Source } from './symbols';
import { nameOf } from './tools';
import { TF_SECONDS, type Alert, type Drawing, type Timeframe } from './types';

let audio: AudioContext | null = null;
/** Creating an AudioContext blocks the page for ~100 ms, so it happens when an alert is set, never on a chart click. */
export function prepareAudio() {
  if (!audio) { audio = new AudioContext(); audio.onstatechange = heardState; }
  heardState(); syncAlarm();
}
/** Browsers keep a page silent until it has been clicked or tapped. */
const heardState = () => { const muted = audio?.state !== 'running'; if (useSession.getState().muted !== muted) useSession.getState().set({ muted }); };
const unlockAudio = () => { if (audio && audio.state !== 'running') void audio.resume(); };

/** A trill and a short gap, like a telephone. The browser loops it by itself, so a tab in the background keeps sounding on time. */
function ringtone(ctx: AudioContext) {
  const rate = ctx.sampleRate, buffer = ctx.createBuffer(1, Math.round(rate * 1.8), rate), out = buffer.getChannelData(0), note = 0.1;
  for (let i = 0; i < rate * 1.2; i++) {
    const t = i / rate, at = t % note, f = Math.floor(t / note) % 2 ? 1175 : 880, w = 2 * Math.PI * f * at;
    // Overtones carry through a room, and soft edges avoid clicks.
    out[i] = 0.55 * (Math.sin(w) + 0.45 * Math.sin(2 * w) + 0.3 * Math.sin(3 * w)) * Math.min(1, at / 0.006, (note - at) / 0.006);
  }
  return buffer;
}
let tone: AudioBuffer | null = null, alarm: AudioBufferSourceNode | null = null;
function play(loop: boolean) {
  const node = audio!.createBufferSource();
  node.buffer = tone ??= ringtone(audio!); node.loop = loop; node.connect(audio!.destination); node.start();
  return node;
}
/** Sounds for as long as any alert that wants an alarm is ringing. */
function syncAlarm() {
  const { alerts, drawings } = useSettings.getState(), on = !useSession.getState().catching && alerts.some((a) => a.ringing && a.remind === undefined && attached(a, drawings));
  if (on && !alarm && audio) alarm = play(true);
  else if (!on && alarm) { alarm.stop(); alarm = null; }
}
/** Lets someone set their volume before relying on it. */
export function tryAlarm() { prepareAudio(); void audio!.resume().then(() => { if (!alarm) play(false); }); }
function chime() {
  if (!audio) return;
  [660, 880].forEach((f, i) => {
    const o = audio!.createOscillator(), g = audio!.createGain(), t = audio!.currentTime + i * 0.16;
    o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
    o.connect(g).connect(audio!.destination); o.start(t); o.stop(t + 0.4);
  });
}

const cfg = useSettings, drawingOf = (a: Alert): Drawing | null => (a.drawing && cfg.getState().drawings[a.symbol]?.find((x) => x.id === a.drawing)) || null;
export const patchAlert = (id: string, p: Partial<Alert>) => cfg.getState().set({ alerts: cfg.getState().alerts.map((a) => (a.id === id ? { ...a, ...p } : a)) });
export const stopRinging = (id: string) => { patchAlert(id, { ringing: undefined }); void unnotify(id); };

/** What an alert is about, for its message while it rings. */
export function ringTitle(a: Alert) {
  const d = drawingOf(a);
  return d ? `${fullLabel(a.symbol)} reached ${nameOf(d)}` : `${fullLabel(a.symbol)} ${a.repeat === 'close' ? 'closed past' : 'crossed'} ${fmt(a.price, getSymbol(a.symbol).digits)}`;
}
function announce(a: Alert, title: string, body: string) {
  // A ringing alert has its own message with a Stop button.
  if (!a.ringing) useSession.getState().toast(title, body);
  if (a.remind !== undefined) chime();
  void notify(title, body, a.id, () => stopRinging(a.id), !!a.ringing);
}

function onPrice(id: string, price: number, source: Source) {
  if (useSession.getState().catching) return;
  const before = cfg.getState();
  // Two sources never quite agree. Changing from one to the other must not look like price crossing a line.
  if (before.sources[id] !== source) before.set({ sources: { ...before.sources, [id]: source }, alerts: before.alerts.map((a) => (a.symbol === id && !a.firedAt ? { ...a, side: null } : a)) });
  const { alerts, set } = cfg.getState(), digits = getSymbol(id).digits, closes = new Set<Timeframe>();
  let changed = false;
  const said: [Alert, string, string][] = [];
  const next = alerts.map((a) => {
    if (a.symbol !== id || a.firedAt || a.paused) return a;
    const d = drawingOf(a);
    if (a.drawing && !d) return a;
    if (a.repeat === 'close') closes.add(a.tf ?? '1h');
    const r = judge(a, d ? checkDrawing(a, d, price, Date.now() / 1000) : checkAlert(a, price), Date.now());
    if (r.next !== a) changed = true;
    if (r.fired) said.push([r.next, d ? `${fullLabel(a.symbol)} touched ${nameOf(d)}` : `${fullLabel(a.symbol)} crossed ${fmt(a.price, digits)}`, (!d && a.note) || `Now ${fmt(price, digits)}`]);
    return r.next;
  });
  if (changed) set({ alerts: next });
  said.forEach((x) => announce(...x));
  closes.forEach((tf) => void onClose(id, tf, source));
}

/** When each symbol and timeframe is next worth asking about. */
const due = new Map<string, number>(), /** After a failed request, when to try again. */ retry = new Map<string, number>();
/** Reads the finished candle itself instead of trusting the last live price, which may be old if the computer slept or the tab was held back. */
async function onClose(id: string, tf: Timeframe, source: Source) {
  const key = `${id}|${tf}`, mine = (a: Alert) => a.symbol === id && a.repeat === 'close' && (a.tf ?? '1h') === tf && !a.firedAt && !a.paused, wait = due.get(key) ?? 0;
  if (wait === Infinity || Date.now() < (retry.get(key) ?? 0) || (Date.now() < wait && !cfg.getState().alerts.some((a) => mine(a) && a.seen === undefined))) return;
  due.set(key, Infinity);
  try {
    const { bars } = await fetchBars(id, tf, { tail: true }), now = Date.now(), step = TF_SECONDS[tf] * 1000, digits = getSymbol(id).digits, start = (bars.at(-1)?.time ?? 0) * 1000;
    // Our server may hand out a candle a few seconds old, so give a close a moment to settle.
    due.set(key, start + (Math.floor((now - start) / step) + 1) * step + (source === 'binance' ? 2000 : 6000));
    const said: [Alert, string, string][] = [], { alerts, set } = cfg.getState();
    let changed = false;
    const next = alerts.map((a) => {
      const d = drawingOf(a);
      if (!mine(a) || (a.drawing && !d)) return a;
      const r = judgeCloses(a, bars, now, d);
      if (r.next !== a) changed = true;
      const where = d ? `${r.next.side === 'in' ? 'inside' : 'past'} ${nameOf(d)}` : `${r.next.side} ${fmt(a.price, digits)}`;
      if (r.fired) said.push([r.next, `${fullLabel(id)} ${tf} closed ${where}`, (!d && a.note) || `Closed at ${fmt(r.close, digits)}`]);
      return r.next;
    });
    if (changed) set({ alerts: next });
    said.forEach((x) => announce(...x));
  } catch { due.set(key, 0); retry.set(key, Date.now() + 15000); }
}

function ringAgain() {
  const { alerts, drawings, set } = cfg.getState(), now = Date.now(), again = alerts.filter((a) => a.ringing && a.remind && attached(a, drawings) && now - a.ringing >= a.remind * 60000 - 500);
  if (!again.length) return;
  set({ alerts: alerts.map((a) => (again.includes(a) ? { ...a, ringing: now } : a)) });
  chime();
  for (const a of again) void notify(ringTitle(a), 'Still waiting for you. Click to stop the reminders.', a.id, () => stopRinging(a.id), true);
}

export function startAlarms() {
  const off = onAnyTick(onPrice), timer = setInterval(ringAgain, 2000), worker = navigator.serviceWorker;
  // Clicking the notification counts as having seen it.
  const heard = (e: MessageEvent) => { if (typeof e.data?.seen === 'string') stopRinging(e.data.seen); };
  const unsub = cfg.subscribe(syncAlarm), caught = useSession.subscribe((s, old) => { if (s.catching !== old.catching) syncAlarm(); }), wakes = ['pointerdown', 'pointerup', 'keydown'];
  worker?.addEventListener('message', heard); wakes.forEach((k) => window.addEventListener(k, unlockAudio, true)); syncAlarm();
  return () => { off(); clearInterval(timer); worker?.removeEventListener('message', heard); wakes.forEach((k) => window.removeEventListener(k, unlockAudio, true)); unsub(); caught(); alarm?.stop(); alarm = null; };
}
