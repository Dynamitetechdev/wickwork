import { TOOLS, TOOL_IDS } from './tools.ts';

export const MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform);
type Keys = { key: string; code: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

/** A key press as text, such as `Mod+Alt+H`. `Mod` is Command on a Mac and Control elsewhere. */
export function combo(e: Keys, mac = MAC): string {
  // Option turns letters into symbols on a Mac (Option+T is †), so the physical key says which one it was.
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toUpperCase() : e.altKey ? /^Key([A-Z])$/.exec(e.code)?.[1] : undefined;
  const key = letter ?? (e.key === ' ' ? 'Space' : e.key.replace('Arrow', ''));
  // Symbols such as ? already include their Shift.
  const shift = e.shiftKey && (!!letter || key.length > 1);
  return [(mac ? e.metaKey : e.ctrlKey) && 'Mod', (mac ? e.ctrlKey : e.metaKey) && 'Other', e.altKey && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}
/** The multi-select, clone and magnet key. */
export const modKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);

const SIGNS: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧', Left: '←', Right: '→', Up: '↑', Down: '↓', Enter: '↩' };
const WORDS: Record<string, string> = { ...SIGNS, Mod: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Enter: 'Enter' };
/** How a combination is written on this computer. */
export const show = (c: string, mac = MAC) => c.split('+').map((k) => (mac ? SIGNS : WORDS)[k] ?? k).join(mac ? ' ' : '+');

export type CommandId =
  | 'quick' | 'indicators' | 'layouts' | 'save' | 'undo' | 'redo' | 'left' | 'right' | 'farLeft' | 'farRight' | 'zoomIn' | 'zoomOut'
  | 'countdown' | 'date' | 'snapshot' | 'reset' | 'invert' | 'log' | 'percent' | 'maximise' | 'smc' | 'settings' | 'link' | 'shortcuts'
  | 'hideAll' | 'lockAll' | 'magnet' | 'stay' | 'eraser' | 'clear'
  | 'replay' | 'play' | 'forward' | 'back' | 'add' | 'next' | 'prev' | 'panel';
type Command = { id: CommandId; name: string; section: string; keys: string[]; /** Keeps going while the key is held. */ hold?: boolean; /** Not worth finding by name. */ quiet?: boolean };
const c = (section: string, id: CommandId, name: string, keys: string[] = [], more: Partial<Command> = {}): Command => ({ id, name, section, keys, ...more });

export const COMMANDS: Command[] = [
  c('Chart', 'quick', 'Quick search', ['Mod+K'], { quiet: true }), c('Chart', 'indicators', 'Indicators', ['/']),
  c('Chart', 'layouts', 'Load chart layout', ['.']), c('Chart', 'save', 'Save chart layout', ['Mod+S']),
  c('Chart', 'undo', 'Undo', ['Mod+Z'], { hold: true }), c('Chart', 'redo', 'Redo', ['Mod+Y', 'Mod+Shift+Z'], { hold: true }),
  c('Chart', 'left', 'Move one candle left', ['Left'], { hold: true, quiet: true }), c('Chart', 'right', 'Move one candle right', ['Right'], { hold: true, quiet: true }),
  c('Chart', 'farLeft', 'Move further left', ['Mod+Left'], { hold: true, quiet: true }), c('Chart', 'farRight', 'Move further right', ['Mod+Right'], { hold: true, quiet: true }),
  c('Chart', 'zoomIn', 'Zoom in', ['Mod+Up'], { hold: true }), c('Chart', 'zoomOut', 'Zoom out', ['Mod+Down'], { hold: true }),
  c('Chart', 'date', 'Go to date', ['Alt+G']), c('Chart', 'snapshot', 'Take chart snapshot', ['Alt+S']), c('Chart', 'reset', 'Reset chart', ['Alt+R']),
  c('Chart', 'invert', 'Invert price scale', ['Alt+I']), c('Chart', 'log', 'Logarithmic scale', ['Alt+L']), c('Chart', 'percent', 'Percentage scale', ['Alt+P']), c('Chart', 'countdown', 'Countdown to candle close'),
  c('Chart', 'maximise', 'Maximise chart', ['Alt+Enter']), c('Chart', 'smc', 'Smart money settings'), c('Chart', 'settings', 'Chart settings'), c('Chart', 'link', 'Sync my devices'), c('Chart', 'shortcuts', 'Keyboard shortcuts', ['?']),
  c('Drawings', 'hideAll', 'Hide all drawings', ['Mod+Alt+H']), c('Drawings', 'lockAll', 'Lock all drawings'), c('Drawings', 'magnet', 'Magnet'),
  c('Drawings', 'stay', 'Stay in drawing mode'), c('Drawings', 'eraser', 'Eraser', ['E']), c('Drawings', 'clear', 'Remove all drawings'),
  c('Replay', 'replay', 'Start or exit bar replay'), c('Replay', 'play', 'Play or pause replay', ['Shift+Down'], { quiet: true }),
  c('Replay', 'forward', 'Replay forward one candle', ['Shift+Right'], { hold: true, quiet: true }), c('Replay', 'back', 'Replay back one candle', ['Shift+Left'], { hold: true, quiet: true }),
  c('Watchlist', 'add', 'Add symbol to watchlist', ['Alt+W']), c('Watchlist', 'next', 'Next watchlist symbol', ['Down', 'Space'], { quiet: true }),
  c('Watchlist', 'prev', 'Previous watchlist symbol', ['Up', 'Shift+Space'], { quiet: true }), c('Watchlist', 'panel', 'Show or hide the watchlist', ['W']),
];
export const commandFor = (k: string) => COMMANDS.find((x) => x.keys.includes(k));
export const toolFor = (k: string) => TOOL_IDS.find((t) => TOOLS[t].combo === k || TOOLS[t].key?.toUpperCase() === k);
/** The shortcut to show beside a tool. */
export const toolKeys = (t: keyof typeof TOOLS) => { const k = TOOLS[t].combo ?? TOOLS[t].key?.toUpperCase(); return k && show(k); };

/** Things done with the mouse and a held key, for the shortcuts list. */
export const HELD: [action: string, how: string][] = [
  ['Measure price and time', 'Shift + click'], ['Straight or 45° line, perfect square or circle', 'Shift while drawing'], ['Move a drawing straight across or up', 'Shift + drag'],
  ['Clone a drawing', 'Mod + drag'], ['Select several drawings', 'Mod + click'], ['Select with a box', 'Mod + drag on empty chart'], ['Turn the magnet on or off for one point', 'Mod while moving a point'],
  ['Erase part of a brush stroke or path', 'Eraser + Mod'], ['Scroll the chart sideways', 'Shift + wheel'], ['Zoom at the pointer', 'Mod + wheel'],
  ['Maximise a pane, when an indicator has its own', 'Double-click it'], ['Collapse a pane', 'Mod + double-click it'],
];

/** Orders names by how well they match: from the start, then from the start of a word, then anywhere. Every typed word must be there. */
export function rank<T>(list: T[], name: (x: T) => string, q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list;
  const score = (n: string) => (words.every((w) => n.includes(w)) ? (n.startsWith(words[0]) ? 0 : ` ${n}`.includes(` ${words[0]}`) ? 1 : 2) : 9);
  return list.map((x) => ({ x, s: score(name(x).toLowerCase()) })).filter((r) => r.s < 9).sort((a, b) => a.s - b.s).map((r) => r.x);
}
