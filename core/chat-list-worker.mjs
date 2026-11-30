// core/chat-list-worker.mjs — the portal's background thread: reads chat
// transcripts, and every other read too slow for the request thread.
// core/chats-without-task.mjs startChatsInBackground starts it once, at boot.
// It answers two kinds of message:
//   · { kind: 'build', now, statusIds } — one build of the chats-with-no-task
//     list (task 279); the sender never asks while one is running;
//   · { kind: 'read', id, name, args } — one slow read from READS below (task
//     280, core/background.mjs), answered with the same `id`.
// Everything here takes turns: the reads are async, and the long transcript
// reading (a build, the Cleanup report) yields every few chats. The reads come
// first: between its steps a build waits until no read is running, so a page
// never waits behind a build — the first after a restart reads for ~6.5s.
// Either way the reply carries `kind`, and `ok` with the result or an `error`.
// The thread keeps its own module state between messages — the transcript-
// signal memo above all — so every answer after the first is warm.

import { parentPort } from 'node:worker_threads';
import { buildListTakingTurns } from './chats-without-task.mjs';
import { cleanupReportInline } from './cleanup.mjs';
import { computeBox } from './in-progress.mjs';
import { projectTasksInline } from './project.mjs';
import { discoverProjects } from './registry.mjs';

// A registered project by slug, with the registry it came from.
function project(slug) {
  const projects = discoverProjects();
  const proj = projects.find((p) => p.slug === slug && !p.error);
  if (!proj) throw new Error(`no readable project "${slug}"`);
  return { proj, projects };
}

// Each slow read the portal runs here, by the name core/background.mjs's
// callers give it — the same in-line function the CLI and tests run.
const READS = {
  cleanupReport: ({ slug }) => cleanupReportInline({ slug }),
  inProgressBox: ({ slug }) => { const { proj, projects } = project(slug); return computeBox(proj, projects); },
  projectTasks: ({ slug }) => projectTasksInline(project(slug).proj),
};

// The reads running now, and the build steps waiting for there to be none.
let reading = 0;
let waiting = [];
const noReadRunning = () => (reading ? new Promise((go) => waiting.push(go)) : null);
const readDone = () => { if (--reading === 0) for (const go of waiting.splice(0)) go(); };

parentPort.on('message', (m) => {
  if (m.kind === 'read') {
    reading++;
    Promise.resolve()
      .then(() => { const read = READS[m.name]; if (!read) throw new Error(`no read named "${m.name}"`); return read(m.args); })
      .then(
        (result) => parentPort.postMessage({ kind: 'read', id: m.id, ok: true, result }),
        (e) => parentPort.postMessage({ kind: 'read', id: m.id, ok: false, error: String(e?.message || e) }),
      )
      .finally(readDone);
    return;
  }
  buildListTakingTurns({ now: m.now, statusIds: m.statusIds }, { before: noReadRunning }).then(
    (built) => parentPort.postMessage({ kind: 'build', ok: true, built }),
    (e) => parentPort.postMessage({ kind: 'build', ok: false, error: String(e?.message || e) }),
  );
});
