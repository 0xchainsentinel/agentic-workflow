import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export class GitError extends Error {
  constructor(
    message: string,
    readonly stderr: string,
  ) {
    super(message);
  }
}

/** Runs git without prompts. Returns trimmed stdout. Secrets in URLs are masked in errors. */
export async function git(args: string[], cwd?: string, env: Record<string, string> = {}): Promise<string> {
  try {
    const { stdout } = await exec('git', args, {
      cwd,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME ?? 'Control Room',
        GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL ?? 'control-room@localhost',
        GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME ?? 'Control Room',
        GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL ?? 'control-room@localhost',
        ...env,
      },
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout.trim();
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    const mask = (s: string) => s.replace(/\/\/[^@/\s]+@/g, '//***@');
    throw new GitError(
      mask(`git ${args.join(' ')} failed: ${err.stderr || err.message}`),
      mask(err.stderr ?? ''),
    );
  }
}

export const slugify = (s: string, max = 40) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '') || 'task';
