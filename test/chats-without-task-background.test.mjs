// test/chats-without-task-background.test.mjs — the portal builds the chats with
// no task in a worker thread, never inside a request (task 279, audit
// 2026-11-27), and a build reads the app's chat list once. Against a fake Claude
// app: a throwaway HOME with the app's chat list, a throwaway COGYARD_HOME with
// one registered project. Its own file: once started, the background builder
// stays on for the rest of the process.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cogyard-chat-bg-')));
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

const app = join(process.env.HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acct');
mkdirSync(app, { recursive: true });
const appChat = (id, title, extra = {}) => writeFileSync(join(app, `local_${id}.json`), JSON.stringify({
  sessionId: `local_${id}`, cliSessionId: id, title, cwd: repo, isArchived: false, lastActivityAt: Date.now() - 60_000, ...extra,
}));

const { adapter } = await import('../core/drivers.mjs');
const { recordEvent, LIVE_DIR, chatStatuses, snapshot } = await import('../core/live-state.mjs');
const { chatsWithoutTask, buildList, startChatsInBackground, nextChatList } = await import('../core/chats-without-task.mjs');
const record = (id, state) => recordEvent({ session: id, agent: null, state }, 'claude', { dir: LIVE_DIR, now: Date.now() - 30_000 });

// Every read of the app's chat list, and every status() call, made in THIS
// thread (the worker has its own copy of the adapter, unwrapped).
const calls = { list: 0, status: 0 };
const list = adapter.sessions.list.bind(adapter.sessions);
const status = adapter.sessions.status.bind(adapter.sessions);
adapter.sessions.list = () => { calls.list++; return list(); };
adapter.sessions.status = (ids) => { calls.status++; return status(ids); };

test('a build reads the app\'s chat list once, and answers the listed chats\' status from it', () => {
  appChat('chat-a', 'Research the options');
  appChat('chat-old', 'An archived chat', { isArchived: true });
  record('chat-a', 'working');
  calls.list = 0; calls.status = 0;
  const built = buildList({ statusIds: ['chat-old'] });
  assert.equal(calls.list, 1, 'one read of the list');
  assert.equal(calls.status, 0, 'no second read for the statuses');
  assert.deepEqual(new Map(built.bySlug).get('alpha').map((r) => r.sessionId), ['chat-a']);
  assert.deepEqual(new Map(built.statuses), new Map([['chat-a', 'open'], ['chat-old', 'archived']]));
});

test('in the background, no call reads the app\'s list: it answers from the last build, and the worker\'s build lands', async () => {
  calls.list = 0; calls.status = 0;
  startChatsInBackground({ onError: (e) => assert.fail(e.message) });
  const t0 = performance.now();
  assert.deepEqual(chatsWithoutTask('alpha'), [], 'nothing built yet: an empty answer, at once');
  assert.ok(performance.now() - t0 < 50);
  await nextChatList();
  assert.deepEqual(chatsWithoutTask('alpha').map((c) => [c.sessionId, c.title, c.agent.state]), [['chat-a', 'Research the options', 'working']]);
  // A chat the status cache has never seen reads 'unknown' (its live record
  // shows) and asks for a build; the build answers it: not in the app's list,
  // no transcript — deleted.
  assert.equal(chatStatuses(['chat-new']).get('chat-new'), 'unknown');
  await nextChatList();
  assert.equal(chatStatuses(['chat-new']).get('chat-new'), 'deleted');
  assert.deepEqual(calls, { list: 0, status: 0 }, 'nothing read in this thread');
});

test('in the background, a chat heard from for the first time asks for a new build, and shows once it lands', async () => {
  appChat('chat-b', 'A second chat');
  record('chat-b', 'needs');
  const before = chatsWithoutTask('alpha').map((c) => c.sessionId);
  assert.deepEqual(before, ['chat-a'], 'the last build, until the new one lands');
  await nextChatList();
  assert.deepEqual(chatsWithoutTask('alpha').map((c) => c.sessionId).sort(), ['chat-a', 'chat-b']);
  assert.deepEqual(calls, { list: 0, status: 0 });
});

test('in the background, reading the live folder never runs the deleted-chat check here — the build does', () => {
  let looked = 0;
  const find = adapter.transcripts.findBySession.bind(adapter.transcripts);
  adapter.transcripts.findBySession = (s) => { looked++; return find(s); };
  const realNow = Date.now;
  // Past the once-a-minute limit, and past the 10-minute grace a chat just
  // heard from gets, so the check would look its transcript up.
  Date.now = () => realNow() + 15 * 60_000;
  try {
    snapshot();
  } finally {
    Date.now = realNow;
    adapter.transcripts.findBySession = find;
  }
  assert.equal(looked, 0, 'no transcript looked up in this thread');
});

// Resolves true when `p` does, false after `ms` (an unref'd timer, so a pass
// doesn't keep the process waiting).
const within = (p, ms) => Promise.race([p.then(() => true), new Promise((done) => setTimeout(() => done(false), ms).unref())]);

test('in the background, a chat asked about while a status check runs is answered by the next check, started at once', async () => {
  // A page asks one chat at a time (liveForTask per claimed task): the first
  // new one starts a check; the second, asked while it runs, isn't in it.
  // Seen 2026-11-28: after a portal restart, claimed tasks whose chats were
  // deleted read "unknown" until a later request asked again. Neither id is in
  // the app's list or has a transcript, so each is "deleted".
  const first = 'gone-first', second = 'gone-second';
  assert.equal(chatStatuses([first]).get(first), 'unknown', 'not looked up yet: this starts a check');
  assert.equal(chatStatuses([second]).get(second), 'unknown', 'asked while that check runs');
  await nextChatList(); // the check the first one started
  const started = await within(nextChatList(), 5000);
  // Failing, ask again so a check lands and the wait above ends: the thread is
  // kept alive while anyone waits on it, and the run would never finish.
  if (!started) chatStatuses([second]);
  assert.ok(started, 'the next check starts without anyone asking again');
  const now = chatStatuses([first, second]);
  assert.deepEqual([now.get(first), now.get(second)], ['deleted', 'deleted']);
});
