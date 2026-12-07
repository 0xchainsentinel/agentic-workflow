import { useEffect, useState } from 'react';
import { MonitorIcon, MoonIcon, SunIcon } from './icons';

/**
 * Display mode. The preference is stored in localStorage under THEME_KEY; the resolved theme is
 * written to <html data-theme="dark|light">. index.html runs the same logic inline before the first
 * paint, so keep the two in step.
 */
export type ThemePref = 'system' | 'dark' | 'light';

export const THEME_KEY = 'cr-theme';
const ORDER: ThemePref[] = ['system', 'dark', 'light'];
const LABEL: Record<ThemePref, string> = { system: 'System', dark: 'Dark', light: 'Light' };

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'dark' || v === 'light' ? v : 'system';
  } catch {
    return 'system';
  }
}

function systemTheme(): 'dark' | 'light' {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: light)').matches
    ? 'light'
    : 'dark';
}

export function applyTheme(pref: ThemePref) {
  document.documentElement.dataset.theme = pref === 'system' ? systemTheme() : pref;
}

export function ThemeToggle() {
  const [pref, setPref] = useState<ThemePref>(readThemePref);

  useEffect(() => {
    applyTheme(pref);
    try {
      if (pref === 'system') localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, pref);
    } catch {
      /* storage blocked: the choice lasts for this page only */
    }
    if (pref !== 'system' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [pref]);

  const next = ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]!;
  const Icon = pref === 'system' ? MonitorIcon : pref === 'dark' ? MoonIcon : SunIcon;

  return (
    <button
      type="button"
      className="rail-item"
      aria-label={`Theme: ${LABEL[pref]}. Switch to ${LABEL[next]}`}
      onClick={() => setPref(next)}
    >
      <Icon />
      <span className="rail-tip" aria-hidden="true">
        Theme: {LABEL[pref]}
      </span>
    </button>
  );
}
