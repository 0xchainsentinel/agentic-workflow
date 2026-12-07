import { describe, expect, it } from 'vitest';
import { duration, shortAge, startOfWeek } from './time';
import { agentName, taskTone } from './defaults';

describe('time helpers', () => {
  it('startOfWeek returns Monday 00:00 UTC', () => {
    expect(startOfWeek(new Date('2026-12-07T15:00:00Z')).toISOString()).toBe('2026-12-07T00:00:00.000Z'); // Monday
    expect(startOfWeek(new Date('2026-12-13T23:59:00Z')).toISOString()).toBe('2026-12-07T00:00:00.000Z'); // Sunday
  });
  it('formats ages and durations', () => {
    const now = new Date('2026-12-07T12:00:00Z');
    expect(shortAge('2026-12-07T11:56:00Z', now)).toBe('4 min');
    expect(shortAge('2026-12-07T10:00:00Z', now)).toBe('2 h');
    expect(shortAge('2026-12-04T12:00:00Z', now)).toBe('3 d');
    expect(duration('2026-12-07T10:00:00Z', '2026-12-07T11:10:00Z')).toBe('1 h 10 min');
  });
});

describe('defaults', () => {
  it('maps statuses to tones', () => {
    expect(taskTone('coding')).toBe('working');
    expect(taskTone('qa')).toBe('review');
    expect(taskTone('waiting')).toBe('attention');
    expect(taskTone('done')).toBe('done');
  });
  it('names agents and numbers repeats', () => {
    expect(agentName('developer', 0)).toBe('Nova');
    expect(agentName('developer', 8)).toBe('Nova 2');
  });
});
