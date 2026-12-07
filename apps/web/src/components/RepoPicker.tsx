import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import {
  INIT_FIXES,
  isLocalRepo,
  type LocalDirListing,
  type LocalRepoCheck,
  type RepoSource,
} from '@control-room/shared';
import { api } from '../lib/api';
import { BranchIcon, CheckIcon, FolderIcon } from './icons';
import './RepoPicker.css';

/** Where a project's code lives: a GitHub owner/name, or a folder on the server machine. */
export interface RepoChoice {
  source: RepoSource;
  repo: string;
  /** Local folder only: let the server `git init` it / make the first commit. */
  initGit: boolean;
}

export const emptyRepoChoice: RepoChoice = { source: 'github', repo: '', initGit: false };

const GITHUB_REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const isPath = (v: string) => isLocalRepo(v) || v === '~' || v.startsWith('~/');

/** Why the choice can't be submitted, or null when it can. */
export function repoChoiceError(c: RepoChoice): string | null {
  const v = c.repo.trim();
  if (c.source === 'github') return GITHUB_REPO.test(v) ? null : 'Enter the GitHub repository as owner/name.';
  return isPath(v)
    ? null
    : 'Enter the full path of a local folder, e.g. /home/you/my-app, or pick one with Browse.';
}

const dirsUrl = (p?: string) => `/api/local/dirs${p ? `?path=${encodeURIComponent(p)}` : ''}`;

/**
 * Repository field for a new project: a compact source dropdown (GitHub repository or Local
 * folder), then owner/name, or a folder path with a "Browse…" folder picker.
 */
export function RepoPicker({ value, onChange }: { value: RepoChoice; onChange: (v: RepoChoice) => void }) {
  const id = useId();
  const [browsing, setBrowsing] = useState(false);
  const [check, setCheck] = useState<{ path: string; result: LocalRepoCheck }>();
  const drafts = useRef<Record<RepoSource, string>>({ github: '', local: '' });
  const browseButton = useRef<HTMLButtonElement>(null);
  const local = value.source === 'local';
  const text = value.repo.trim();
  const invalid = text !== '' && repoChoiceError(value) !== null;

  // Tell the user early whether the folder can be used (debounced; the server changes nothing).
  useEffect(() => {
    if (!local || !isPath(text)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      api
        .get<LocalRepoCheck>(`/api/local/check?path=${encodeURIComponent(text)}`)
        .then((result) => !cancelled && setCheck({ path: text, result }))
        .catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [local, text]);
  const status = local && check?.path === text ? check.result : null;

  const switchTo = (source: RepoSource) => {
    if (source === value.source) return;
    drafts.current[value.source] = value.repo;
    setBrowsing(false);
    onChange({ source, repo: drafts.current[source], initGit: false });
  };

  // Focus goes back to Browse after the popover is gone (unless you clicked somewhere else).
  const refocus = useRef(false);
  const closeBrowser = (focusBrowse = true) => {
    refocus.current = focusBrowse;
    setBrowsing(false);
  };
  useEffect(() => {
    if (browsing || !refocus.current) return;
    refocus.current = false;
    browseButton.current?.focus();
  }, [browsing]);

  return (
    <div className="repo-picker">
      <div className="repo-picker-field" data-invalid={invalid || undefined}>
        {local ? <FolderIcon size={16} /> : <BranchIcon size={16} />}
        <label htmlFor={`${id}-source`} className="sr-only">
          Repository source
        </label>
        <select
          id={`${id}-source`}
          className="repo-picker-source"
          value={value.source}
          onChange={(e) => switchTo(e.target.value as RepoSource)}
        >
          <option value="github">GitHub repository</option>
          <option value="local">Local folder</option>
        </select>
        <span className="repo-picker-divider" aria-hidden="true" />
        <label htmlFor={`${id}-repo`} className="sr-only">
          {local ? 'Local folder path' : 'GitHub repository'}
        </label>
        <input
          id={`${id}-repo`}
          className="repo-picker-input"
          value={value.repo}
          onChange={(e) => onChange({ ...value, repo: e.target.value, initGit: false })}
          placeholder={local ? '/path/to/your/project' : 'owner/repo'}
          title={local ? value.repo : undefined}
          aria-invalid={invalid}
          aria-describedby={status ? `${id}-status` : undefined}
          spellCheck={false}
          autoComplete="off"
        />
        {local && (
          <button
            ref={browseButton}
            type="button"
            className="repo-picker-browse"
            aria-haspopup="dialog"
            aria-expanded={browsing}
            onClick={() => setBrowsing((b) => !b)}
          >
            Browse…
          </button>
        )}
      </div>

      {status && (
        <div id={`${id}-status`} className="repo-picker-status" data-ok={status.ok || undefined}>
          {status.ok ? (
            <>
              <CheckIcon size={12} /> Git repository
            </>
          ) : (
            <span>{status.error}</span>
          )}
          {!status.ok && INIT_FIXES.includes(status.code) && (
            <label className="repo-picker-init">
              <input
                type="checkbox"
                checked={value.initGit}
                onChange={(e) => onChange({ ...value, initGit: e.target.checked })}
              />
              Initialize git here and commit the folder’s current files
            </label>
          )}
        </div>
      )}

      {local && browsing && (
        <FolderBrowser
          start={isPath(text) ? text : undefined}
          onClose={closeBrowser}
          onPick={(path) => {
            onChange({ ...value, repo: path, initGit: false });
            closeBrowser();
          }}
        />
      )}
    </div>
  );
}

function FolderBrowser({
  start,
  onPick,
  onClose,
}: {
  start?: string;
  onPick: (path: string) => void;
  /** `refocus`: return focus to the Browse button (not when you clicked elsewhere). */
  onClose: (refocus?: boolean) => void;
}) {
  const [listing, setListing] = useState<LocalDirListing>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);

  const open = async (path?: string, fallBackHome = false) => {
    setLoading(true);
    try {
      setListing(await api.get<LocalDirListing>(dirsUrl(path)));
      setError(undefined);
    } catch (e) {
      if (fallBackHome) return open(undefined);
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void open(start, true);
    // Only on mount: later navigation goes through open().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Move focus into the list whenever a folder loads, so arrow keys work right away.
  useEffect(() => {
    if (!listing) return;
    const first = list.current?.querySelector<HTMLButtonElement>('button');
    (first ?? root.current?.querySelector<HTMLButtonElement>('.repo-picker-use'))?.focus();
  }, [listing]);

  // Clicking outside the picker closes, like a menu (the Browse button toggles it itself).
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const picker = root.current?.closest('.repo-picker');
      if (picker && !picker.contains(e.target as Node)) onClose(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [onClose]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    const items = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    if (at === -1) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? Math.min(items.length - 1, at + 1) : Math.max(0, at - 1);
      items[next]?.focus();
    } else if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && listing?.parent) {
      e.preventDefault();
      void open(listing.parent);
    }
  };

  return (
    <div
      ref={root}
      className="repo-picker-popover"
      role="dialog"
      aria-label="Choose a folder"
      onKeyDown={onKeyDown}
    >
      <div className="repo-picker-head">
        <button
          type="button"
          className="repo-picker-nav"
          onClick={() => listing?.parent && open(listing.parent)}
          disabled={!listing?.parent}
          aria-label="Parent folder"
          title="Parent folder"
        >
          ↑
        </button>
        <button
          type="button"
          className="repo-picker-nav"
          onClick={() => open()}
          aria-label="Home folder"
          title="Home folder"
        >
          ~
        </button>
        <span className="repo-picker-path" title={listing?.path}>
          <bdi>{listing?.path ?? '…'}</bdi>
        </span>
      </div>

      {error && (
        <p className="repo-picker-message" role="alert">
          {error}
        </p>
      )}
      {listing && listing.entries.length === 0 && !loading && (
        <p className="repo-picker-message">No folders here.</p>
      )}
      <ul ref={list} className="repo-picker-list" aria-label="Folders" aria-busy={loading}>
        {listing?.entries.map((entry) => (
          <li key={entry.path}>
            <button
              type="button"
              onClick={() => open(entry.path)}
              title={entry.isGitRepo ? `${entry.name} (git repository)` : entry.name}
            >
              <FolderIcon size={14} />
              <span className="repo-picker-name">{entry.name}</span>
              {entry.isGitRepo && <span className="repo-picker-git">git</span>}
            </button>
          </li>
        ))}
      </ul>

      <div className="repo-picker-foot">
        <span className="repo-picker-hint">
          {listing?.isGitRepo ? 'This folder is a git repository' : 'Open a folder, then use it'}
        </span>
        <button type="button" className="btn ghost sm" onClick={() => onClose()}>
          Cancel
        </button>
        <button
          type="button"
          className="btn primary sm repo-picker-use"
          disabled={!listing}
          onClick={() => listing && onPick(listing.path)}
        >
          Use this folder
        </button>
      </div>
    </div>
  );
}
