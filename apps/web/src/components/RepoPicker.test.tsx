import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalDirListing, LocalRepoCheck } from '@control-room/shared';
import { emptyRepoChoice, RepoPicker, repoChoiceError, type RepoChoice } from './RepoPicker';

const listings: Record<string, LocalDirListing> = {
  '/home/me': {
    path: '/home/me',
    parent: '/home',
    home: '/home/me',
    isGitRepo: false,
    entries: [
      { name: 'code', path: '/home/me/code', isGitRepo: false },
      { name: 'skyrunner', path: '/home/me/skyrunner', isGitRepo: true },
    ],
  },
  '/home/me/skyrunner': {
    path: '/home/me/skyrunner',
    parent: '/home/me',
    home: '/home/me',
    isGitRepo: true,
    entries: [{ name: 'src', path: '/home/me/skyrunner/src', isGitRepo: false }],
  },
};

function mockApi(checks: Record<string, LocalRepoCheck> = {}) {
  const urls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      urls.push(url);
      const u = new URL(url, 'http://x');
      const p = u.searchParams.get('path') ?? '/home/me';
      if (u.pathname === '/api/local/dirs') {
        const l = listings[p];
        return l
          ? new Response(JSON.stringify(l))
          : new Response(JSON.stringify({ error: `${p} does not exist` }), { status: 404 });
      }
      if (u.pathname === '/api/local/check') {
        return new Response(
          JSON.stringify(checks[p] ?? ({ ok: true, repo: p, baseBranch: 'main' } satisfies LocalRepoCheck)),
        );
      }
      return new Response('{}');
    }),
  );
  return urls;
}

function Harness({ onValue }: { onValue?: (v: RepoChoice) => void }) {
  const [value, setValue] = useState<RepoChoice>(emptyRepoChoice);
  return (
    <RepoPicker
      value={value}
      onChange={(v) => {
        setValue(v);
        onValue?.(v);
      }}
    />
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('RepoPicker', () => {
  it('starts on GitHub and switches to a local folder with a Browse button', () => {
    mockApi();
    let last = emptyRepoChoice;
    render(<Harness onValue={(v) => (last = v)} />);
    const source = screen.getByLabelText('Repository source');
    expect(source).toHaveValue('github');
    expect(screen.queryByRole('button', { name: 'Browse…' })).toBeNull();

    fireEvent.change(screen.getByLabelText('GitHub repository'), { target: { value: 'me/app' } });
    expect(last).toEqual({ source: 'github', repo: 'me/app', initGit: false });

    fireEvent.change(source, { target: { value: 'local' } });
    expect(last).toEqual({ source: 'local', repo: '', initGit: false });
    expect(screen.getByLabelText('Local folder path')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Browse…' })).toBeInTheDocument();

    // Each mode keeps what you typed.
    fireEvent.change(source, { target: { value: 'github' } });
    expect(screen.getByLabelText('GitHub repository')).toHaveValue('me/app');
  });

  it('browses folders, marks git repositories and uses the chosen folder', async () => {
    const urls = mockApi();
    let last = emptyRepoChoice;
    render(<Harness onValue={(v) => (last = v)} />);
    fireEvent.change(screen.getByLabelText('Repository source'), { target: { value: 'local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Browse…' }));

    const dialog = await screen.findByRole('dialog', { name: 'Choose a folder' });
    expect(await screen.findByText('/home/me')).toBeInTheDocument();
    const repoEntry = screen.getByRole('button', { name: /skyrunner/ });
    expect(repoEntry).toHaveTextContent('git');
    expect(screen.getByRole('button', { name: /^code$/ })).not.toHaveTextContent('git');
    await waitFor(() => expect(screen.getByRole('button', { name: /^code$/ })).toHaveFocus());

    fireEvent.keyDown(dialog, { key: 'ArrowDown' });
    expect(repoEntry).toHaveFocus();
    fireEvent.click(repoEntry);
    expect(await screen.findByText('This folder is a git repository')).toBeInTheDocument();
    expect(urls).toContain(`/api/local/dirs?path=${encodeURIComponent('/home/me/skyrunner')}`);

    fireEvent.click(screen.getByRole('button', { name: 'Use this folder' }));
    expect(last).toEqual({ source: 'local', repo: '/home/me/skyrunner', initGit: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Browse…' })).toHaveFocus();
    expect(await screen.findByText(/Git repository/)).toBeInTheDocument();
  });

  it('closes the folder browser with Escape', async () => {
    mockApi();
    render(<Harness />);
    fireEvent.change(screen.getByLabelText('Repository source'), { target: { value: 'local' } });
    const browse = screen.getByRole('button', { name: 'Browse…' });
    fireEvent.click(browse);
    expect(browse).toHaveAttribute('aria-expanded', 'true');
    const dialog = await screen.findByRole('dialog');
    await screen.findByText('/home/me');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(browse).toHaveFocus();
  });

  it('offers to initialize git when the folder is not a repository', async () => {
    mockApi({
      '/home/me/notes': {
        ok: false,
        code: 'not_a_repo',
        error: '/home/me/notes is not a git repository.',
      },
    });
    let last = emptyRepoChoice;
    render(<Harness onValue={(v) => (last = v)} />);
    fireEvent.change(screen.getByLabelText('Repository source'), { target: { value: 'local' } });
    vi.useFakeTimers();
    try {
      fireEvent.change(screen.getByLabelText('Local folder path'), { target: { value: '/home/me/notes' } });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(await screen.findByText('/home/me/notes is not a git repository.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText(/Initialize git here/));
    expect(last).toEqual({ source: 'local', repo: '/home/me/notes', initGit: true });
  });

  it('validates each mode', () => {
    expect(repoChoiceError({ source: 'github', repo: 'me/app', initGit: false })).toBeNull();
    expect(repoChoiceError({ source: 'github', repo: '/home/me/app', initGit: false })).toMatch(
      /owner\/name/,
    );
    expect(repoChoiceError({ source: 'local', repo: '/home/me/app', initGit: false })).toBeNull();
    expect(repoChoiceError({ source: 'local', repo: 'me/app', initGit: false })).toMatch(/full path/);
  });
});
