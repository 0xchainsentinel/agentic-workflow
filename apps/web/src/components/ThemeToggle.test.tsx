import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { THEME_KEY, ThemeToggle } from './ThemeToggle';

describe('ThemeToggle', () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
  });

  it('cycles System, Dark, Light and remembers the choice', () => {
    render(<ThemeToggle />);
    const button = screen.getByRole('button', { name: /^Theme: System/ });
    expect(document.documentElement.dataset.theme).toBe('dark');

    fireEvent.click(button);
    expect(button).toHaveAccessibleName('Theme: Dark. Switch to Light');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');

    fireEvent.click(button);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem(THEME_KEY)).toBe('light');

    fireEvent.click(button);
    expect(button).toHaveAccessibleName('Theme: System. Switch to Dark');
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
  });

  it('starts from the saved choice', () => {
    localStorage.setItem(THEME_KEY, 'light');
    render(<ThemeToggle />);
    expect(screen.getByRole('button', { name: /^Theme: Light/ })).toBeInTheDocument();
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});
