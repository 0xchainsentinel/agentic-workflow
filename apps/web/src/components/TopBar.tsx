import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router';

export interface Crumb {
  label: string;
  to?: string;
}

export interface Tab {
  label: string;
  to: string;
  count?: number;
}

export function TopBar({ crumbs, tabs, actions }: { crumbs: Crumb[]; tabs?: Tab[]; actions?: ReactNode }) {
  return (
    <header className="topbar">
      <div className="side">
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i} style={{ display: 'contents' }}>
              {i > 0 && (
                <span className="sep" aria-hidden="true">
                  /
                </span>
              )}
              {c.to ? (
                <Link to={c.to}>{c.label}</Link>
              ) : (
                <span className="current" aria-current="page">
                  {c.label}
                </span>
              )}
            </span>
          ))}
        </nav>
      </div>
      {tabs && (
        <nav className="tabs" aria-label="Views">
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} className={({ isActive }) => (isActive ? 'active' : undefined)}>
              {t.label}
              {t.count ? <span className="count">{t.count}</span> : null}
            </NavLink>
          ))}
        </nav>
      )}
      <div className="side end">{actions}</div>
    </header>
  );
}
