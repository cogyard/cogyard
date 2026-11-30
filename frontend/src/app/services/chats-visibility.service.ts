import { Injectable, signal } from '@angular/core';

// Whether the chats with no task show (task 279; owner, 2026-11-27: "in all
// tabs give me a button to show/hide chats"). ONE setting for the Plan tab's
// "Chats with no task" band and the All tab's chat rows, for every project:
// hiding them on one tab hides them on the other. Remembered in this browser
// (`cogyard-show-chats`, the `cogyard-*` localStorage convention the Tasks
// tab's view settings use), so it survives a reload. Shown unless turned off.
const KEY = 'cogyard-show-chats';

function read(): boolean {
  try { return localStorage.getItem(KEY) !== '0'; } catch { return true; }
}

@Injectable({ providedIn: 'root' })
export class ChatsVisibilityService {
  readonly shown = signal(read());
  readonly tip = 'Show or hide the chats with no task — on the Plan tab and the All tab alike, remembered in this browser';

  toggle(): void {
    const next = !this.shown();
    this.shown.set(next);
    try { localStorage.setItem(KEY, next ? '1' : '0'); } catch { /* storage blocked: the switch still holds for this page */ }
  }
}
