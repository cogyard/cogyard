import { TestBed } from '@angular/core/testing';
import { InProgressComponent } from './in-progress.component';
import { StoreService } from '../../services/store.service';
import { InProgressResponse, LiveState, PlanChat } from '../../services/models';

// The All tab's project boxes (tasks 265, 279), from a GET /api/in-progress answer.
const NOW = Date.now();
const MIN = 60_000;
const live = (state: LiveState['state'], since: number, at: number): LiveState =>
  ({ driver: 'claude', state, since, at, autopilot: false, session: 's', canOpen: true }) as LiveState;
const chat = (sessionId: string, agent: LiveState): PlanChat =>
  ({ sessionId, title: sessionId, lastActivityAt: new Date(agent.since ?? NOW).toISOString(), agent });
const project = (slug: string, chats: PlanChat[] = []) => ({ slug, label: slug, progress: [], recent: [], chats });

function allTab(r: InProgressResponse) {
  TestBed.inject(StoreService).sig<InProgressResponse>('in-progress').set(r);
  return TestBed.createComponent(InProgressComponent).componentInstance;
}

// The "Chats" switch is remembered in this browser: every spec starts with it on.
beforeEach(() => localStorage.removeItem('cogyard-show-chats'));

describe('InProgressComponent — a project whose only work is a chat (task 279)', () => {
  const data = () => ({ projects: [
    project('research', [chat('r', live('stopped', NOW - 10 * MIN, NOW - 10 * MIN))]),
    project('nothing'),
  ] });

  it('gets a box, and leaves the quiet list; a project with nothing stays quiet', () => {
    const c = allTab(data());
    expect(c.boxes().map((b) => b.slug)).toEqual(['research']);
    expect(c.boxes()[0].chats.map((x) => x.sessionId)).toEqual(['r']);
    expect(c.quiet().map((b) => b.slug)).toEqual(['nothing']);
  });

  it('with the "Chats" switch off, it is quiet again', () => {
    localStorage.setItem('cogyard-show-chats', '0');
    const c = allTab(data());
    expect(c.boxes()).toEqual([]);
    expect(c.quiet().map((b) => b.slug)).toEqual(['research', 'nothing']);
  });
});

describe('InProgressComponent — box order (task 279 audit)', () => {
  it('orders boxes by when a chat\'s current state began, never by its record\'s last event', () => {
    // The app quit a minute ago, which rewrote every record's last event to that
    // minute (alpha's a second later). alpha's chat went idle two hours ago,
    // beta's ten minutes ago: beta is the newer.
    const quit = NOW - MIN;
    const c = allTab({ projects: [
      project('alpha', [chat('a', live('stopped', NOW - 120 * MIN, quit + 1000))]),
      project('beta', [chat('b', live('stopped', NOW - 10 * MIN, quit))]),
    ] });
    expect(c.boxes().map((b) => b.slug)).toEqual(['beta', 'alpha']);
  });
});
