// test/background-reads.test.mjs — in the portal, the slow reads run on the
// background thread, never on the thread that answers requests (task 280,
// core/background.mjs): the Cleanup report, the All tab's project boxes and a
// project's task list. In-line, reading task files and chat transcripts and
// starting git processes froze the whole portal while they ran (the Cleanup
// report up to 10.8s, the All page's first load after a restart 0.7s,
// 2026-11-28). Against a fake Claude app, as
// test/chats-without-task-background.test.mjs. Its own file: once started, the
// background thread stays on for the rest of the process.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import cp, { execFileSync, ChildProcess } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'cogyard-bg-reads-')));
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
// One open task, and one closed today (the All tab box's "recently done").
const today = new Date().toISOString().slice(0, 10);
writeFileSync(join(store, '001-x.md'), '---\nid: 1\nstatus: OPEN\ntype: feature\n---\n# x\n\n- [ ] a box\n');
writeFileSync(join(store, '002-y.md'), `---\nid: 2\nstatus: DONE\ntype: feature\ndone_date: ${today}\n---\n# y\n\n- [x] done\n`);
mkdirSync(HOME, { recursive: true });
writeFileSync(join(HOME, 'projects.json'), JSON.stringify([{ slug: 'alpha', path: repo, label: 'alpha' }]));

// The app's chat list: a top chat, a chat it started, and an archived one.
const app = join(process.env.HOME, 'Library', 'Application Support', 'Claude', 'claude-code-sessions', 'acct');
mkdirSync(app, { recursive: true });
const appChat = (id, title, extra = {}) => writeFileSync(join(app, `local_${id}.json`), JSON.stringify({
  sessionId: `local_${id}`, cliSessionId: id, title, cwd: repo, isArchived: false, lastActivityAt: Date.now() - 60_000, ...extra,
}));
appChat('chat-top', 'Research the options');
appChat('chat-kid', 'A side question', { spawnedFrom: { sessionId: 'local_chat-top' } });
appChat('chat-old', 'Long done', { isArchived: true });

const { adapter } = await import('../core/drivers.mjs');
const { recordEvent, LIVE_DIR } = await import('../core/live-state.mjs');
const { cleanupReport } = await import('../core/cleanup.mjs');
const { inProgressAll } = await import('../core/in-progress.mjs');
const { projectTasks } = await import('../core/project.mjs');
const { discoverProjects } = await import('../core/registry.mjs');
const { clearMemo } = await import('../core/memo.mjs');
const { startChatsInBackground, nextChatList } = await import('../core/chats-without-task.mjs');
recordEvent({ session: 'chat-top', agent: null, state: 'working' }, 'claude', { dir: LIVE_DIR, now: Date.now() - 30_000 });
const alpha = () => discoverProjects().find((p) => p.slug === 'alpha');

// What each read shows, without the times that move between two reads.
const shape = (report) => report.projects.map((p) => ({
  slug: p.slug,
  items: p.items.map((i) => [i.worktree.name, i.verdict]),
  chats: p.chats.map((c) => [c.sessionId, c.title, c.depth, c.ready, c.reason, c.agent?.state ?? null]),
}));
const boxShape = (boxes) => boxes.map((b) => ({
  slug: b.slug, error: b.error ?? null,
  progress: (b.progress || []).map((t) => [t.id, t.status]),
  recent: (b.recent || []).map((t) => [t.id, t.doneDate]),
  chats: (b.chats || []).map((c) => [c.sessionId, c.depth, c.agent?.state ?? null]),
}));
const tasksShape = ({ tasks, axes }) => ({
  tasks: tasks.map((t) => [t.id, t.status, t.worktreeName ?? null, t.branch ?? null, (t.commits || []).length]),
  axes,
});

// Every read of the app's chat list, every transcript lookup, and every process
// started (git, ps, lsof), in THIS thread — the background thread has its own
// copy of the adapter and of child_process, unwrapped.
const calls = { list: 0, transcripts: 0, processes: 0 };
const zero = () => Object.assign(calls, { list: 0, transcripts: 0, processes: 0 });
const list = adapter.sessions.list.bind(adapter.sessions);
const findBySession = adapter.transcripts.findBySession.bind(adapter.transcripts);
adapter.sessions.list = () => { calls.list++; return list(); };
adapter.transcripts.findBySession = (s) => { calls.transcripts++; return findBySession(s); };
// Started without waiting (spawn, execFile)…
const spawn = ChildProcess.prototype.spawn;
ChildProcess.prototype.spawn = function counted(...args) { calls.processes++; return spawn.apply(this, args); };
// …and run synchronously (execSync, spawnSync, execFileSync): these never pass
// through ChildProcess, and core imports them by name, so the module's named
// exports are re-pointed at the counted ones.
for (const name of ['execSync', 'spawnSync', 'execFileSync']) {
  const real = cp[name];
  cp[name] = function counted(...args) { calls.processes++; return real.apply(this, args); };
}
syncBuiltinESMExports();

// In-line first (the CLI and tests: no background thread), for comparison.
const inline = {};

test('in-line (no background thread), each read runs on this thread, as before', async () => {
  zero();
  const report = await cleanupReport({ slug: 'alpha' });
  assert.ok(calls.list >= 1 && calls.transcripts >= 2, 'the list and each open chat\'s transcripts, here');
  assert.ok(calls.processes >= 1, 'and its git questions');
  assert.deepEqual(shape(report)[0].chats.map(([id, , depth]) => [id, depth]), [['chat-top', 0], ['chat-kid', 1]]);
  inline.report = shape(report);
  zero();
  inline.boxes = boxShape(await inProgressAll(discoverProjects()));
  assert.ok(calls.processes >= 1, 'the box\'s git, here');
  assert.deepEqual(inline.boxes[0].recent, [['2', today]], 'the box has its closed task');
  zero();
  inline.tasks = tasksShape(await projectTasks(alpha()));
  assert.ok(calls.processes >= 1, 'the task list\'s git, here');
  assert.deepEqual(inline.tasks.tasks.map(([id, status]) => [id, status]), [[1, 'OPEN'], [2, 'DONE']]);
});

test('in the portal, the Cleanup report reads nothing and starts no process on this thread, and says the same', async () => {
  startChatsInBackground({ onError: (e) => assert.fail(e.message) });
  await nextChatList();
  zero();
  const viaThread = shape(await cleanupReport({ slug: 'alpha' }));
  assert.deepEqual(calls, { list: 0, transcripts: 0, processes: 0 }, 'nothing done here');
  assert.deepEqual(viaThread, inline.report, 'row for row the same report');
  assert.equal(viaThread[0].chats[0][5], 'working', 'the live state is still read');
});

test('in the portal, the All tab\'s boxes are computed on the thread, and say the same', async () => {
  clearMemo('in-progress'); // the box is kept by its signal: make it compute again
  zero();
  const viaThread = boxShape(await inProgressAll(discoverProjects()));
  assert.deepEqual(calls, { list: 0, transcripts: 0, processes: 0 }, 'nothing done here');
  assert.deepEqual(viaThread, inline.boxes);
});

test('in the portal, a project\'s task list is read on the thread, and says the same', async () => {
  zero();
  const viaThread = tasksShape(await projectTasks(alpha()));
  assert.deepEqual(calls, { list: 0, transcripts: 0, processes: 0 }, 'nothing done here');
  assert.deepEqual(viaThread, inline.tasks);
});

test('in the portal, several reads at once each get their own answer', async () => {
  clearMemo('in-progress');
  zero();
  const [one, all, boxes, tasks] = await Promise.all([
    cleanupReport({ slug: 'alpha' }), cleanupReport({}), inProgressAll(discoverProjects()), projectTasks(alpha()),
  ]);
  assert.deepEqual(shape(one), shape(all).filter((p) => p.slug === 'alpha'));
  assert.deepEqual(boxShape(boxes), inline.boxes);
  assert.deepEqual(tasksShape(tasks), inline.tasks);
  assert.deepEqual(calls, { list: 0, transcripts: 0, processes: 0 });
});
