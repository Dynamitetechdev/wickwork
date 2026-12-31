'use client';
import { memo, useEffect, useRef } from 'react';
import { useQuote } from '@/lib/feed';
import { useSession, useSettings } from '@/lib/store';
import { GROUPS, fmt, getSymbol, label, sourceName, venue } from '@/lib/symbols';
import type { ChartEngine } from '@/lib/engine';
import Icon from './Icon';
import Objects from './Objects';

/** Each row listens to its own symbol, so a tick re-renders one row and nothing else. */
const Row = memo(function Row({ id, active }: { id: string; active: boolean }) {
  const q = useQuote(id), s = getSymbol(id), price = useRef<HTMLSpanElement>(null), row = useRef<HTMLLIElement>(null);
  // Stepping through the list from the keyboard keeps the open symbol in sight.
  useEffect(() => { if (active) row.current?.scrollIntoView({ block: 'nearest' }); }, [active]);
  const change = q ? q.last - q.prev : 0, tone = change >= 0 ? 'up' : 'down';
  useEffect(() => {
    if (!q?.dir) return;
    price.current?.animate([{ color: q.dir > 0 ? 'var(--up)' : 'var(--down)' }, { color: 'var(--text)' }], { duration: 700, easing: 'ease-out' });
  }, [q]);
  return (
    <li ref={row} className={active ? 'row active' : 'row'}>
      <button className="row-main" onClick={() => useSettings.getState().set({ symbol: id })} title={s.name}>
        <b>{label(id)}{venue(id) && <small>{venue(id)}</small>}</b>
        <span className="num" ref={price}>{q ? fmt(q.last, s.digits) : '–'}</span>
        <span className={`num ${tone}`}>{q ? `${change >= 0 ? '+' : '−'}${fmt(Math.abs(change), s.digits)}` : ''}</span>
        <span className={`num ${tone}`}>{q ? `${change >= 0 ? '+' : '−'}${Math.abs((change / q.prev) * 100).toFixed(2)}%` : ''}</span>
      </button>
      <button className="row-x" aria-label={`Remove ${id}`} onClick={() => {
        const st = useSettings.getState(); st.set({ watchlist: st.watchlist.filter((x) => x !== id) });
      }}><Icon name="close" size={13} /></button>
    </li>
  );
});

function Details({ id }: { id: string }) {
  const q = useQuote(id), s = getSymbol(id), change = q ? q.last - q.prev : 0;
  return (
    <section className="details" aria-label={`${id} details`}>
      <h2>{label(id)}</h2><p className="muted">{s.name}</p>
      {q && <><p className="big-price num">{fmt(q.last, s.digits)}</p>
        <p className={`num ${change >= 0 ? 'up' : 'down'}`}>{change >= 0 ? '+' : '−'}{fmt(Math.abs(change), s.digits)} ({((change / q.prev) * 100).toFixed(2)}%)</p></>}
      <p className="muted">{s.source === 'binance' ? 'Binance spot, live, 24 h change' : !q ? '' : s.group === 'Crypto' ? `${sourceName(id, q.source)}, every 3 s, 24 h change` : q.source === 'capital' ? 'Capital.com, every 5 s' : `${sourceName(id, q.source)}, every 15 s, may be delayed`}</p>
    </section>
  );
}

export default function Watchlist({ engine }: { engine: ChartEngine | null }) {
  const list = useSettings((s) => s.watchlist), symbol = useSettings((s) => s.symbol), side = useSettings((s) => s.side), set = useSettings((s) => s.set);
  const tabs = <div className="seg" role="group" aria-label="Side panel">{([['watch', 'Watchlist'], ['objects', 'Objects']] as const).map(([k, name]) => <button key={k} aria-pressed={side === k} onClick={() => set({ side: k })}>{name}</button>)}</div>;
  if (side === 'objects') return <aside className="watch" aria-label="Objects"><header>{tabs}</header>{engine && <Objects engine={engine} />}</aside>;
  return (
    <aside className="watch" aria-label="Watchlist">
      <header>{tabs}
        <button className="icon" title="Add a symbol" aria-label="Add a symbol" onClick={() => useSession.getState().set({ dialog: 'symbol' })}><Icon name="plus" /></button>
      </header>
      <div className="cols"><span>Symbol</span><span>Last</span><span>Chg</span><span>Chg%</span></div>
      <div className="watch-scroll">
        {GROUPS.map((g) => {
          const ids = list.filter((id) => getSymbol(id).group === g);
          return ids.length ? <section key={g}><h3>{g}</h3><ul>{ids.map((id) => <Row key={id} id={id} active={id === symbol} />)}</ul></section> : null;
        })}
        {!list.length && <p className="empty">Nothing here yet. Add a symbol to follow its price.</p>}
      </div>
      <Details id={symbol} />
    </aside>
  );
}
