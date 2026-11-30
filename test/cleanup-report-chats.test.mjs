// test/cleanup-report-chats.test.mjs — the Cleanup report's chats, end to end
// (task 279): their live state, and what the report asks the agent app.
// Against a fake Claude app: a throwaway HOME with the app's chat list and a
// throwaway COGYARD_HOME with two registered projects. The Claude driver is
// pinned, so the result never depends on this machine.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cogyard-cleanup-chats-')));
const HOME = join(ROOT, 'home');
process.env.COGYARD_HOME = HOME;
process.env.COGYARD_DRIVER = 'claude';
process.env.HOME = join(ROOT, 'user');
process.env.GIT_OPTIONAL_LOCKS = '0';
after(() => rmSync(ROOT, { recursive: true, force: true }));

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'a@b.c', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'a@b.c' };
function project(slug) {
  const repo = join(ROOT, slug);
  const store = join(ROOT, '_tasks', slug);
  mkdirSync(store, { recursive: true });
  mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'a.txt'), 'a\n');
  execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', 'add', '-A'], { env: ENV });
  execFileSync('git', ['-C', repo, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'init'], { env: ENV });
  mkdirSync(join(repo, '.cogyard'), { recursive: true });
  execFileSync('ln', ['-s', store, join(repo, '.cogyard', 'tasks')]);
  writeFileSync(join(store, '001-x.md'), '---\nid: 1\nstatus: OPEN\ntype: feature\n---\n# x\n');
  return repo;
}
const alpha = project('alpha');
const beta = project('beta');
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, 'projects.json'), JSON.stringify([
  { slug: 'alpha', path: alpha, label: 'alpha' }, { slug: 'beta', path: beta, label: 'beta' },
]));

const app = join(process.env.HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acct');
mkdirSync(app, { recursive: true });
const appChat = (id, title, cwd) => writeFileSync(join(app, `local_${id}.json`), JSON.stringify({
  sessionId: `local_${id}`, cliSessionId: id, title, cwd, isArchived: false, lastActivityAt: Date.now() - 60_000,
}));
appChat('a-run', 'Running in alpha', alpha);
appChat('a-idle', 'Idle in alpha', alpha);
appChat('b-wait', 'Waiting on you in beta', beta);

const { adapter } = await import('../core/drivers.mjs');
const { recordEvent, LIVE_DIR, liveSignature } = await import('../core/live-state.mjs');
const { cleanupReport } = await import('../core/cleanup.mjs');
const record = (id, state) => recordEvent({ session: id, agent: null, state }, 'claude', { dir: LIVE_DIR, now: Date.now() - 30_000 });
record('a-run', 'working');
record('a-idle', 'stopped');
record('b-wait', 'needs');

let statusCalls = 0;
const status = adapter.sessions.status.bind(adapter.sessions);
adapter.sessions.status = (ids) => { statusCalls++; return status(ids); };

test('through the whole report: a chat running or waiting on you is held "in use", an idle one is ready, and only ready chats count as archivable', async () => {
  const rep = await cleanupReport();
  const chats = Object.fromEntries(rep.projects.flatMap((p) => p.chats).map((c) => [c.sessionId, c]));
  assert.equal(chats['a-run'].ready, false);
  assert.match(chats['a-run'].reason, /^in use — running/);
  assert.equal(chats['a-run'].agent.state, 'working', 'the row carries its live state (the "Now" column)');
  assert.equal(chats['b-wait'].ready, false);
  assert.match(chats['b-wait'].reason, /^in use — waiting on you/);
  assert.equal(chats['a-idle'].ready, true);
  assert.equal(chats['a-idle'].reason, 'worked on no task');
  assert.equal(rep.totalArchivable, 1, 'a-idle only');
});

test('the all-projects report never asks the app for chat statuses again, and leaves its chats out of the status cache', async () => {
  statusCalls = 0;
  const rep = await cleanupReport();
  assert.equal(rep.projects.length, 2);
  assert.equal(statusCalls, 0, 'the one read of the app\'s chat list says every chat in it is open');
  assert.doesNotMatch(liveSignature(), /chat:(a-run|a-idle|b-wait)=/, 'not kept in the status cache');
});

test('`cogyard sessions archivable` holds a chat that is running or waiting on you, as Cleanup does — with no worktree at all', () => {
  const cli = new URL('../cli/sessions.mjs', import.meta.url).pathname;
  const run = (...args) => execFileSync(process.execPath, [cli, 'archivable', '--everywhere', ...args], { env: process.env, encoding: 'utf8' });
  const rows = JSON.parse(run('--json')).rows;
  const by = Object.fromEntries(rows.map((r) => [r.sessionId, [r.bucket, r.inUse]]));
  assert.deepEqual(by, {
    'a-run': ['in_flight', 'in use — running'],
    'b-wait': ['in_flight', 'in use — waiting on you'],
    'a-idle': ['safe', null],
  });
  const text = run();
  const hold = text.slice(text.indexOf('== HOLD'));
  assert.match(hold, /"Running in alpha".*in use — running/);
  assert.doesNotMatch(text.slice(0, text.indexOf('== HOLD')), /Running in alpha/, 'not under SAFE TO ARCHIVE');
});
