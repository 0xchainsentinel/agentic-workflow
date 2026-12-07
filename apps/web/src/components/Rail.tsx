import { NavLink } from 'react-router';
import { BellIcon, FolderIcon, GearIcon, Logo, PlusIcon } from './icons';

export function Rail({ decisionsWaiting }: { decisionsWaiting: number }) {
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
      <span className="spacer" />
      <NavLink to="/settings" className={cls} aria-label="Settings">
        <GearIcon />
      </NavLink>
    </nav>
  );
}
