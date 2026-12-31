import type { ChartEngine } from '@/lib/engine';
import type { CommandId } from '@/lib/keys';
import { useSession, useSettings } from '@/lib/store';
import { GROUPS, getSymbol, label } from '@/lib/symbols';
import { armTool } from './Toolbar';

export function snapshot(engine: ChartEngine) {
  const { symbol, tf } = useSettings.getState(), a = document.createElement('a');
  a.href = engine.screenshot().toDataURL('image/png'); a.download = `${label(symbol)}-${tf}.png`; a.click();
}
/** Steps through the watchlist in the order it is shown. */
function walk(by: 1 | -1) {
  const { watchlist, symbol, set } = useSettings.getState(), ids = GROUPS.flatMap((g) => watchlist.filter((id) => getSymbol(id).group === g)), at = ids.indexOf(symbol);
  if (ids.length) set({ symbol: ids[at < 0 ? 0 : (at + by + ids.length) % ids.length] });
}

/** Every command, whether it comes from a key, quick search or a button. */
export function run(id: CommandId, engine: ChartEngine) {
  const s = useSession.getState(), c = useSettings.getState(), { draw } = engine, replay = s.replay === 'on';
  const does: Record<CommandId, () => void> = {
    quick: () => s.set({ dialog: 'quick' }), indicators: () => s.set({ dialog: 'indicators' }), layouts: () => s.set({ dialog: 'layouts' }), save: () => s.set({ dialog: 'save' }),
    smc: () => s.set({ dialog: 'smc' }), settings: () => s.set({ dialog: 'settings' }), link: () => s.set({ dialog: 'link' }), shortcuts: () => s.set({ dialog: 'shortcuts' }), date: () => s.set({ dialog: 'date' }),
    undo: () => draw.undo(), redo: () => draw.redo(),
    left: () => engine.scroll(-1), right: () => engine.scroll(1), farLeft: () => engine.page(-0.5), farRight: () => engine.page(0.5), zoomIn: () => engine.zoom(0.8), zoomOut: () => engine.zoom(1.25),
    snapshot: () => snapshot(engine), reset: () => engine.resetView(),
    // An axis is either logarithmic or in percent.
    invert: () => c.set({ invert: !c.invert }), log: () => c.set({ log: !c.log, percent: false }), percent: () => c.set({ percent: !c.percent, log: false }),
    countdown: () => c.set({ countdown: !c.countdown }),
    maximise: () => s.set({ focus: !s.focus }),
    hideAll: () => { c.set({ hideAll: !c.hideAll }); s.set({ selected: [] }); }, lockAll: () => c.set({ lockAll: !c.lockAll }), magnet: () => c.set({ magnet: !c.magnet }), stay: () => c.set({ stay: !c.stay }),
    eraser: () => { const on = s.pointer === 'eraser'; armTool(engine, null); s.set({ pointer: on ? 'cross' : 'eraser' }); }, clear: () => draw.clear(),
    replay: () => (s.replay === 'off' ? engine.pickReplay() : engine.exitReplay()),
    play: () => { if (replay) engine.toggle(); }, forward: () => { if (replay) { engine.pause(); engine.step(1); } }, back: () => { if (replay) { engine.pause(); engine.step(-1); } },
    add: () => { const on = c.watchlist.includes(c.symbol); if (!on) c.set({ watchlist: [...c.watchlist, c.symbol] }); s.toast(c.symbol, on ? 'Already in your watchlist.' : 'Added to your watchlist.'); },
    next: () => walk(1), prev: () => walk(-1), panel: () => c.set({ watchOpen: !c.watchOpen }),
  };
  does[id]();
}
