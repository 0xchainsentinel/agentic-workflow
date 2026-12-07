import { describe, expect, it } from 'vitest';
import { DEFAULT_MERGE_RULES } from '@control-room/shared';
import {
  addedDependencies,
  buildConfigFiles,
  evaluateMerge,
  globToRegExp,
  type MergeInput,
} from '../src/workflow/merge-rules';
import type { PrFile } from '../src/github';

const file = (filename: string, patch = '', status = 'modified'): PrFile => ({
  filename,
  status,
  additions: 1,
  deletions: 0,
  patch,
});
const base: MergeInput = {
  files: [file('src/a.ts')],
  verdict: 'approve',
  interfaceChange: false,
  risk: 'low',
  reviewRounds: 0,
  checks: 'success',
};

describe('globToRegExp', () => {
  it('matches ** and *', () => {
    expect(globToRegExp('.github/**').test('.github/workflows/ci.yml')).toBe(true);
    expect(globToRegExp('**/vite.config.*').test('apps/web/vite.config.ts')).toBe(true);
    expect(globToRegExp('**/vite.config.*').test('vite.config.ts')).toBe(true);
    expect(globToRegExp('**/Makefile').test('src/Makefile.txt')).toBe(false);
  });
});

describe('dependency detection', () => {
  it('finds added package.json dependencies, not version bumps or scripts', () => {
    const patch = [
      '@@ -1,8 +1,9 @@',
      ' {',
      '-  "version": "1.0.0",',
      '+  "version": "1.1.0",',
      '   "scripts": {',
      '+    "dev": "vite"',
      '   },',
      '   "dependencies": {',
      '-    "react": "^18.0.0",',
      '+    "react": "^19.0.0",',
      '+    "lodash": "^4.17.21"',
      '   }',
    ].join('\n');
    expect(addedDependencies([file('package.json', patch)])).toEqual(['lodash']);
  });
  it('treats manifests and new lockfiles as dependency changes', () => {
    expect(addedDependencies([file('requirements.txt'), file('src/x.py')])).toEqual(['requirements.txt']);
    expect(addedDependencies([file('yarn.lock', '', 'added')])).toEqual(['yarn.lock']);
  });
});

describe('evaluateMerge', () => {
  const rules = DEFAULT_MERGE_RULES;
  it('auto-merges low-risk approved work', () => {
    expect(evaluateMerge(rules, base)).toEqual({ action: 'merge' });
  });
  it('holds build config, new dependencies, interface changes and high risk', () => {
    const r = evaluateMerge(rules, {
      ...base,
      files: [
        file('.github/workflows/ci.yml'),
        file('package.json', '   "dependencies": {\n+    "zod": "^4"\n   }'),
      ],
      interfaceChange: true,
      risk: 'high',
    });
    expect(r.action).toBe('hold');
    expect(r.action === 'hold' && r.reasons).toEqual([
      'it changes build/CI config (.github/workflows/ci.yml)',
      'it adds dependencies (zod)',
      'it changes a module interface',
      'the reviewer rated it high risk',
    ]);
  });
  it('holds everything when you merge yourself, and when review rounds run out', () => {
    expect(evaluateMerge({ ...rules, askBeforeEveryMerge: true }, base).action).toBe('hold');
    expect(evaluateMerge({ ...rules, autoMerge: false }, base).action).toBe('hold');
    expect(evaluateMerge(rules, { ...base, verdict: 'request_changes', reviewRounds: 2 }).action).toBe(
      'hold',
    );
  });
  it('respects disabled holds', () => {
    const off = { ...rules, holdOnBuildConfig: false };
    expect(evaluateMerge(off, { ...base, files: [file('Dockerfile')] })).toEqual({ action: 'merge' });
    expect(buildConfigFiles([file('Dockerfile')], rules.buildConfigPatterns)).toEqual(['Dockerfile']);
  });
  it('waits for running CI and sends failing CI back', () => {
    expect(evaluateMerge(rules, { ...base, checks: 'pending' }).action).toBe('wait');
    expect(evaluateMerge(rules, { ...base, checks: 'failure' }).action).toBe('rework');
  });
});
