import { PlanChat } from '../services/models';
import { thisWeekOrLast } from './recently-done/when';

// Which of a project's chats with no task the Plan tab and the All tab show
// (task 279). The server sends every open chat that holds no task and worked on
// none, idle ones up to 15 days back (core/chats-without-task.mjs). The page
// keeps:
//   · running, waiting on you, idle with a background job, error — always;
//   · idle, and no live signal — only when last active this week or last week,
//     the window the All tab already uses for "nothing closed this week or last"
//     (Settings → week start).
// The window filters by last activity; it never changes what state a chat shows.
//
// A chat started by another chat (owner, 2026-11-25) arrives right after its
// starter with `depth` one more. When the window leaves its starter out, it
// moves up to the starter's place: it sits one step in under the nearest chat
// up its line that is still shown — its starter's starter, and so on — or at
// the top when none is. Its depth counts only the starters still shown, so
// nothing is indented under a chat that isn't there, and nothing that belongs
// under a shown chat reads as a separate one (audit, 2026-11-27: a grandchild
// whose own starter was idle three weeks sat at the top, right under the top
// chat, looking like a chat of its own).
const ALWAYS = new Set(['working', 'needs', 'background', 'error']);

export function shownChats(chats: PlanChat[] | undefined, now: Date, weekStart: 'sunday' | 'monday'): PlanChat[] {
  const all = chats ?? [];
  const starterOf = new Map(all.map((c) => [c.sessionId, c.parentSessionId ?? null]));
  const shown = all.filter((c) => ALWAYS.has(c.agent?.state ?? '')
    || thisWeekOrLast(new Date(c.lastActivityAt), now, weekStart));
  // The server sends each chat after its starter, so a shown starter's depth is
  // known by the time its chats come.
  const depthOf = new Map<string, number>();
  return shown.map((c) => {
    const seen = new Set([c.sessionId]);
    let up = c.parentSessionId ?? null;
    while (up && !depthOf.has(up) && !seen.has(up)) { seen.add(up); up = starterOf.get(up) ?? null; }
    const depth = up && depthOf.has(up) ? depthOf.get(up)! + 1 : 0;
    depthOf.set(c.sessionId, depth);
    return { ...c, depth };
  });
}
