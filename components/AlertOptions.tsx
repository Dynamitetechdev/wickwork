'use client';
import { tryAlarm } from '@/lib/alarm';
import { TIMEFRAMES, type Alert, type Timeframe } from '@/lib/types';

export type Frequency = Pick<Alert, 'repeat' | 'tf' | 'remind'>;
/** How often an alert goes off, and whether it keeps ringing. */
export default function AlertOptions({ value, tf, set }: { value: Frequency; /** Timeframe to start from. */ tf: Timeframe; set: (f: Frequency) => void }) {
  const { repeat, remind } = value, candles = repeat === 'bar' || repeat === 'close';
  return <>
    <label className={candles ? 'field' : 'field wide'}><span>How often</span><select value={repeat ?? 'once'} onChange={(e) => {
      const r = e.target.value === 'once' ? undefined : (e.target.value as Alert['repeat']);
      set({ ...value, repeat: r, tf: r === 'bar' || r === 'close' ? value.tf ?? tf : undefined });
    }}><option value="once">Once, then stop</option><option value="always">Every time</option><option value="bar">Once per candle</option><option value="close">When a candle closes</option></select></label>
    {candles && <label className="field"><span>Candle</span><select value={value.tf ?? tf} onChange={(e) => set({ ...value, tf: e.target.value as Timeframe })}>{TIMEFRAMES.map((t) => <option key={t}>{t}</option>)}</select></label>}
    <label className="field wide"><span>Sound</span><select value={remind ?? 'alarm'} onChange={(e) => set({ ...value, remind: e.target.value === 'alarm' ? undefined : Number(e.target.value) })}><option value="alarm">Alarm until I stop it</option><option value={1}>Ring every minute until I stop it</option><option value={5}>Ring every 5 minutes until I stop it</option><option value={0}>Ring once</option></select></label>
    {remind === undefined && <button type="button" className="btn wide" onClick={tryAlarm}>Test the alarm</button>}
  </>;
}
