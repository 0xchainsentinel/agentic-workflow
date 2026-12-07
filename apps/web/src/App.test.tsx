import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from './App';

describe('App shell', () => {
  it('redirects / to the projects page with the rail', async () => {
    render(<App initialPath="/" />);
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeInTheDocument();
    const rail = screen.getByRole('navigation', { name: 'App' });
    expect(within(rail).getByRole('link', { name: 'New project' })).toHaveAttribute('href', '/new');
    expect(within(rail).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
    expect(within(rail).getByRole('button', { name: /^Theme:/ })).toBeInTheDocument();
  });

  it('shows project tabs with the active one marked', async () => {
    render(<App initialPath="/projects/p1/tasks" />);
    const tabs = await screen.findByRole('navigation', { name: 'Views' });
    expect(tabs).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Canvas' })).toHaveAttribute('href', '/projects/p1/canvas');
  });
});
