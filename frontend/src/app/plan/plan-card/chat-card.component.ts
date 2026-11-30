import { Component, input } from '@angular/core';
import { PlanChat } from '../../services/models';
import { AgentStateComponent } from '../../shared/agent-state/agent-state.component';
import { ChatNameComponent } from '../../shared/chat-name/chat-name.component';

// One open chat that holds no task, as a card in the Plan tab's "Chats with no
// task" band (task 279). It is the Plan card's box — the shared .pcard rules in
// styles.scss, which the task card wears too, so the two can never drift — with
// the chat's name (app-chat-name: the chat icon where the task chip would be,
// then the title) and the agent line. No chip, labels or squares: a chat has
// none. A chat has no quick look either, so the card itself does nothing on a
// click and has no hover shadow (those are the task card's own); the agent line
// opens the chat in the agent app, as on a task card (task 268).
@Component({
  selector: 'app-plan-chat-card',
  imports: [AgentStateComponent, ChatNameComponent],
  templateUrl: './chat-card.component.html',
  host: { class: 'pcard-host' },
})
export class ChatCardComponent {
  chat = input.required<PlanChat>();
}
