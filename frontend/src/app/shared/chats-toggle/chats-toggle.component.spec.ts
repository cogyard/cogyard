import { TestBed } from '@angular/core/testing';
import { ChatsToggleComponent } from './chats-toggle.component';
import { ChatsVisibilityService } from '../../services/chats-visibility.service';

// The "Chats" switch (task 279): ONE setting for the Plan tab and the All tab,
// remembered in this browser.
const KEY = 'cogyard-show-chats';
const button = (el: HTMLElement) => el.querySelector('button') as HTMLButtonElement;
function render() {
  const f = TestBed.createComponent(ChatsToggleComponent);
  f.detectChanges();
  return f;
}

describe('ChatsToggleComponent — the "Chats" switch', () => {
  beforeEach(() => localStorage.removeItem(KEY));

  it('is on until turned off, lit while on', () => {
    const f = render();
    expect(button(f.nativeElement).classList.contains('on')).toBe(true);
    expect(button(f.nativeElement).getAttribute('aria-pressed')).toBe('true');
    expect(button(f.nativeElement).getAttribute('type')).toBe('button');
  });

  it('is one setting: turning it off where one tab shows it turns it off where the other does', () => {
    const plan = render();
    const all = render();
    button(plan.nativeElement).click();
    plan.detectChanges();
    all.detectChanges();
    expect(button(all.nativeElement).classList.contains('on')).toBe(false);
    expect(TestBed.inject(ChatsVisibilityService).shown()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('0');
  });

  it('is greyed and never lit while the place hides the chats for its own reason, and says why', () => {
    const f = TestBed.createComponent(ChatsToggleComponent);
    f.componentRef.setInput('hiddenBy', 'Hidden while a filter is on');
    f.detectChanges();
    const b = button(f.nativeElement);
    expect(b.disabled).toBe(true);
    expect(b.classList.contains('on')).toBe(false);
    expect(b.getAttribute('aria-pressed')).toBe('false');
    expect(f.componentInstance.tip()).toBe('Hidden while a filter is on');
    // The setting itself is untouched.
    expect(TestBed.inject(ChatsVisibilityService).shown()).toBe(true);
    f.componentRef.setInput('hiddenBy', null);
    f.detectChanges();
    expect(b.disabled).toBe(false);
    expect(b.classList.contains('on')).toBe(true);
  });

  it('is remembered after a reload', () => {
    render().nativeElement.querySelector('button').click();
    // A reload: a fresh app reads the stored setting.
    TestBed.resetTestingModule();
    const f = render();
    expect(button(f.nativeElement).classList.contains('on')).toBe(false);
    button(f.nativeElement).click();
    TestBed.resetTestingModule();
    expect(TestBed.inject(ChatsVisibilityService).shown()).toBe(true);
    expect(localStorage.getItem(KEY)).toBe('1');
  });
});
