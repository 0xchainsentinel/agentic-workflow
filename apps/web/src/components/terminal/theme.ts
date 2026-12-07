import type { ITheme } from '@xterm/xterm';

/**
 * xterm colours from the app's CSS variables (styles.css), so the terminal follows the active
 * theme, including `[data-theme="light"]` on <html>.
 */
export function readTerminalTheme(root: HTMLElement = document.documentElement): ITheme {
  const styles = getComputedStyle(root);
  const v = (name: string, fallback: string) => styles.getPropertyValue(name).trim() || fallback;
  const light = root.dataset.theme === 'light';
  const bg = v('--bg', light ? '#ffffff' : '#1f1f1f');
  const text = v('--text', light ? '#1f1f1f' : '#ededed');
  const muted = v('--text-muted', '#a6a6a6');
  return {
    background: bg,
    foreground: text,
    cursor: v('--accent', '#8b7cff'),
    cursorAccent: bg,
    selectionBackground: v('--accent-bg', '#2e2b45'),
    selectionForeground: text,
    // ANSI "black" and "white" swap with the theme so neither disappears into the background.
    black: light ? text : v('--border-strong', '#3a3a3a'),
    white: light ? muted : v('--text-2', '#c8c8c8'),
    brightBlack: v('--text-faint', '#8f8f8f'),
    brightWhite: light ? text : '#ffffff',
    red: v('--attention', '#ff6f4e'),
    brightRed: v('--attention-fg', '#ff9a80'),
    green: v('--done', '#3cc47c'),
    brightGreen: v('--done-fg', '#5fd69a'),
    yellow: v('--review', '#e8a33d'),
    brightYellow: v('--review-fg', '#e8a33d'),
    blue: v('--working', '#4c9aff'),
    brightBlue: v('--working-fg', '#8dbbff'),
    magenta: v('--accent', '#8b7cff'),
    brightMagenta: v('--accent-soft', '#b7aeff'),
  };
}

/** Calls `onChange` whenever <html>'s theme attributes change. Returns a disposer. */
export function observeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'class', 'style'],
  });
  return () => observer.disconnect();
}
