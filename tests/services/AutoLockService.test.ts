import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { Platform } from 'obsidian';
import { AutoLockService } from '../../src/services/AutoLockService.ts';
import type { EncryptedMarkdownView } from '../../src/features/feature-whole-note-encrypt/EncryptedMarkdownView.ts';

vi.mock('obsidian', () => ({ Platform: { isDesktop: true, isDesktopApp: true, isMacOS: true } }));
let service: AutoLockService;
let monitor: EventEmitter;
beforeEach(() => {
	vi.useFakeTimers();
	monitor = new EventEmitter();
	vi.stubGlobal('document', new EventTarget());
	vi.stubGlobal('window', Object.assign(new EventTarget(), {
		setTimeout, clearTimeout, require: () => ({ remote: { powerMonitor: monitor } }),
	}));
	service = new AutoLockService();
});
afterEach(() => {
	service.configure(false, 0);
	Platform.isDesktop = true;
	Platform.isDesktopApp = true;
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function openNote() {
	let close!: () => void;
	const containerEl = new EventTarget();
	const autoLockAndClose = vi.fn(() => close());
	service.track({
		containerEl, autoLockAndClose, register: (cleanup: () => void) => { close = cleanup; },
	} as unknown as EncryptedMarkdownView);
	return { autoLockAndClose, close, interact: (name: string) => containerEl.dispatchEvent(new Event(name)) };
}

it('shares one deadline across windows, resets on activity and drops closed views', () => {
	const first = openNote();
	service.configure(true, 5);
	const other = openNote();
	const closed = openNote();
	closed.close();
	for (const event of ['keydown', 'wheel', 'pointerdown', 'touchmove', 'input']) {
		vi.advanceTimersByTime(299999);
		first.interact(event);
	}
	vi.advanceTimersByTime(299999);
	expect(other.autoLockAndClose).not.toHaveBeenCalled();
	vi.advanceTimersByTime(1);
	expect(first.autoLockAndClose).toHaveBeenCalledOnce();
	expect(other.autoLockAndClose).toHaveBeenCalledOnce();
	expect(closed.autoLockAndClose).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
});

it('locks immediately on screen lock, never on ordinary backgrounding or focus', () => {
	service.configure(true, 5);
	const view = openNote();
	document.dispatchEvent(new Event('visibilitychange'));
	window.dispatchEvent(new Event('focus'));
	expect(view.autoLockAndClose).not.toHaveBeenCalled();
	monitor.emit('lock-screen');
	expect(view.autoLockAndClose).toHaveBeenCalledOnce();
	expect(service.requiresPassword).toBe(true);
});

it('applies timeout changes and removes timers and listeners when disabled', () => {
	const view = openNote();
	service.configure(true, 5);
	service.configure(false, 1);
	monitor.emit('lock-screen');
	view.interact('input');
	vi.advanceTimersByTime(600000);
	expect(view.autoLockAndClose).not.toHaveBeenCalled();
	expect(monitor.listenerCount('lock-screen')).toBe(0);
	service.configure(true, 5);
	vi.advanceTimersByTime(60000);
	service.configure(true, 1);
	expect(view.autoLockAndClose).toHaveBeenCalledOnce();
});

it.each([
	{ isDesktop: false, isDesktopApp: false, event: 'visibilitychange' },
	{ isDesktop: false, isDesktopApp: true, event: 'keydown' },
	{ isDesktop: true, isDesktopApp: false, event: 'keydown' },
])('uses the timer alone with desktop UI=$isDesktop and desktop app=$isDesktopApp', ({ isDesktop, isDesktopApp, event }) => {
	Platform.isDesktop = isDesktop;
	Platform.isDesktopApp = isDesktopApp;
	service.configure(true, 1);
	const view = openNote();
	expect(monitor.listenerCount('lock-screen')).toBe(0);
	vi.setSystemTime(Date.now() + 61000);
	if (event === 'keydown') view.interact(event);
	else document.dispatchEvent(new Event(event));
	expect(view.autoLockAndClose).toHaveBeenCalledOnce();
});
