import { Platform } from 'obsidian';
import type { EncryptedMarkdownView } from '../features/feature-whole-note-encrypt/EncryptedMarkdownView.ts';

interface PowerMonitor {
	on(event: 'lock-screen', listener: () => void): void;
	removeListener(event: 'lock-screen', listener: () => void): void;
}

function desktopMonitor(): PowerMonitor | undefined {
	if (!(Platform.isDesktop && Platform.isDesktopApp) || !(Platform.isMacOS || Platform.isWin)) return;
	try {
		// Electron is external to the bundle and unavailable on mobile.
		const electron = (window as Window & { require: (id: string) => unknown }).require('electron') as { remote?: { powerMonitor?: PowerMonitor } };
		return electron.remote?.powerMonitor;
	} catch {
		return undefined;
	}
}

const activityEvents = ['keydown', 'pointerdown', 'wheel', 'touchmove', 'input'];

export class AutoLockService {
	private views = new Set<EncryptedMarkdownView>();
	private timer?: number;
	private lastActivity = 0;
	private timeout = 0;
	private monitor?: PowerMonitor;
	requiresPassword = false;

	get enabled() { return this.timeout > 0; }

	configure(enabled: boolean, minutes: number) {
		if (!enabled && !this.enabled) return;
		if (enabled !== this.enabled) {
			if (enabled) {
				this.lastActivity = Date.now();
				this.monitor = desktopMonitor();
				this.monitor?.on('lock-screen', this.lock);
				document.addEventListener('visibilitychange', this.check);
				window.addEventListener('focus', this.check);
				window.addEventListener('pageshow', this.check);
			} else {
				this.requiresPassword = false;
				this.monitor?.removeListener('lock-screen', this.lock);
				this.monitor = undefined;
				document.removeEventListener('visibilitychange', this.check);
				window.removeEventListener('focus', this.check);
				window.removeEventListener('pageshow', this.check);
			}
			for (const view of this.views) this.listen(view, enabled);
		}
		this.timeout = enabled ? minutes * 60000 : 0;
		this.check();
	}

	track(view: EncryptedMarkdownView) {
		this.views.add(view);
		view.register(() => {
			if (this.enabled) this.listen(view, false);
			this.views.delete(view);
			if (this.enabled && !this.views.size) window.clearTimeout(this.timer);
		});
		if (!this.enabled) return;
		this.listen(view, true);
		if (this.views.size === 1) {
			if (Date.now() - this.lastActivity >= this.timeout) this.requiresPassword = true;
			this.lastActivity = Date.now();
		}
		this.check();
	}

	unlocked() {
		if (!this.enabled) return;
		this.requiresPassword = false;
		this.activity();
	}

	private listen(view: EncryptedMarkdownView, enabled: boolean) {
		const method = enabled ? 'addEventListener' : 'removeEventListener';
		for (const event of activityEvents) view.containerEl[method](event, this.activity, true);
		// Focus/visibility changes only check elapsed time, never imply a device lock.
		view.containerEl[method]('focusin', this.check);
	}

	activity = () => {
		if (!this.enabled) return;
		// A suspended timer may fire after the first input on resume.
		if (Date.now() - this.lastActivity >= this.timeout) return this.lock();
		this.lastActivity = Date.now();
		this.check();
	};

	private check = () => {
		window.clearTimeout(this.timer);
		if (!this.enabled || !this.views.size) return;
		const remaining = this.lastActivity + this.timeout - Date.now();
		if (remaining <= 0) return this.lock();
		this.timer = window.setTimeout(this.check, remaining);
	};

	private lock = () => {
		if (!this.enabled) return;
		window.clearTimeout(this.timer);
		this.requiresPassword = true;
		for (const view of [...this.views]) view.autoLockAndClose();
	};
}
