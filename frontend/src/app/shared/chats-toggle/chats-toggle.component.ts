import { Component, computed, inject, input } from '@angular/core';
import { TooltipModule } from 'primeng/tooltip';
import { ChatsVisibilityService } from '../../services/chats-visibility.service';

// The "Chats" switch (task 279): shows or hides the chats with no task — ONE
// setting for the Plan tab's "Chats with no task" band and the All tab's chat
// rows, in every project, remembered in this browser
// (services/chats-visibility.service). Both tabs show it, so it is one
// component (docs/UI-CONVENTIONS.md, "Process for a new button", step 5): the
// btn-toggle recipe, lit while the chats show, its tooltip and its click. Each
// tab reads the setting from the service to decide what to draw.
//
// `hiddenBy`: the place hides the chats for a reason of its own — the Plan tab
// while a "Show only" filter is on (owner, 2026-11-28: option 1). The button is
// then greyed (the recipe's disabled look) and never lit, since the chats it
// controls aren't showing, and its tooltip gives the reason.
//
// The host lays out nothing (display: contents): the button is the toolbar's or
// the heading's own item.
@Component({
  selector: 'app-chats-toggle',
  imports: [TooltipModule],
  templateUrl: './chats-toggle.component.html',
  host: { style: 'display: contents' },
})
export class ChatsToggleComponent {
  private vis = inject(ChatsVisibilityService);
  hiddenBy = input<string | null>(null);
  /** Lit only while the chats it controls are on screen. */
  readonly lit = computed(() => this.vis.shown() && !this.hiddenBy());
  readonly tip = computed(() => this.hiddenBy() || this.vis.tip);
  toggle() { this.vis.toggle(); }
}
