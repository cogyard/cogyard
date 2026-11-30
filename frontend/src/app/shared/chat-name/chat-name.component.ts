import { Component, booleanAttribute, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TooltipModule } from 'primeng/tooltip';

// ONE rendering of a chat's name (tasks 258, 279): the chat icon
// (assets/chat.svg, styles.scss .chat-ico) and the chat's title — "Untitled
// chat" while the agent app hasn't named it. Wherever a chat is named: the Plan
// tab's chat cards, the All tab's chat rows, and the Cleanup tab's chats table
// and worktrees table. Before this the icon was pasted in four places, and
// Cleanup showed an untitled chat as a blank.
//
//   layout  'line' (default): the icon, then the title, cut with "…" when it
//           doesn't fit. They sit on the line the place puts them in — a flex
//           row of its own (Cleanup's .o-title-line, the All tab's .r1), whose
//           gap and text colour they take, so each place keeps its rhythm.
//           'card': the Plan card's head line with the icon, then its
//           two-line title (styles.scss .pcard .pc-head / .pc-title).
//   tip     the full title as a tooltip, for a place that cuts it.
//   iconTip a tooltip on the icon.
//
// The host lays out nothing (display: contents): its parts are the place's own
// flex items.
@Component({
  selector: 'app-chat-name',
  imports: [NgTemplateOutlet, TooltipModule],
  templateUrl: './chat-name.component.html',
  styleUrl: './chat-name.component.scss',
})
export class ChatNameComponent {
  title = input<string | null | undefined>(null);
  layout = input<'line' | 'card'>('line');
  tip = input(false, { transform: booleanAttribute });
  iconTip = input<string | undefined>(undefined);
  name = computed(() => this.title() || 'Untitled chat');
}
