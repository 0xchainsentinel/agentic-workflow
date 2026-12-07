import { NavLink } from 'react-router';
import { BellIcon, FolderIcon, GearIcon, Logo, PlusIcon } from './icons';
import { TerminalIcon } from './terminal/icons';
import { TERMINAL_DRAWER_ID } from './terminal/TerminalDrawer';

export function Rail({
  decisionsWaiting,
  terminalOpen = false,
  onToggleTerminal,
}: {
  decisionsWaiting: number;
  terminalOpen?: boolean;
  onToggleTerminal?: () => void;
}) {
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'active' : undefined);
  return (
    <nav className="rail" aria-label="App">
      <NavLink to="/projects" className="logo" aria-label="Control Room home">
        <Logo />
      </NavLink>
      <NavLink to="/projects" end className={cls} aria-label="All projects">
        <FolderIcon />
      </NavLink>
      <NavLink to="/new" className={cls} aria-label="New project">
        <PlusIcon />
      </NavLink>
      <NavLink
        to="/decisions"
        className={cls}
        aria-label={decisionsWaiting > 0 ? `Decisions, ${decisionsWaiting} waiting` : 'Decisions'}
      >
        <BellIcon />
        {decisionsWaiting > 0 && <span className="dot" />}
      </NavLink>
      {onToggleTerminal && (
        <button
          type="button"
          className={`rail-terminal${terminalOpen ? ' active' : ''}`}
          aria-label="Terminal"
          aria-expanded={terminalOpen}
          aria-controls={terminalOpen ? TERMINAL_DRAWER_ID : undefined}
          aria-keyshortcuts="Control+`"
          title="Terminal (Ctrl+`)"
          onClick={onToggleTerminal}
        >
          <TerminalIcon />
        </button>
      )}
      <span className="spacer" />
      <NavLink to="/settings" className={cls} aria-label="Settings">
        <GearIcon />
      </NavLink>
    </nav>
  );
}
