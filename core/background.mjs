// core/background.mjs — where a slow read runs (task 280).
//
// The portal is one Node process with one request thread: while a request does
// synchronous work — reading and parsing task files, running git with
// execSync, even starting a git process, which Node does synchronously — every
// other request waits. Measured 2026-11-28: the Cleanup report held other
// requests up to 10.8s, and the All page's first load after a restart up to
// 0.7s.
//
// So the portal runs its slow reads on the background thread task 279 added
// (core/chat-list-worker.mjs, started at boot by core/chats-without-task.mjs
// startChatsInBackground, which registers itself here). A slow read is written
// once, as an in-line function, and asked for by name:
//
//   onBackgroundThread('projectTasks', { slug }, () => projectTasksInline(proj))
//
// With the thread running, the name and the plain-data `args` go to it, and its
// table (chat-list-worker.mjs READS) runs the same in-line function there.
// Without it — the CLI, tests, or a thread that died — `inline()` runs here, as
// before. Either way the caller gets the same answer.

let runner = null;

// The portal's thread registers `fn(name, args, inline)` → Promise; null takes
// it away again (the thread died).
function runSlowReadsOn(fn) { runner = fn; }

function onBackgroundThread(name, args, inline) {
  return runner ? runner(name, args, inline) : inline();
}

// TAKING TURNS ON THE THREAD. One thread runs every slow read, so a long
// synchronous one (reading a few hundred chat transcripts: ~6.5s the first time
// after a restart) would make every other wait — measured: the All page's boxes
// took 7.5s after a restart, queued behind the first chats-list build. So such
// a job is written once as steps, a generator that yields between pieces:
// runSteps() runs it straight through (the CLI, tests, a caller that must stay
// synchronous); runStepsTakingTurns() lets the thread's other work run between
// pieces, and with `before` (a function → Promise) waits for it before each
// piece — the chats-list build waits until no page's read is running, so a
// page never shares the thread with a build (taking turns alone still left
// the boxes 8.8s behind it).
function runSteps(steps) {
  let r;
  while (!(r = steps.next()).done);
  return r.value;
}
async function runStepsTakingTurns(steps, { before = null } = {}) {
  let r;
  while (!(r = steps.next()).done) {
    await new Promise((go) => setImmediate(go));
    if (before) await before();
  }
  return r.value;
}

export { runSlowReadsOn, onBackgroundThread, runSteps, runStepsTakingTurns };
