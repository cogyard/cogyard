import { Component, computed, input } from '@angular/core';

// The guide lines beside a chat another chat started (tasks 258, 279): one line
// per level above it, as in Claude's own sidebar — the Cleanup tab's chats table
// and the All tab's chat rows. Each line is a styles.scss `.nest-guide`; this
// only says how many. Put it inside the row or cell the lines run down, which
// must be positioned: the lines take that box's full height, so one row's lines
// meet the next row's.
//
// The host is `display: contents` — it lays out nothing itself.
@Component({
  selector: 'app-nest-guides',
  templateUrl: './nest-guides.component.html',
  host: { style: 'display: contents' },
})
export class NestGuidesComponent {
  depth = input<number | null | undefined>(0);
  /** 0..depth-1, one per level above this chat. */
  levels = computed(() => Array.from({ length: this.depth() || 0 }, (_, i) => i));
}
