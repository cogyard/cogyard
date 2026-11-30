import { PlanChat } from '../services/models';
import { shownChats } from './chats';
import { thisWeekOrLast } from './recently-done/when';

// Which chats with no task the Plan and All tabs show (task 279). "Now" is
// Friday 9 October 2026, local time — the same as when.spec.ts.
const NOW = new Date(2026, 9, 9, 15, 0);
const chat = (sessionId: string, day: string, state: string | null): PlanChat => ({
  sessionId, title: sessionId, lastActivityAt: new Date(`${day}T12:00:00`).toISOString(),
  agent: state ? { driver: 'claude', state: state as any, since: null, at: null, autopilot: false, session: sessionId, canOpen: true } : null,
});

describe('thisWeekOrLast', () => {
  it('is this week or last week by the Settings week start', () => {
    expect(thisWeekOrLast(new Date(2026, 9, 5), NOW, 'monday')).toBe(true);   // this week
    expect(thisWeekOrLast(new Date(2026, 9, 1), NOW, 'monday')).toBe(true);   // last week
    expect(thisWeekOrLast(new Date(2026, 8, 27), NOW, 'monday')).toBe(false); // 2 weeks ago from Monday
    expect(thisWeekOrLast(new Date(2026, 8, 27), NOW, 'sunday')).toBe(true);  // last week from Sunday
  });
});

describe('shownChats', () => {
  it('shows an idle chat or one with no live signal only when last active this week or last', () => {
    const shown = shownChats([
      chat('idle-recent', '2026-10-06', 'stopped'), chat('idle-old', '2026-09-20', 'stopped'),
      chat('quiet-recent', '2026-10-02', null), chat('quiet-old', '2026-09-20', 'unknown'),
    ], NOW, 'monday');
    expect(shown.map((c) => c.sessionId)).toEqual(['idle-recent', 'quiet-recent']);
  });

  it('always shows a chat that is running, waiting on you, idle with a background job, or stopped on an error', () => {
    const old = ['working', 'needs', 'background', 'error'].map((s) => chat(s, '2026-09-01', s));
    expect(shownChats(old, NOW, 'monday').map((c) => c.sessionId)).toEqual(['working', 'needs', 'background', 'error']);
  });

  it('keeps the server\'s order and copes with no list', () => {
    expect(shownChats(undefined, NOW, 'monday')).toEqual([]);
    expect(shownChats([chat('b', '2026-10-08', 'stopped'), chat('a', '2026-10-07', 'stopped')], NOW, 'monday').map((c) => c.sessionId)).toEqual(['b', 'a']);
  });

  it('keeps a started chat under its starter, and moves it up when the window leaves the starter out', () => {
    const started = (id: string, day: string, parent: string, depth: number) => ({ ...chat(id, day, 'stopped'), parentSessionId: parent, depth });
    const both = shownChats([chat('top', '2026-10-06', 'stopped'), started('kid', '2026-10-07', 'top', 1)], NOW, 'monday');
    expect(both.map((c) => [c.sessionId, c.depth])).toEqual([['top', 0], ['kid', 1]]);
    const oldTop = shownChats([chat('top', '2026-09-01', 'stopped'), started('kid', '2026-10-07', 'top', 1), started('grandkid', '2026-10-08', 'kid', 2)], NOW, 'monday');
    expect(oldTop.map((c) => [c.sessionId, c.depth])).toEqual([['kid', 0], ['grandkid', 1]]);
  });

  it('puts a grandchild under the nearest starter still shown when its own starter is left out (audit case)', () => {
    // The audit's case (shown-chats-case.mjs): G active yesterday, its child P
    // idle three weeks, P's child C active today, then another top chat X.
    const started = (id: string, day: string, parent: string, depth: number) => ({ ...chat(id, day, 'stopped'), parentSessionId: parent, depth });
    const shown = shownChats([chat('G', '2026-10-08', 'stopped'), started('P', '2026-09-18', 'G', 1),
      started('C', '2026-10-09', 'P', 2), chat('X', '2026-10-05', 'stopped')], NOW, 'monday');
    expect(shown.map((c) => [c.sessionId, c.depth])).toEqual([['G', 0], ['C', 1], ['X', 0]]);
  });

  it('copes with a loop in the starter links', () => {
    const looped = shownChats([{ ...chat('a', '2026-09-01', 'stopped'), parentSessionId: 'b' }, { ...chat('b', '2026-09-01', 'stopped'), parentSessionId: 'a' },
      { ...chat('c', '2026-10-08', 'stopped'), parentSessionId: 'a' }], NOW, 'monday');
    expect(looped.map((c) => [c.sessionId, c.depth])).toEqual([['c', 0]]);
  });
});
