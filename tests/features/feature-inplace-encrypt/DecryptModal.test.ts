import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Notice } from 'obsidian';
import type { Editor, EditorPosition } from 'obsidian';
import type MeldEncrypt from '../../../src/main.ts';
import DecryptModal from '../../../src/features/feature-inplace-encrypt/DecryptModal.ts';
import FeatureInplaceEncrypt from '../../../src/features/feature-inplace-encrypt/FeatureInplaceEncrypt.ts';
import type { Decryptable } from '../../../src/features/feature-inplace-encrypt/Decryptable.ts';
import { FeatureInplaceTextAnalysis } from '../../../src/features/feature-inplace-encrypt/featureInplaceTextAnalysis.ts';
import { CryptoHelperFactory } from '../../../src/services/CryptoHelperFactory.ts';

const ui = vi.hoisted(() => ({
	modal: null as DecryptModal | null,
	textarea: null as { value: string; inputEl: { readOnly: boolean } } | null,
	buttons: [] as { label: string; click(): unknown }[],
	closed: 0,
	closeResult: Promise.resolve() as Promise<unknown>,
	startInEditMode: false,
}));

vi.mock('obsidian', () => {
	class TextArea {
		value = '';
		inputEl = { readOnly: false, rows: 0, setSelectionRange() {}, focus() {} };
		setValue(value: string) { this.value = value; return this; }
		getValue() { return this.value; }
		onChange(_callback: (value: string) => void) { return this; }
	}
	class Button {
		label = '';
		click: () => unknown = () => {};
		setButtonText(label: string) { this.label = label; return this; }
		setDestructive() { return this; }
		onClick(callback: () => unknown) { this.click = callback; return this; }
	}
	class Element {
		style: Record<string, string> = {};
		classList = { add() {} };
		children: Element[] = [];
		appendChild(child: Element) { this.children.push(child); return child; }
		empty() { this.children = []; }
	}
	class Toggle {
		toggleEl = { setAttribute() {} };
		setValue(_value: boolean) { return this; }
		onChange(_callback: (value: boolean) => void) { return this; }
	}
	(globalThis as unknown as { document: { createElement(tagName: string): HTMLElement } }).document = {
		createElement: () => new Element() as unknown as HTMLElement,
	};
	return {
		Notice: vi.fn(),
		Component: class { load() {} unload() {} },
		MarkdownRenderer: { renderMarkdown: vi.fn(async () => {}) },
		MarkdownView: class {},
		Modal: class {
			contentEl = new Element();
			titleEl = { setText() {} };
			onOpen() {}
			onClose() {}
			open() {
				ui.modal = this as unknown as DecryptModal;
				if (ui.startInEditMode && !ui.modal.readOnly) ui.modal.isPreviewMode = false;
				this.onOpen();
			}
			close() { ui.closed++; ui.closeResult = Promise.resolve(this.onClose()); }
		},
		Setting: class {
			settingEl = { querySelector: () => null };
			nameEl = { style: {} as Record<string, string> };
			constructor(_container: unknown) {}
			setName(_name: string) { return this; }
			addToggle(callback: (toggle: Toggle) => void) { callback(new Toggle()); return this; }
			addTextArea(callback: (textarea: TextArea) => void) {
				const textarea = new TextArea();
				ui.textarea = textarea;
				callback(textarea);
				return this;
			}
			addButton(callback: (button: Button) => void) {
				const button = new Button();
				ui.buttons.push(button);
				callback(button);
				return this;
			}
		},
	};
});

type InlineActions = {
	showDecryptedResultForPassword(value: Decryptable, password: string): Promise<boolean>;
	decryptSelection(editor: Editor, value: Decryptable, password: string, start: EditorPosition, end: EditorPosition): Promise<boolean>;
};

describe('decrypted text popup modes', () => {
	const text = 'secret café 🥑\nsecond line';
	let actions: InlineActions;
	let encrypted: Decryptable;
	let payload: string;
	const writeText = vi.fn();
	const modify = vi.fn();
	const replaceSelection = vi.fn((value: string) => { payload = value; });
	const editor = { replaceSelection, setSelection: vi.fn(), focus: vi.fn() } as unknown as Editor;
	const start = { line: 0, ch: 0 };
	const end = { line: 0, ch: 100 };

	beforeEach(async () => {
		vi.clearAllMocks();
		ui.modal = null;
		ui.textarea = null;
		ui.buttons = [];
		ui.closed = 0;
		ui.startInEditMode = false;
		payload = '';
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const feature = new FeatureInplaceEncrypt();
		feature.plugin = { app: { vault: { modify } } } as unknown as MeldEncrypt;
		actions = feature as unknown as InlineActions;
		encrypted = {
			version: 3,
			base64CipherText: await CryptoHelperFactory.BuildDefault().encryptToBase64(text, 'pw'),
			hint: 'ordinary hint',
			showInReadingView: true,
		};
	});

	afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

	function click(label: string) { return ui.buttons.find(button => button.label === label)!.click(); }

	it('shows reading-view plaintext as read-only with Copy as its only action', async () => {
		const reading = actions.showDecryptedResultForPassword(encrypted, 'pw');
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());

		expect(ui.textarea?.value).toBe(text);
		expect(ui.textarea?.inputEl.readOnly).toBe(true);
		expect(ui.buttons.map(button => button.label)).toEqual(['Copy']);
		ui.modal!.close();
		expect(await reading).toBe(true);
		expect(ui.modal?.save).toBe(false);
		expect(ui.modal?.decryptInPlace).toBe(false);
		expect(modify).not.toHaveBeenCalled();
		expect(replaceSelection).not.toHaveBeenCalled();
	});

	it('copies the exact plaintext from reading view without closing or saving', async () => {
		const reading = actions.showDecryptedResultForPassword(encrypted, 'pw');
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		await click('Copy');

		expect(writeText).toHaveBeenCalledWith(text);
		expect(ui.closed).toBe(0);
		expect(modify).not.toHaveBeenCalled();
		ui.modal!.close();
		await reading;
	});

	it.each([true, false])('preserves the hint and marker visibility when saving edits (visible: %s)', async visible => {
		ui.startInEditMode = true;
		encrypted.showInReadingView = visible;
		await actions.decryptSelection(editor, encrypted, 'pw', start, end);

		expect(ui.textarea?.inputEl.readOnly).toBe(false);
		expect(ui.buttons.map(button => button.label)).toEqual(['Save', 'Copy', 'Decrypt in-place']);
		const editedText = 'edited café 🥑\nsecond line';
		ui.textarea!.value = editedText;
		click('Save');
		await ui.closeResult;

		await vi.waitFor(() => expect(replaceSelection).toHaveBeenCalled());
		const saved = new FeatureInplaceTextAnalysis(payload).decryptable!;
		expect(saved.hint).toBe(encrypted.hint);
		expect(saved.showInReadingView).toBe(visible);
		expect(await CryptoHelperFactory.BuildFromDecryptableOrThrow(saved).decryptFromBase64(saved.base64CipherText, 'pw')).toBe(editedText);
		expect(editor.setSelection).toHaveBeenCalledWith(start, end);
	});

	it('reports an asynchronous encryption failure without replacing the original ciphertext', async () => {
		ui.startInEditMode = true;
		await actions.decryptSelection(editor, encrypted, 'pw', start, end);
		const failure = new Error('encryption unavailable');
		vi.spyOn(CryptoHelperFactory.BuildDefault(), 'encryptToBase64').mockRejectedValueOnce(failure);
		const log = vi.spyOn(console, 'error').mockImplementation(() => {});
		ui.textarea!.value = 'unsaved edit';
		click('Save');

		await vi.waitFor(() => expect(Notice).toHaveBeenCalledWith(expect.stringContaining('has not been saved')));
		expect(log).toHaveBeenCalledWith('Failed to process inline encryption dialog', failure);
		expect(replaceSelection).not.toHaveBeenCalled();
		expect(ui.modal?.text).toBe('unsaved edit');
	});

	it('keeps decrypt-in-place available from the editor', async () => {
		ui.startInEditMode = true;
		await actions.decryptSelection(editor, encrypted, 'pw', start, end);
		click('Decrypt in-place');
		await ui.closeResult;

		expect(replaceSelection).toHaveBeenCalledWith(text);
		expect(ui.modal?.decryptInPlace).toBe(true);
	});
});
