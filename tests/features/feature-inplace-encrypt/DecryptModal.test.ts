import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Notice } from 'obsidian';
import type { Editor, EditorPosition } from 'obsidian';
import type MeldEncrypt from '../../../src/main.ts';
import DecryptModal from '../../../src/features/feature-inplace-encrypt/DecryptModal.ts';
import FeatureInplaceEncrypt from '../../../src/features/feature-inplace-encrypt/FeatureInplaceEncrypt.ts';
import type { Decryptable } from '../../../src/features/feature-inplace-encrypt/Decryptable.ts';
import { FeatureInplaceTextAnalysis } from '../../../src/features/feature-inplace-encrypt/featureInplaceTextAnalysis.ts';
import PluginPasswordModal from '../../../src/PluginPasswordModal.ts';
import { CryptoHelperFactory } from '../../../src/services/CryptoHelperFactory.ts';

const ui = vi.hoisted(() => ({
	modal: null as DecryptModal | null,
	textarea: null as { value: string; inputEl: { readOnly: boolean } } | null,
	label: null as { value: string; change(value: string): void } | null,
	buttons: [] as { label: string; click(): unknown }[],
	closed: 0,
	closeResult: Promise.resolve() as Promise<unknown>,
}));

vi.mock('obsidian', () => {
	class TextArea {
		value = '';
		inputEl = { readOnly: false, rows: 0, setSelectionRange() {} };
		setValue(value: string) { this.value = value; return this; }
		getValue() { return this.value; }
	}
	class Button {
		label = '';
		click: () => unknown = () => {};
		setButtonText(label: string) { this.label = label; return this; }
		setDestructive() { return this; }
		setClass() { return this; }
		onClick(callback: () => unknown) { this.click = callback; return this; }
	}
	return {
		Notice: vi.fn(),
		Platform: {},
		TextComponent: class {},
		MarkdownView: class {},
		TFile: class {},
		normalizePath: (path: string) => path,
		Modal: class {
			contentEl = { empty() {}, classList: { add() {} } };
			titleEl = { setText() {} };
			onOpen() {}
			onClose() {}
			open() { ui.modal = this as unknown as DecryptModal; this.onOpen(); }
			close() { ui.closed++; ui.closeResult = Promise.resolve(this.onClose()); }
		},
		Setting: class {
			settingEl = { querySelector: () => null };
			constructor(_container: unknown) {}
			setClass() { return this; }
			setName() { return this; }
			setDesc() { return this; }
			addText(callback: (input: unknown) => void) {
				const input = {
					value: '', change(_value: string) {},
					setValue(value: string) { input.value = value; return input; },
					onChange(handler: (value: string) => void) { input.change = handler; return input; },
				};
				ui.label = input;
				callback(input);
				return this;
			}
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
	showDecryptedResultForPassword(path: string, value: Decryptable, password: string): Promise<boolean>;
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
	const editor = { replaceSelection, setSelection: vi.fn(), focus: vi.fn(), getValue: () => '', posToOffset: (pos: EditorPosition) => pos.ch, offsetToPos: (ch: number) => ({ line: 0, ch }) } as unknown as Editor;
	const start = { line: 0, ch: 0 };
	const end = { line: 0, ch: 100 };

	beforeEach(async () => {
		vi.clearAllMocks();
		ui.modal = null;
		ui.textarea = null;
		ui.buttons = [];
		ui.closed = 0;
		payload = '';
		vi.stubGlobal('navigator', { clipboard: { writeText } });
		const feature = new FeatureInplaceEncrypt();
		feature.plugin = { app: {
			vault: { modify, getAbstractFileByPath: () => null },
			workspace: { getActiveFile: () => null, getLeavesOfType: () => [] },
		} } as unknown as MeldEncrypt;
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

	it('offers the same actions in reading view and leaves the note alone when closed', async () => {
		const reading = actions.showDecryptedResultForPassword('note.md', encrypted, 'pw');
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());

		expect(ui.textarea?.value).toBe(text);
		expect(ui.textarea?.inputEl.readOnly).toBe(false);
		expect(ui.buttons.map(button => button.label)).toEqual(['Decrypt in-place', 'Change password', 'Copy', 'Save']);
		ui.modal!.close();
		expect(await reading).toBe(true);
		expect(ui.modal?.save).toBe(false);
		expect(ui.modal?.decryptInPlace).toBe(false);
		expect(modify).not.toHaveBeenCalled();
		expect(replaceSelection).not.toHaveBeenCalled();
	});

	it('copies the exact plaintext from reading view without closing or saving', async () => {
		const reading = actions.showDecryptedResultForPassword('note.md', encrypted, 'pw');
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		await click('Copy');

		expect(writeText).toHaveBeenCalledWith(text);
		expect(ui.closed).toBe(0);
		expect(modify).not.toHaveBeenCalled();
		ui.modal!.close();
		await reading;
	});

	it.each([true, false])('preserves the hint and marker visibility when saving edits (visible: %s)', async visible => {
		encrypted.showInReadingView = visible;
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());

		expect(ui.textarea?.inputEl.readOnly).toBe(false);
		expect(ui.buttons.map(button => button.label)).toEqual(['Decrypt in-place', 'Change password', 'Copy', 'Save']);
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

	it.each([['', 'Bank'], ['Bank', 'Work bank'], ['Bank', ''], ['Bank', null]])('saves the label: %j changed to %j', async (label, change) => {
		encrypted.label = label;
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		expect(ui.label!.value).toBe(label);
		if (change != null) ui.label!.change(change);
		click('Save');
		await vi.waitFor(() => expect(replaceSelection).toHaveBeenCalled());

		const saved = new FeatureInplaceTextAnalysis(payload).decryptable!;
		expect(saved.label ?? '').toBe(change ?? label);
		expect(saved.hint).toBe(encrypted.hint);
	});

	it.each(['a 🏷️', 'a 💡', 'a 🔐', '%% a'])('keeps the popup open for the invalid label %j', async label => {
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		ui.label!.change(label);
		click('Save');
		expect(ui.closed).toBe(0);
		expect(Notice).toHaveBeenCalledWith(expect.stringContaining('Labels cannot contain'));
	});

	it('reports an asynchronous encryption failure without replacing the original ciphertext', async () => {
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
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

	it('changes the password and hint, and keeps the popup open with its unsaved edits', async () => {
		const ask = vi.spyOn(PluginPasswordModal.prototype, 'openAsync');
		const read = async (password: string) => {
			const saved = new FeatureInplaceTextAnalysis(payload).decryptable!;
			const decrypted = await CryptoHelperFactory.BuildFromDecryptableOrThrow(saved).decryptFromBase64(saved.base64CipherText, password);
			return { text: decrypted, hint: saved.hint, label: saved.label };
		};
		encrypted.label = 'Bank';
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		ui.textarea!.value = 'unsaved edit';
		ui.label!.change('Work bank');

		ask.mockRejectedValueOnce(new Error('cancelled'));
		await click('Change password');
		expect(replaceSelection).not.toHaveBeenCalled();

		ask.mockResolvedValueOnce({ password: 'pw 2', hint: 'hint 2' });
		await click('Change password');
		expect(Notice).toHaveBeenCalledWith('Password & hint changed');
		expect(ui.closed).toBe(0);
		expect(ui.textarea!.value).toBe('unsaved edit');
		expect(await read('pw 2')).toEqual({ text, hint: 'hint 2', label: 'Bank' });
		expect((await read('pw')).text).toBeNull();
		// the next change replaces exactly what the previous one wrote
		const length = payload.length;
		ask.mockResolvedValueOnce({ password: 'pw 3', hint: 'hint 3' });
		await click('Change password');
		expect(editor.setSelection).toHaveBeenLastCalledWith(start, { line: 0, ch: length });
		expect(await read('pw 3')).toEqual({ text, hint: 'hint 3', label: 'Bank' });

		click('Save');
		await vi.waitFor(() => expect(replaceSelection).toHaveBeenCalledTimes(3));
		expect(await read('pw 3')).toEqual({ text: 'unsaved edit', hint: 'hint 3', label: 'Work bank' });
	});

	it.each([
		['new', 'ordinary hint', 'Password changed', 1],
		['pw', 'new hint', 'Hint changed', 1],
		['pw', '', 'Hint changed', 1],
		['new', 'new hint', 'Password & hint changed', 1],
		['pw', 'ordinary hint', 'Nothing was changed', 0],
	])('says what changed: password %j, hint %j', async (password, hint, message, writes) => {
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		vi.spyOn(PluginPasswordModal.prototype, 'openAsync').mockResolvedValueOnce({ password, hint });
		await click('Change password');
		expect(vi.mocked(Notice).mock.calls).toEqual([[message]]);
		expect(replaceSelection).toHaveBeenCalledTimes(writes);
	});

	it('keeps the old password when changing it fails', async () => {
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		vi.spyOn(PluginPasswordModal.prototype, 'openAsync').mockResolvedValueOnce({ password: 'new', hint: '' });
		vi.spyOn(CryptoHelperFactory.BuildDefault(), 'encryptToBase64').mockRejectedValueOnce(new Error('unavailable'));
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await click('Change password');
		expect(Notice).toHaveBeenCalledWith('Password wasn\'t changed');
		expect(replaceSelection).not.toHaveBeenCalled();
		expect(ui.closed).toBe(0);
	});

	it('keeps decrypt-in-place available from the editor', async () => {
		void actions.decryptSelection(editor, encrypted, 'pw', start, end);
		await vi.waitFor(() => expect(ui.modal).not.toBeNull());
		const popup = ui.modal!;
		click('Decrypt in-place');
		click('Cancel');
		expect(popup.decryptInPlace).toBe(false);
		expect(ui.closed).toBe(1);

		ui.buttons = ui.buttons.filter(button => button.label !== 'Yes');
		click('Decrypt in-place');
		expect(replaceSelection).not.toHaveBeenCalled();
		click('Yes');
		await ui.closeResult;

		expect(replaceSelection).toHaveBeenCalledWith(text);
		expect(popup.decryptInPlace).toBe(true);
	});
});
