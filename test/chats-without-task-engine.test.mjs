// test/chats-without-task-engine.test.mjs — the parts of the chats-with-no-task
// engine (task 279) the 2026-11-27 audit found untested: which open chats are
// read at all (15 days, or active), the minute-long keep and the rebuild when a
// new chat is heard from, autopilot managers read from the live folder's worker
// files, and a chat filed under its top chat's project. Against a fake Claude
// app: a throwaway HOME with the app's chat list, a throwaway COGYARD_HOME with
// one registered project. Built in-line, as the CLI does.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cogyard-chat-engine-')));
const HOME = join(ROOT, 'home');
process.env.COGYARD_HOME = HOME;
process.env.COGYARD_DRIVER = 'claude';
process.env.HOME = join(ROOT, 'user');
process.env.GIT_OPTIONAL_LOCKS = '0';
after(() => rmSync(ROOT, { recursive: true, force: true }));

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'a@b.c', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'a@b.c' };
const repo = join(ROOT, 'alpha');
const store = join(ROOT, '_tasks', 'alpha');
mkdirSync(store, { recursive: true });
mkdirSync(repo, { recursive: true });
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(join(repo, 'a.txt'), 'a\n');
execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', 'add', '-A'], { env: ENV });
execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'init'], { env: ENV });
mkdirSync(join(repo, '.cogyard'), { recursive: true });
execFileSync('ln', ['-s', store, join(repo, '.cogyard', 'tasks')]);
writeFileSync(join(store, '001-x.md'), '---\nid: 1\nstatus: OPEN\ntype: feature\n---\n# x\n');
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, 'projects.json'), JSON.stringify([{ slug: 'alpha', path: repo, label: 'alpha' }]));
// A folder no registered project contains — where an autopilot rehearsal runs.
const scratch = join(ROOT, 'scratch', 'rehearsal');
mkdirSync(scratch, { recursive: true });

const DAY = 864e5;
const app = join(process.env.HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acct');
mkdirSync(app, { recursive: true });
// Every chat also gets a transcript where the driver keeps them: a live record
// whose chat has none reads as a deleted chat's, and is dropped.
const transcripts = join(process.env.HOME, '.claude', 'projects', '-alpha');
mkdirSync(transcripts, { recursive: true });
const appChat = (id, title, { cwd = repo, ago = 60_000, parent = null } = {}) => {
  writeFileSync(join(app, `local_${id}.json`), JSON.stringify({
    sessionId: `local_${id}`, cliSessionId: id, title, cwd, isArchived: false, lastActivityAt: Date.now() - ago,
    ...(parent ? { spawnedFrom: { sessionId: `local_${parent}` }, startChain: { firstSessionId: `local_${parent}` } } : {}),
  }));
  writeFileSync(join(transcripts, `${id}.jsonl`), JSON.stringify({ type: 'user', sessionId: id, cwd, timestamp: new Date().toISOString(), message: { content: 'hello' } }) + '\n');
};

const { recordEvent, LIVE_DIR } = await import('../core/live-state.mjs');
const { chatsWithoutTask, buildList, CAP_DAYS } = await import('../core/chats-without-task.mjs');
const record = (id, state, { ago = 30_000, spawn = null, agent = null } = {}) =>
  recordEvent({ session: id, agent, state, ...(spawn ? { spawn } : {}) }, 'claude', { dir: LIVE_DIR, now: Date.now() - ago });
const listed = (built) => new Map(built.bySlug).get('alpha').map((r) => r.sessionId);
const ids = (rows) => rows.map((c) => c.sessionId);

// The list is kept up to a minute: this runs `fn` the given minutes on, as a
// poll that much later would. Minutes only go forward.
let shift = 0;
const later = (minutes, fn) => {
  const realNow = Date.now;
  shift = Math.max(shift, minutes);
  Date.now = () => realNow() + shift * 61_000;
  try { return fn(); } finally { Date.now = realNow; }
};

test(`only chats active in the last ${CAP_DAYS} days, or reporting an active state, are read`, () => {
  appChat('recent', 'Idle two days', { ago: 2 * DAY });
  record('recent', 'stopped', { ago: 2 * DAY });
  appChat('old', 'Idle twenty days', { ago: 20 * DAY });
  record('old', 'stopped', { ago: 20 * DAY });
  appChat('old-quiet', 'No hook record, twenty days', { ago: 20 * DAY });
  appChat('old-running', 'Running for twenty days', { ago: 20 * DAY });
  record('old-running', 'working', { ago: 20 * DAY });
  appChat('old-waiting', 'Waiting on you for twenty days', { ago: 20 * DAY });
  record('old-waiting', 'needs', { ago: 20 * DAY });
  // The app last saw it twenty days ago, but its state began yesterday.
  appChat('old-app-new-state', 'Went idle yesterday', { ago: 20 * DAY });
  record('old-app-new-state', 'stopped', { ago: DAY });
  const got = listed(buildList());
  for (const id of ['recent', 'old-running', 'old-waiting', 'old-app-new-state']) assert.ok(got.includes(id), `${id} is read`);
  for (const id of ['old', 'old-quiet']) assert.ok(!got.includes(id), `${id} is not read`);
});

test('the list is kept a minute; a chat heard from for the first time is listed at once, a new title waits for the next build', () => {
  const first = later(1, () => ids(chatsWithoutTask('alpha')));
  appChat('fresh', 'Brand new');
  assert.ok(!later(1, () => ids(chatsWithoutTask('alpha'))).includes('fresh'), 'in the app, but not heard from: the kept list stands');
  assert.deepEqual(later(1, () => ids(chatsWithoutTask('alpha'))), first);
  record('fresh', 'working', { ago: 0 }); // its first hook event
  const now = later(1, () => chatsWithoutTask('alpha'));
  assert.ok(ids(now).includes('fresh'), 'heard from: rebuilt at once');
  appChat('fresh', 'Named by the app');
  assert.equal(later(1, () => chatsWithoutTask('alpha')).find((c) => c.sessionId === 'fresh').title, 'Brand new', 'kept up to a minute');
  assert.equal(later(2, () => chatsWithoutTask('alpha')).find((c) => c.sessionId === 'fresh').title, 'Named by the app', 'a minute on, rebuilt');
});

test('an autopilot manager — a chat with workers mapped to tasks in the live folder — is not listed', () => {
  appChat('manager', 'Run the backlog');
  record('manager', 'working', { ago: 0 });
  assert.ok(later(3, () => ids(chatsWithoutTask('alpha'))).includes('manager'), 'listed until it starts a worker');
  // It starts a worker for task 1: the hook writes manager~w1.task.
  record('manager', 'working', { ago: 0, agent: 'w1', spawn: { agent: 'w1', task: '1' } });
  assert.ok(!later(3, () => ids(chatsWithoutTask('alpha'))).includes('manager'), 'read fresh on every call: gone at once');
});

test('a chat run in a folder no project contains is filed under its top chat\'s project, right after it', () => {
  appChat('top', 'Rehearse autopilot');
  record('top', 'stopped', { ago: 0 });
  appChat('rehearsal', 'Autopilot rehearsal (throwaway worktree)', { cwd: scratch, parent: 'top' });
  record('rehearsal', 'working', { ago: 0 });
  const rows = later(4, () => chatsWithoutTask('alpha'));
  const at = ids(rows).indexOf('top');
  assert.ok(at >= 0);
  assert.equal(rows[at + 1].sessionId, 'rehearsal', 'right after the chat that started it');
  assert.equal(rows[at + 1].depth, 1);
});
