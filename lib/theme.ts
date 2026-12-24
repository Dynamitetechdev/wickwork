export type ThemeName = 'light' | 'dark';
type Palette = Record<'ground' | 'panel' | 'line' | 'text' | 'muted' | 'accent' | 'up' | 'down' | 'sky', string>;

export const THEMES: Record<ThemeName, Palette> = {
  light: { ground: '#FFFFFF', panel: '#F6F8F8', line: '#DAE2E4', text: '#1B2A30', muted: '#5B707A', accent: '#0B6470', up: '#15914A', down: '#D4342F', sky: '#1F7FC2' },
  dark: { ground: '#0F191D', panel: '#15242A', line: '#223740', text: '#DDE7E5', muted: '#86A0A8', accent: '#F0B429', up: '#35B56A', down: '#E5534B', sky: '#6FB7E9' },
};
/** The active palette. Canvas code reads it at draw time, so changing it and repainting is enough. */
export const C: Palette = { ...THEMES.light };
let current: ThemeName = 'light';

/** Drawing and indicator colours are stored in their dark-theme form and deepened on white. */
export const DRAW_COLORS = ['#DDE7E5', '#F0B429', '#6FB7E9', '#A3CF62', '#F07A5A', '#D58BE0'];
const ON_WHITE: Record<string, string> = {
  '#DDE7E5': '#1B2A30', '#F0B429': '#B97A00', '#6FB7E9': '#1F7FC2', '#A3CF62': '#4E8F1E', '#F07A5A': '#D2492A', '#D58BE0': '#9C45AE', '#8FA8B0': '#5B747D',
};
export const ink = (hex: string) => (current === 'light' ? ON_WHITE[hex] ?? hex : hex);

/** Empty `up` or `down` means the theme's own green or red. */
export function applyTheme(theme: ThemeName, up: string, down: string) {
  current = theme;
  Object.assign(C, THEMES[theme], up && { up }, down && { down });
  const root = document.documentElement;
  root.dataset.theme = theme;
  for (const k of Object.keys(C) as (keyof Palette)[]) root.style.setProperty(`--${k}`, C[k]);
}

export const FONT = "'Archivo Variable', system-ui, sans-serif";
export const alpha = (hex: string, a: number) => hex + Math.round(a * 255).toString(16).padStart(2, '0');
