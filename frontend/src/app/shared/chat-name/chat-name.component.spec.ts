import { TestBed } from '@angular/core/testing';
import { ChatNameComponent } from './chat-name.component';

// The one rendering of a chat's name (task 279).
function render(title: string | null, layout: 'line' | 'card' = 'line') {
  const f = TestBed.createComponent(ChatNameComponent);
  f.componentRef.setInput('title', title);
  f.componentRef.setInput('layout', layout);
  f.detectChanges();
  return f.nativeElement as HTMLElement;
}

describe('ChatNameComponent', () => {
  it('draws the chat icon and the title on one line', () => {
    const el = render('Research the options');
    expect(el.querySelector('img.chat-ico')?.getAttribute('src')).toBe('assets/chat.svg');
    expect(el.querySelector('.cn-title')?.textContent?.trim()).toBe('Research the options');
  });

  it('names a chat the app hasn\'t named yet, everywhere — Cleanup used to leave it blank', () => {
    expect(render(null).querySelector('.cn-title')?.textContent?.trim()).toBe('Untitled chat');
    expect(render('').querySelector('.cn-title')?.textContent?.trim()).toBe('Untitled chat');
    expect(render(null, 'card').querySelector('.pc-title')?.textContent?.trim()).toBe('Untitled chat');
  });

  it('as a Plan card: the icon on the head line, the title under it', () => {
    const el = render('Research the options', 'card');
    expect(el.querySelector('.pc-head img.chat-ico')).not.toBeNull();
    expect(el.querySelector('.pc-title')?.textContent?.trim()).toBe('Research the options');
  });
});
