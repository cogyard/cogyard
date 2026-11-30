// test/chats-without-task-codes.test.mjs — the Plan's and the All tab's change
// codes move when a chat with no task appears or changes state (task 279), and
// the Plan answers with it. Against a fake Claude app: a throwaway HOME with the
// app's chat list, a throwaway COGYARD_HOME with one registered project. The
// Claude driver is pinned, so the result never depends on this machine.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cogyard-chat-codes-')));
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

// The Claude app's chat list, and the live-state folder its hooks write.
const app = join(process.env.HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acct');
mkdirSync(app, { recursive: true });
const appChat = (id, title) => writeFileSync(join(app, `local_${id}.json`), JSON.stringify({
  sessionId: `local_${id}`, cliSessionId: id, title, cwd: repo, isArchived: false, lastActivityAt: Date.now() - 60_000,
}));
const core = await import('../core/index.mjs');
// The live-state hook's own writer (tmp + rename, as every hook event is filed).
const { recordEvent, LIVE_DIR } = await import('../core/live-state.mjs');
const record = (id, state, now) => recordEvent({ session: id, agent: null, state }, 'claude', { dir: LIVE_DIR, now });
const codes = () => core.versionsFor(['plan|alpha', 'in-progress'], core.discoverProjects());

test('a chat with no task appearing moves the Plan and All tab codes, and the Plan lists it', async () => {
  const before = codes();
  assert.deepEqual((await core.planFor(core.discoverProjects()[0], core.discoverProjects())).chats, []);

  appChat('chat-a', 'Research the options');
  record('chat-a', 'working', Date.now() - 30_000); // its first hook event
  const after = codes();
  assert.notEqual(after['plan|alpha'], before['plan|alpha']);
  assert.notEqual(after['in-progress'], before['in-progress']);
  const plan = await core.planFor(core.discoverProjects()[0], core.discoverProjects());
  assert.deepEqual(plan.chats.map((c) => [c.sessionId, c.title, c.agent.state]), [['chat-a', 'Research the options', 'working']]);
  assert.deepEqual(plan.groups.progress, [], 'In progress stays claimed tasks');
  const [box] = await core.inProgressAll(core.discoverProjects());
  assert.deepEqual(box.chats.map((c) => c.sessionId), ['chat-a']);
});

test('a listed chat changing state moves both codes; the same state again does not', () => {
  const working = codes();
  record('chat-a', 'working', Date.now() - 30_000);
  assert.deepEqual(codes(), working, 'no change, no refetch');
  record('chat-a', 'needs', Date.now());
  const needs = codes();
  assert.notEqual(needs['plan|alpha'], working['plan|alpha']);
  assert.notEqual(needs['in-progress'], working['in-progress']);
});

// The list is kept up to a minute; this runs `fn` the given minutes on, as a
// poll that much later would.
let shift = 0;
const later = (minutes, fn) => {
  const realNow = Date.now;
  shift = Math.max(shift, minutes);
  Date.now = () => realNow() + shift * 61_000;
  try { return fn(); } finally { Date.now = realNow; }
};
const { liveSignature } = await import('../core/live-state.mjs');

test('a listed chat\'s title changing moves both codes, with nothing else changing', () => {
  const before = later(1, codes);
  const live = liveSignature();
  appChat('chat-a', 'Research the options, renamed by the app');
  const after = later(2, codes);
  assert.equal(liveSignature(), live, 'no live-state change: only the chats part can move the codes');
  assert.notEqual(after['plan|alpha'], before['plan|alpha']);
  assert.notEqual(after['in-progress'], before['in-progress']);
});

test('a listed chat leaving the list — it commits under a task number — moves both codes, with nothing else changing', async () => {
  const before = later(3, codes);
  const live = liveSignature();
  // The chat's transcript, where the Claude driver keeps it: it ran
  // `git commit -m "[#1] …"`, so it worked on task 1 and is no longer a chat
  // with no task.
  const dir = join(process.env.HOME, '.claude', 'projects', '-alpha');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'chat-a.jsonl'), JSON.stringify({
    type: 'assistant', sessionId: 'chat-a', cwd: repo, timestamp: new Date().toISOString(),
    message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'git commit -m "[#1] the first change"' } }] },
  }) + '\n');
  const after = later(4, codes);
  assert.equal(liveSignature(), live, 'no live-state change: only the chats part can move the codes');
  assert.notEqual(after['plan|alpha'], before['plan|alpha']);
  assert.notEqual(after['in-progress'], before['in-progress']);
  const plan = await later(4, () => core.planFor(core.discoverProjects()[0], core.discoverProjects()));
  assert.deepEqual(plan.chats, [], 'it worked on #1: not listed');
});

test('a failure listing chats leaves the Plan and the All tab box working, with no chats', async () => {
  const { adapter } = await import('../core/drivers.mjs');
  const desc = Object.getOwnPropertyDescriptor(adapter.sessions, 'supported');
  Object.defineProperty(adapter.sessions, 'supported', { configurable: true, get() { throw new Error('the app\'s chat folder changed mid-read'); } });
  try {
    const [proj] = core.discoverProjects();
    const plan = await core.planFor(proj, core.discoverProjects());
    assert.deepEqual(plan.chats, []);
    assert.ok(plan.tasks['1'], 'the tasks are all there');
    const [box] = await core.inProgressAll(core.discoverProjects());
    assert.equal(box.error, undefined, 'no error row');
    assert.deepEqual(box.chats, []);
  } finally {
    Object.defineProperty(adapter.sessions, 'supported', desc);
  }
});
