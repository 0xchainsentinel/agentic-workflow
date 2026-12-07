import type { MergeRules } from '@control-room/shared';
import type { PrFile } from '../github';

export interface MergeInput {
  files: PrFile[];
  verdict: 'approve' | 'request_changes';
  interfaceChange: boolean;
  risk: 'low' | 'medium' | 'high';
  reviewRounds: number;
  checks: 'success' | 'failure' | 'pending' | 'none';
}

export type MergeDecision =
  | { action: 'merge' }
  | { action: 'hold'; reasons: string[] }
  | { action: 'wait'; reason: string }
  | { action: 'rework'; reason: string };

const LOCKFILES =
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|go\.sum|poetry\.lock|uv\.lock|Pipfile\.lock|Gemfile\.lock|composer\.lock)$/;
const MANIFESTS =
  /(^|\/)(requirements[^/]*\.txt|Cargo\.toml|go\.mod|pyproject\.toml|Pipfile|Gemfile|composer\.json|vcpkg\.json|conanfile\.(txt|py))$/;

/** Minimal glob: `**` any path, `*` any chars except `/`, `?` one char. */
export function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === '*' && glob[i + 1] === '*') {
      i++;
      if (glob[i + 1] === '/') {
        i++;
        re += '(?:.*/)?';
      } else re += '.*';
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export function buildConfigFiles(files: PrFile[], patterns: string[]): string[] {
  const res = patterns.map(globToRegExp);
  return files.map((f) => f.filename).filter((name) => res.some((r) => r.test(name)));
}

/** Dependencies added in package.json files (names), plus lockfile/manifest changes. */
export function addedDependencies(files: PrFile[]): string[] {
  const found = new Set<string>();
  for (const f of files) {
    if (/(^|\/)package\.json$/.test(f.filename)) {
      if (!f.patch) {
        if (f.status === 'added') found.add(`${f.filename} (new)`);
        continue;
      }
      // Track which block each line is in by scanning the patch with context lines.
      let block = '';
      const added = new Set<string>();
      const removed = new Set<string>();
      for (const line of f.patch.split('\n')) {
        if (line.startsWith('@@')) continue;
        const body = line.slice(1);
        const open = /^\s*"(\w*[dD]ependencies)"\s*:\s*\{/.exec(body);
        if (open) {
          block = open[1]!;
          continue;
        }
        if (/^\s*}/.test(body)) {
          block = '';
          continue;
        }
        const dep = /^\s*"([^"]+)"\s*:/.exec(body);
        if (!block || !dep) continue;
        if (line.startsWith('+')) added.add(dep[1]!);
        else if (line.startsWith('-')) removed.add(dep[1]!);
      }
      for (const d of added) if (!removed.has(d)) found.add(d);
    } else if (MANIFESTS.test(f.filename) && f.additions > 0) {
      found.add(f.filename);
    } else if (LOCKFILES.test(f.filename) && f.status === 'added') {
      found.add(f.filename);
    }
  }
  return [...found];
}

/** The merge gate: pure, so it is easy to test and explain. */
export function evaluateMerge(rules: MergeRules, input: MergeInput): MergeDecision {
  if (input.checks === 'failure') return { action: 'rework', reason: 'CI checks failed' };
  if (input.checks === 'pending') return { action: 'wait', reason: 'CI checks are still running' };

  const reasons: string[] = [];
  if (input.verdict === 'request_changes') {
    reasons.push(`the reviewer still requests changes after ${input.reviewRounds} rounds`);
  }
  if (rules.askBeforeEveryMerge || !rules.autoMerge) reasons.push('your rules hold every PR for you');
  if (rules.holdOnBuildConfig) {
    const cfg = buildConfigFiles(input.files, rules.buildConfigPatterns);
    if (cfg.length)
      reasons.push(
        `it changes build/CI config (${cfg.slice(0, 3).join(', ')}${cfg.length > 3 ? ', …' : ''})`,
      );
  }
  if (rules.holdOnNewDependency) {
    const deps = addedDependencies(input.files);
    if (deps.length)
      reasons.push(`it adds dependencies (${deps.slice(0, 3).join(', ')}${deps.length > 3 ? ', …' : ''})`);
  }
  if (rules.holdOnInterfaceChange && input.interfaceChange) reasons.push('it changes a module interface');
  if (input.risk === 'high') reasons.push('the reviewer rated it high risk');

  return reasons.length ? { action: 'hold', reasons } : { action: 'merge' };
}
