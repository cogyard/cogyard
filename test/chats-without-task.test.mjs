// test/chats-without-task.test.mjs — which open chats count as holding no task
// (task 279), one case per rule in core/chats-without-task.mjs's header.
//
// $COGYARD_HOME is a throwaway folder, set before core is imported; the rules
// are tested on rows shaped as core/cleanup.mjs openChats() returns them, so no
// agent app or transcript is needed.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cogyard-chats-')));
process.env.COGYARD_HOME = join(ROOT, 'home');
after(() => rmSync(ROOT, { recursive: true, force: true }));

const { selectChats, withLive } = await import('../core/chats-without-task.mjs');
const { claimingSessions, CLAIMS_PATH } = await import('../core/claims.mjs');
const { mkdirSync, writeFileSync } = await import('node:fs');
const { dirname } = await import('node:path');

test('the chats holding a claim are the sessions still on a claim record; a released one is not', () => {
  mkdirSync(dirname(CLAIMS_PATH), { recursive: true });
  writeFileSync(CLAIMS_PATH, JSON.stringify({
    '/store#1': { worktree: 'task-1-a', session: 'holding', at: '2026-11-25T00:00:00Z' },
    '/store#2': { worktree: 'task-2-b', session: null },          // released
    '/store#3': { reservedBy: 'reserved-only', reservedAt: 'x' }, // an id reservation is not a claim
  }));
  assert.deepEqual([...claimingSessions()], ['holding']);
});

// An openChats() row: nothing worked on unless a test says so.
const chat = (sessionId, extra = {}) => ({
  sessionId, title: `chat ${sessionId}`, lastActivityAt: '2026-11-25T10:00:00.000Z', project: 'proj',
  parentSessionId: null, taskIds: [], commitTasks: {}, claims: [], ranIn: {}, filesWritten: [], worktrees: {}, ...extra,
});
// This project's tasks: 277 closed, 279 open.
const statuses = new Map([
  ['277', { status: 'DONE', done: true, createdBy: null }],
  ['279', { status: 'OPEN', done: false, createdBy: 'filed-it' }],
]);
const ids = (rows) => rows.map((r) => r.sessionId);
const pick = (chats) => ids(selectChats({ chats, slug: 'proj', statuses }));

test('a chat that worked on nothing is listed, with its title and last activity', () => {
  const rows = selectChats({ chats: [chat('a')], slug: 'proj', statuses });
  assert.deepEqual(rows, [{ sessionId: 'a', title: 'chat a', lastActivityAt: '2026-11-25T10:00:00.000Z', parentSessionId: null }]);
});

test('only this project\'s chats', () => {
  assert.deepEqual(pick([chat('a'), chat('b', { project: 'other' })]), ['a']);
});

test('a chat that worked on a task here is not listed — even once that task closed and its claim was released', () => {
  // "Pick up 277": committed under [#277] and ran in its worktree; 277 is DONE now.
  assert.deepEqual(pick([chat('pick-up-277', { commitTasks: { 277: 3 }, ranIn: { 'task-277-x': 40 } })]), []);
  assert.deepEqual(pick([chat('claimed', { claims: [{ taskId: '279', project: 'proj' }] })]), []);
  assert.deepEqual(pick([chat('ran-in', { ranIn: { 'task-279-chats': 12 } })]), []);
  assert.deepEqual(pick([chat('filed-it')]), [], 'it created task 279 (created_by_session)');
});

test('looking a task up is not working on it', () => {
  assert.deepEqual(pick([chat('reader', { taskIds: ['279', '277'] })]), ['reader']);
});

test('work on an id no task here has (another project\'s number) does not count', () => {
  assert.deepEqual(pick([chat('foreign', { commitTasks: { 999: 1 } })]), ['foreign']);
});

test('a chat another chat started is listed too (owner, 2026-11-25 — maya-internships\' second chat showed nowhere)', () => {
  const rows = selectChats({ chats: [chat('top'), chat('child', { parentSessionId: 'top' })], slug: 'proj', statuses });
  assert.deepEqual(rows.map((r) => [r.sessionId, r.parentSessionId]), [['top', null], ['child', 'top']]);
  assert.deepEqual(pick([chat('child', { parentSessionId: 'top', commitTasks: { 279: 1 } })]), [], 'one that worked on a task still is not');
});

test('a started chat comes right after the chat that started it, a step in; with its starter left out it stands alone', () => {
  const at = (d) => `2026-11-${d}T10:00:00.000Z`;
  const rows = [
    { sessionId: 'research', title: 'Summer internship categories', lastActivityAt: at(24), parentSessionId: null },
    { sessionId: 'other', title: 'other', lastActivityAt: at(25), parentSessionId: null },
    { sessionId: 'follow-up', title: 'summer 2027 programs', lastActivityAt: at(26), parentSessionId: 'research' },
    { sessionId: 'deeper', title: 'deeper', lastActivityAt: at(23), parentSessionId: 'follow-up' },
  ];
  const nested = withLive(rows, { liveOf: () => null });
  assert.deepEqual(nested.map((r) => [r.sessionId, r.depth]), [['other', 0], ['research', 0], ['follow-up', 1], ['deeper', 2]],
    'top-level newest first; each followed by the chats it started');
  const alone = withLive(rows, { claiming: new Set(['research']), liveOf: () => null });
  assert.deepEqual(alone.map((r) => [r.sessionId, r.depth]), [['follow-up', 0], ['deeper', 1], ['other', 0]],
    'the starter holds a claim, so its chat stands on its own, newest first');
});

// --- rules applied on every call: claims, autopilot managers, the live state ---

const live = (map) => (id) => (map[id] === undefined ? { state: 'unknown', since: null, at: null } : map[id]);

test('a chat holding a claim, or managing autopilot workers, drops out on the next call', () => {
  const rows = [{ sessionId: 'a', title: 'a', lastActivityAt: '2026-11-25T10:00:00.000Z' }, { sessionId: 'b', title: 'b', lastActivityAt: '2026-11-25T09:00:00.000Z' }, { sessionId: 'c', title: 'c', lastActivityAt: '2026-11-25T08:00:00.000Z' }];
  const out = withLive(rows, { claiming: new Set(['a']), managers: new Set(['b']), liveOf: live({}) });
  assert.deepEqual(ids(out), ['c']);
});

test('archived or deleted since the list was built → dropped; any other state shows', () => {
  const rows = ['w', 'n', 'i', 'g', 'x', 'd', 'u'].map((s) => ({ sessionId: s, title: s, lastActivityAt: '2026-11-25T10:00:00.000Z' }));
  const out = withLive(rows, { liveOf: live({
    w: { state: 'working', since: 1 }, n: { state: 'needs', since: 1 }, i: { state: 'stopped', since: 1 }, g: { state: 'background', since: 1 },
    x: { state: 'archived', since: null }, d: { state: 'deleted', since: null },
  }) });
  assert.deepEqual(new Set(ids(out)), new Set(['w', 'n', 'i', 'g', 'u']));
  assert.equal(out.find((r) => r.sessionId === 'u').agent.state, 'unknown');
});

test('newest first, by the app\'s last activity or when the state began — never the record\'s last event', () => {
  const t = (iso) => Date.parse(iso);
  const rows = [
    { sessionId: 'old-app-new-state', title: '', lastActivityAt: '2026-11-20T00:00:00.000Z' },
    { sessionId: 'mid', title: '', lastActivityAt: '2026-11-24T00:00:00.000Z' },
    // The app quitting rewrote this record's `at` to now; that is not activity.
    { sessionId: 'old-touched', title: '', lastActivityAt: '2026-11-10T00:00:00.000Z' },
  ];
  const out = withLive(rows, { liveOf: live({
    'old-app-new-state': { state: 'working', since: t('2026-11-25T00:00:00.000Z'), at: t('2026-11-25T00:00:00.000Z') },
    mid: { state: 'stopped', since: t('2026-11-23T00:00:00.000Z'), at: t('2026-11-23T00:00:00.000Z') },
    'old-touched': { state: 'stopped', since: t('2026-11-10T00:00:00.000Z'), at: Date.now() },
  }) });
  assert.deepEqual(ids(out), ['old-app-new-state', 'mid', 'old-touched']);
  assert.equal(out[0].lastActivityAt, '2026-11-25T00:00:00.000Z', 'last activity is the later of the two');
});
