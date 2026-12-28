import { attached, checkAlert, checkDrawing, judge, judgeCloses } from './alerts';
import { fetchBars, onAnyTick } from './feed';
import { notify } from './notify';
import { useSession, useSettings } from './store';
import { fmt, getSymbol, type Source } from './symbols';
import { nameOf } from './tools';
import { TF_SECONDS, type Alert, type Drawing, type Timeframe } from './types';

let audio: AudioContext | null = null;
/** Creating an AudioContext blocks the page for ~100 ms, so it happens when an alert is set, never on a chart click. */
export const prepareAudio = () => { audio ??= new AudioContext(); };
const unlockAudio = () => { if (audio?.state === 'suspended') void audio.resume(); };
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
export const stopRinging = (id: string) => patchAlert(id, { ringing: undefined });

/** What an alert is about, for its message while it rings. */
export function ringTitle(a: Alert) {
  const d = drawingOf(a);
  return d ? `${a.symbol} reached ${nameOf(d)}` : `${a.symbol} ${a.repeat === 'close' ? 'closed past' : 'crossed'} ${fmt(a.price, getSymbol(a.symbol).digits)}`;
}
function announce(a: Alert, title: string, body: string) {
  // A ringing alert has its own message with a Stop button.
  if (!a.ringing) useSession.getState().toast(title, body);
  chime(); void notify(title, body, a.id, () => stopRinging(a.id));
}

function onPrice(id: string, price: number, source: Source) {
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
    if (r.fired) said.push([r.next, d ? `${a.symbol} touched ${nameOf(d)}` : `${a.symbol} crossed ${fmt(a.price, digits)}`, (!d && a.note) || `Now ${fmt(price, digits)}`]);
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
      if (r.fired) said.push([r.next, `${id} ${tf} closed ${where}`, (!d && a.note) || `Closed at ${fmt(r.close, digits)}`]);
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
  for (const a of again) void notify(ringTitle(a), 'Still waiting for you. Click to stop the reminders.', a.id, () => stopRinging(a.id));
}

export function startAlarms() {
  const off = onAnyTick(onPrice), timer = setInterval(ringAgain, 2000), worker = navigator.serviceWorker;
  // Clicking the notification counts as having seen it.
  const heard = (e: MessageEvent) => { if (typeof e.data?.seen === 'string') stopRinging(e.data.seen); };
  worker?.addEventListener('message', heard); window.addEventListener('pointerdown', unlockAudio);
  return () => { off(); clearInterval(timer); worker?.removeEventListener('message', heard); window.removeEventListener('pointerdown', unlockAudio); };
}
