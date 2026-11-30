// core/chats-without-task.mjs — a project's open chats that hold no task
// (task 279), for the Plan tab's "Chats with no task" band and the All tab's
// project boxes. cogyard otherwise sees a chat only through a task it claims,
// so a research chat, a discussion, or a chat about to file a task showed on
// no work surface at all.
//
// WHICH CHATS. All of:
//   1. open in the agent app (not archived; a deleted chat is not listed);
//   2. this project's — core/cleanup.mjs chatProject() (its folder, a worktree
//      of it, or its top chat's project, task 258);
//   3. holds no claim right now (core/claims.mjs claimingSessions);
//   4. worked on no task in this project — workedTasks() (task 152) finds no
//      commit, claim, task worktree, or task-file edit for a task that exists
//      here. Looking a task up doesn't count. A "Pick up 277" chat whose claim
//      was released when 277 closed is NOT listed: it worked on 277;
//   5. (changed by the owner, 2026-11-25) a chat started by another chat counts
//      like any other. It is listed right after the chat that started it when
//      that one is listed too — the order of Claude's sidebar and the Cleanup
//      tab, nestChats(), with `depth` +1 per level — and on its own when the
//      starter isn't (it worked on a task, or manages autopilot workers).
//      Dropping every started chat as "part of its parent's work" hid it
//      outright: maya-internships' "Maya: summer 2027 programs after grade 9",
//      started from its research chat, showed nowhere;
//   6. not an autopilot manager — a chat with workers mapped to tasks in the
//      live-state folder is already shown through those tasks.
// Which of them the page SHOWS is the portal's: running, waiting, idle with a
// background job and error always; idle and no live signal only when last
// active this week or last (the week-start setting is the viewer's). The window
// filters by last activity; it never changes what state a chat shows (task 202).
//
// COST. Reading a chat's transcript signals is what decides rule 4, and every
// open chat's costs ~1s warm (7.6s cold, 368 open chats, 2026-11-25) — far too
// much for an endpoint the portal polls. So:
//   · only chats active in the last CAP_DAYS days, or reporting an active state,
//     are read at all (openChats' `keep`);
//   · that list is kept for up to a minute, and rebuilt when a chat appears
//     that the live-state folder hadn't heard from before;
//   · a build reads the app's chat list ONCE (~0.2s), and answers the listed
//     chats' archived/deleted status from that same read — and, in the portal,
//     every status the live-state cache holds (chatStatuses), so no request
//     reads the app's list either;
//   · rules 3 and 6, archived/deleted, and the live state are applied fresh on
//     every call — each is a cached file read.
// So a chat that starts working on a task leaves the list on the next poll, and
// a new chat shows up as soon as its first hook event lands.
//
// IN THE PORTAL, NEVER INSIDE A REQUEST (audit, 2026-11-27). A build still takes
// ~1s warm and ~6.5s the first time after a restart, and the portal is one
// thread: built inside whichever poll asked first, it stalled every request
// behind it once a minute (/api/versions 33–60ms → 0.45–1.3s). So the portal
// calls startChatsInBackground() once at boot: builds then run in a worker
// thread (./chat-list-worker.mjs), and every call answers at once from the last
// finished list, asking for a new build when that one is stale. The first
// answers after a restart are empty until the first build lands (seconds); its
// arrival moves the change code, so the page refetches by itself. The CLI and
// tests never start it, and build in-line as before. A build that throws keeps
// the last list and tries again a minute later.
//
// THE PORTAL'S OTHER SLOW READS TOO (task 280). The same thread runs every read
// too slow for the request thread — the Cleanup report, the All tab's project
// boxes, a project's task list (core/background.mjs says how they ask, and the
// thread's READS table which there are). While it runs, readInBackground()
// hands the thread a read by name and awaits the answer; one thread for all of
// them, and a dead thread falls back to in-line here too.

import { Worker } from 'node:worker_threads';
import { adapter } from './drivers.mjs';
import { readRegistry } from './registry.mjs';
import { tasksDirOf } from './tasks-dir.mjs';
import { openChatsSteps, workedTasks, taskStatuses, nestChats } from './cleanup.mjs';
import { runSlowReadsOn, runSteps, runStepsTakingTurns } from './background.mjs';
import { snapshot, liveForChat, feedChatStatuses, chatStatusIds, seedChatStatuses } from './live-state.mjs';
import { claimingSessions } from './claims.mjs';

const DAY = 864e5;
const CAP_DAYS = 15;
const REFRESH_MS = 60 * 1000;
// A chat no longer in the app's list (deleted, or a terminal chat that never
// was) is asked of the driver at most this often — the driver reads the whole
// list to answer.
const MISSING_MS = 10 * 60 * 1000;
// States that show however long ago the chat was last active.
const ACTIVE = new Set(['working', 'needs', 'background', 'error']);

// Rules 2 and 4 for one project, over openChats() rows → the rows to keep,
// { sessionId, title, lastActivityAt, parentSessionId }. Pure but for
// workedTasks' read of the store's files (storeDir null skips it), so tests
// pass rows straight in.
function selectChats({ chats, slug, statuses, storeDir = null }) {
  const out = [];
  for (const c of chats) {
    if (c.project !== slug) continue;
    const worked = workedTasks(c, statuses, { slug, storeDir });
    if (Object.keys(worked).some((id) => statuses.has(id))) continue;
    out.push({ sessionId: c.sessionId, title: c.title || null, lastActivityAt: c.lastActivityAt || null, parentSessionId: c.parentSessionId || null });
  }
  return out;
}

// Rules 3 and 6 and the live state, on the kept rows — fresh on every call.
// Archived or deleted since the list was built → dropped. Ordered as Claude's
// sidebar (nestChats): newest first, each chat followed by the chats it started
// (`depth` +1 per level); a chat whose starter isn't in the list stands on its
// own. Newest by the app's last activity or when the chat's current state
// began, whichever is later. Never by the record's last event (`at`): the app
// quitting ends every chat's process at once, which rewrites every record's
// `at` to that minute (seen 2026-11-24: a dozen chats "last active" at 23:10).
// `liveOf` and the two sets are passed in tests.
function withLive(rows, { claiming = new Set(), managers = new Set(), liveOf = (id) => liveForChat(id) } = {}) {
  const lastOf = (r) => Math.max(r.agent?.since ?? 0, Date.parse(r.lastActivityAt || '') || 0);
  return nestChats(rows
    .filter((r) => !claiming.has(r.sessionId) && !managers.has(r.sessionId))
    .map((r) => ({ ...r, agent: liveOf(r.sessionId) }))
    .filter((r) => !(r.agent && (r.agent.state === 'archived' || r.agent.state === 'deleted')))
    .map((r) => ({ ...r, lastActivityAt: new Date(lastOf(r) || Date.now()).toISOString() })));
}

// The chats the live-state folder has heard from, as one string: it changes
// when a new chat sends its first event (a worker's file doesn't count).
const heardFrom = (snap) => [...snap.records.keys()].filter((k) => !k.includes('~')).sort().join(',');

// Each chat's archived/deleted status (task 226), from the app's chat list as
// just read: a chat in it is 'archived' or 'open' by its own flag (found by an
// earlier id too, after a rewind) — the same answer adapter.sessions.status
// gives, from the same rows, without reading them again. Only a chat NOT in the
// list is asked of the driver (it tells a deleted chat from a terminal one, which
// the app never lists), and that answer is kept MISSING_MS.
let missing = new Map(); // sessionId → { status, at }
function statusesFrom(rows, ids, now) {
  const byId = new Map();
  for (const r of rows) {
    if (r.sessionId) byId.set(r.sessionId, r);
    for (const p of r.priorSessionIds || []) if (!byId.has(p)) byId.set(p, r);
  }
  const out = new Map();
  const ask = [];
  for (const id of ids) {
    const row = byId.get(id);
    const was = missing.get(id);
    if (row) { out.set(id, row.isArchived ? 'archived' : 'open'); missing.delete(id); }
    else if (was && now - was.at < MISSING_MS) out.set(id, was.status);
    else ask.push(id);
  }
  if (ask.length) {
    let got = {};
    try { got = (typeof adapter.sessions.status === 'function' && adapter.sessions.status(ask)) || {}; } catch { /* unreadable: unknown */ }
    for (const id of ask) { const st = got[id] || 'unknown'; out.set(id, st); missing.set(id, { status: st, at: now }); }
  }
  return out;
}

// One build: the kept rows per project, and the status of every listed chat and
// of each chat in `statusIds`, all from ONE read of the app's chat list. Plain
// arrays, so a worker can post it back.
//   → { at, heard, bySlug: [[slug, rows]], statuses: [[sessionId, status]] }
// Written as steps (core/background.mjs): buildList() runs them straight
// through (the CLI, tests); the background thread runs buildListTakingTurns(),
// so its other reads aren't held up by a build — the first after a restart
// reads ~125 transcripts cold, ~6.5s.
function buildList(opts) { return runSteps(buildSteps(opts)); }
function buildListTakingTurns(opts, { before = null } = {}) { return runStepsTakingTurns(buildSteps(opts), { before }); }
function* buildSteps({ now = Date.now(), statusIds = [] } = {}) {
  const snap = snapshot();
  const heard = heardFrom(snap);
  const rows = adapter.sessions.list();
  const since = now - CAP_DAYS * DAY;
  // Recent by the app's last activity or when the chat's state began — not the
  // record's last event, for the reason withLive gives.
  const keep = (row) => {
    const rec = row.sessionId ? snap.records.get(row.sessionId) : null;
    const last = Math.max(Date.parse(row.lastActivityAt || '') || 0, rec?.since || 0);
    return last >= since || ACTIVE.has(rec?.state);
  };
  const chats = yield* openChatsSteps(null, { keep, rows });
  const bySlug = [];
  for (const proj of readRegistry()) {
    const mine = chats.filter((c) => c.project === proj.slug);
    bySlug.push([proj.slug, mine.length
      ? selectChats({ chats: mine, slug: proj.slug, statuses: taskStatuses(proj.path), storeDir: tasksDirOf(proj.path) })
      : []]);
  }
  const listed = bySlug.flatMap(([, r]) => r.map((x) => x.sessionId));
  const statuses = statusesFrom(rows, [...new Set([...listed, ...statusIds])], now);
  return { at: now, heard, bySlug, statuses: [...statuses] };
}

// The last finished list. Its statuses go into the live-state cache, so a
// listed chat archived in the app moves liveSignature (task 226's rule).
// → how many chats still wait for a status: asked about while it was built.
let kept = { at: 0, heard: null, bySlug: new Map() };
function accept(built) {
  kept = { at: built.at, heard: built.heard, bySlug: new Map(built.bySlug) };
  return seedChatStatuses(built.statuses, built.at);
}
// A build that failed: keep the last list, and don't try again for a minute.
const holdOff = (now) => { kept = { ...kept, at: now, heard: heardFrom(snapshot()) }; };
const isStale = (now) => now - kept.at >= REFRESH_MS || heardFrom(snapshot()) !== kept.heard;

// The background builder, once the portal has started it (null otherwise).
let bg = null;

function requestBuild() {
  if (!bg || bg.busy) return;
  bg.busy = true;
  bg.worker.postMessage({ kind: 'build', now: Date.now(), statusIds: chatStatusIds() });
}

// One slow read (core/background.mjs, task 280), run by the thread: each
// request carries an id, and the answer with that id settles its promise.
// `inline` is the same read run here — what a request falls back to when the
// thread isn't there or dies before answering.
const asked = new Map(); // id → { inline, done, fail }
let askedId = 0;
function readInBackground(name, args, inline) {
  if (!bg) return inline();
  const id = ++askedId;
  return new Promise((done, fail) => {
    asked.set(id, { inline, done, fail });
    holdWhileAwaited();
    bg.worker.postMessage({ kind: 'read', id, name, args });
  });
}

function keptList(now = Date.now()) {
  if (!isStale(now)) return kept;
  if (bg) { requestBuild(); return kept; }
  try { accept(buildList({ now, statusIds: chatStatusIds() })); } catch { holdOff(now); }
  return kept;
}

// Start the worker thread (the portal, once, at boot). `onError` hears a build
// that failed or a worker that died; a dead worker falls back to working
// in-line — the chats list and every slow read alike — so the pages still get
// their answers.
function startChatsInBackground({ onError = () => {} } = {}) {
  if (bg || !adapter.sessions?.supported) return;
  const worker = new Worker(new URL('./chat-list-worker.mjs', import.meta.url));
  bg = { worker, busy: false };
  worker.on('message', (m) => {
    if (!bg) return;
    if (m.kind === 'read') {
      const a = asked.get(m.id);
      asked.delete(m.id);
      if (a) { if (m.ok) a.done(m.result); else a.fail(new Error(m.error)); }
      holdWhileAwaited();
      return;
    }
    bg.busy = false;
    let waiting = 0;
    if (m.ok) waiting = accept(m.built);
    else { holdOff(Date.now()); onError(new Error(m.error)); }
    landed();
    // Chats asked about while that build ran weren't in it (a page asks one
    // chat at a time, and only the first started a build): build again now,
    // rather than leave them "unknown" until someone asks again (task 280).
    if (waiting) requestBuild();
  });
  const gone = (e) => {
    feedChatStatuses(null); runSlowReadsOn(null); bg = null;
    // Whatever read the thread still owed is run here instead.
    for (const a of asked.values()) Promise.resolve().then(a.inline).then(a.done, a.fail);
    asked.clear();
    landed();
    onError(e instanceof Error ? e : new Error(`chat list worker exited (${e})`));
  };
  worker.on('error', gone);
  worker.on('exit', (code) => { if (bg) gone(code); });
  // Never what keeps the process alive. After the listeners: adding a
  // 'message' listener references the worker's port again.
  worker.unref();
  feedChatStatuses(requestBuild);
  runSlowReadsOn(readInBackground);
  requestBuild();
}

// Resolves when the next build lands, or fails (tests; the portal never waits on
// it).
let waiters = [];
function nextChatList() {
  return new Promise((done) => { waiters.push(done); holdWhileAwaited(); });
}
function landed() {
  for (const done of waiters.splice(0)) done();
  holdWhileAwaited();
}
// The worker is referenced only while someone awaits it — a waiter on the next
// build, or a slow read — so it never keeps the process alive
// by itself, and a script or a test doesn't end under a reply it waits for.
function holdWhileAwaited() {
  if (!bg) return;
  if (waiters.length || asked.size) bg.worker.ref(); else bg.worker.unref();
}

// One project's chats with no task, each with its live state (the shape
// app-agent-state takes, core/live-state.mjs). [] when no driver can list chats.
// Never throws: the chats are extra information on the Plan and the All tab,
// and a failure here (the app's chat folder changing mid-read, a bad record)
// used to fail all of /api/plan and turn an All-tab box into an error row. It
// answers [] instead, and the tasks show as usual.
function chatsWithoutTask(slug) {
  try {
    if (!adapter.sessions?.supported) return [];
    const rows = keptList().bySlug.get(slug) || [];
    if (!rows.length) return [];
    return withLive(rows, { claiming: claimingSessions(), managers: new Set(snapshot().workers.keys()) });
  } catch {
    return [];
  }
}

// For the portal's change codes (core/versions.mjs): moves when the kept list
// gains or loses a chat in any project, or a listed chat's title changes — a
// chat is usually listed on its first hook event, before the app has named it,
// and nothing else would carry its title to the page. States, claims and
// archiving move the codes through the live signature and the task store.
function chatsWithoutTaskSignature() {
  if (!adapter.sessions?.supported) return '';
  const parts = [];
  for (const [slug, rows] of [...keptList().bySlug].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (rows.length) parts.push(`${slug}:${rows.map((r) => `${r.sessionId}=${r.title ?? ''}`).join(',')}`);
  }
  return parts.join('|');
}

export {
  chatsWithoutTask, chatsWithoutTaskSignature, selectChats, withLive, buildList, buildListTakingTurns, startChatsInBackground, nextChatList,
  readInBackground,
  CAP_DAYS,
};
