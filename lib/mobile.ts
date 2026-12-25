import { useSyncExternalStore } from 'react';

/** Phones either way up, and narrow tablets. A phone on its side is wide but short. */
const QUERY = '(max-width: 820px), (max-height: 500px) and (pointer: coarse)';
const query = () => (typeof window === 'undefined' ? null : window.matchMedia(QUERY));

export const isMobile = () => !!query()?.matches;
export const isTouch = () => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
export const useMobile = () => useSyncExternalStore((f) => { const q = query(); q?.addEventListener('change', f); return () => q?.removeEventListener('change', f); }, isMobile, () => false);
