/** Ctrl+` toggles the terminal drawer (as in VS Code). */
export function isTerminalShortcut(e: KeyboardEvent): boolean {
  return e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Backquote' || e.key === '`');
}
