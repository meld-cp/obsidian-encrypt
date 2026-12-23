import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TFile } from 'obsidian';
import type { Editor, EditorPosition } from 'obsidian';
import type MeldEncrypt from '../../../src/main.ts';
import PasswordModal from '../../../src/features/feature-inplace-encrypt/PasswordModal.ts';
import PluginPasswordModal from '../../../src/PluginPasswordModal.ts';
import DecryptModal from '../../../src/features/feature-inplace-encrypt/DecryptModal.ts';
import FeatureInplaceEncrypt from '../../../src/features/feature-inplace-encrypt/FeatureInplaceEncrypt.ts';
import type { Decryptable } from '../../../src/features/feature-inplace-encrypt/Decryptable.ts';
import { FeatureInplaceTextAnalysis } from '../../../src/features/feature-inplace-encrypt/featureInplaceTextAnalysis.ts';
import { CryptoHelperFactory } from '../../../src/services/CryptoHelperFactory.ts';

vi.mock('obsidian', () => ({
	Notice: vi.fn(),
	MarkdownView: class {},
	Modal: class { titleEl = { setText() {} }; open() {} },
	Setting: class {},
	TextComponent: class {},
	Platform: {},
	TFile: class {},
	normalizePath: (path: string) => path,
}));

type InlineActions = {
	processInsertCommand(checking: boolean, editor: Editor): boolean;
	renderEncryptFenceBlock(source: string, el: HTMLElement, ctx: unknown): void;
	handleEncryptFencePlaintextClick(path: string, innerTrimmed: string): Promise<void>;
	getRangeToEncrypt(full: string, start: number, end: number): { start: number; end: number };
	encryptSelection(editor: Editor, value: { text: string; hint: string }, password: string, start: EditorPosition, end: EditorPosition, visible: boolean): Promise<boolean>;
	decryptSelection(editor: Editor, value: Decryptable, password: string, start: EditorPosition, end: EditorPosition): Promise<boolean>;
	showDecryptedResultForPassword(path: string, value: Decryptable, password: string, cipherLine?: string): Promise<boolean>;
};

/** Editor over a plain string. Positions keep the offset in `ch`, which is all the feature relies on. */
class BufferEditor {
	private selection = [0, 0];
	getCursor() { return { line: 0, ch: this.selection[1] }; }
	constructor(public text: string) {}
	getValue() { return this.text; }
	focus() {}
	posToOffset(pos: EditorPosition) { return pos.ch; }
	offsetToPos(ch: number) { return { line: 0, ch }; }
	setSelection(from: EditorPosition, to: EditorPosition) { this.selection = [from.ch, to.ch]; }
	replaceSelection(value: string) {
		this.text = this.text.slice(0, this.selection[0]) + value + this.text.slice(this.selection[1]);
	}
}

const cipherPattern = /🔐[βγ] [^\n]*? 🔐/;
const at = (ch: number) => ({ line: 0, ch });

describe('spacing around encrypted blocks', () => {
	let actions: InlineActions;
	let dialog: DecryptModal | undefined;
	let cipher: string;
	let file: string;
	let activeFile: { path: string } | null;

	beforeEach(async () => {
		dialog = undefined;
		activeFile = null;
		vi.spyOn(DecryptModal.prototype, 'open').mockImplementation(function (this: DecryptModal) { dialog = this; });
		cipher = `🔐γ ${await CryptoHelperFactory.BuildDefault().encryptToBase64('secret', 'pw')} 🔐`;
		const note = new TFile();
		const feature = new FeatureInplaceEncrypt();
		feature.pluginSettings = { rememberPassword: false, confirmPassword: false } as FeatureInplaceEncrypt['pluginSettings'];
		feature.featureSettings = { showMarkerWhenReadingDefault: true, expandToWholeLines: false, markerSearchLimit: 10000 };
		feature.plugin = { app: {
			vault: {
				getAbstractFileByPath: () => note,
				read: async () => file,
				modify: async (_file: TFile, value: string) => { file = value; },
			},
			workspace: { getActiveFile: () => activeFile, getLeavesOfType: () => [] },
		} } as unknown as MeldEncrypt;
		actions = feature as unknown as InlineActions;
	});

	afterEach(() => { vi.restoreAllMocks(); });

	async function finish(choice: 'save' | 'decryptInPlace', done: Promise<boolean>) {
		await vi.waitFor(() => expect(dialog).toBeDefined());
		dialog![choice] = true;
		dialog!.onClose();
		await done;
	}

	async function inEditor(note: string, choice: 'save' | 'decryptInPlace') {
		const editor = new BufferEditor(note);
		const start = note.indexOf(cipher);
		const value = new FeatureInplaceTextAnalysis(cipher).decryptable!;
		await finish(choice, actions.decryptSelection(editor as unknown as Editor, value, 'pw', at(start), at(start + cipher.length)));
		return editor.text;
	}

	async function inFile(note: string, choice: 'save' | 'decryptInPlace') {
		file = note;
		const value = new FeatureInplaceTextAnalysis(cipher).decryptable!;
		await finish(choice, actions.showDecryptedResultForPassword('note.md', value, 'pw', cipher));
		return file;
	}

	const block = (body: string) => `\`\`\`encrypt\n${body}\n\`\`\``;
	const followers = ['\n\n\n**text** below\nmore', '\n\ntext', '\ntext', '\n\n\n', '\n', ''];

	describe.each([['open editor', inEditor], ['file on disk', inFile]] as const)('%s', (_name, run) => {
		it.each(followers)('keeps what follows the block when saving: %j', async after => {
			const result = await run(`above\n\n${block(cipher)}${after}`, 'save');
			expect(result).not.toContain(cipher);
			expect(result.replace(cipherPattern, 'CIPHER')).toBe(`above\n\n${block('CIPHER')}${after}`);
		});

		it.each(followers)('keeps what follows the block when decrypting in place: %j', async after => {
			expect(await run(`above\n\n${block(cipher)}${after}`, 'decryptInPlace')).toBe(`above\n\nsecret${after}`);
		});

		it('keeps Windows line endings after the block when decrypting in place', async () => {
			const note = `${block(cipher)}\n\n\ntext`.replace(/\n/g, '\r\n');
			expect(await run(note, 'decryptInPlace')).toBe('secret\r\n\r\n\r\ntext');
		});
	});

	it.each(followers)('does not add or remove lines when text is encrypted and then decrypted: %j', async after => {
		const editor = new BufferEditor(`above\nsecret${after}`);
		await actions.encryptSelection(editor as unknown as Editor, { text: 'secret', hint: '' }, 'pw', at(6), at(12), true);
		expect(editor.text.replace(cipherPattern, 'CIPHER')).toBe(`above\nCIPHER${after}`);
		cipher = editor.text.match(cipherPattern)![0];
		expect(await inEditor(editor.text, 'decryptInPlace')).toBe(`above\nsecret${after}`);
	});

	it.each(['[]', 'above\n[]\n\n\nbelow', '[] and more', 'before []', 'before [] after\nnext', '- []\n- other', '> [!note]\n> []\n> other'])('writes selected text inline, also after it is saved, and restores it when decrypted: %j', async layout => {
		const start = layout.indexOf('[]');
		const editor = new BufferEditor(layout.replace('[]', 'secret'));
		await actions.encryptSelection(editor as unknown as Editor, { text: 'secret', hint: '' }, 'pw', at(start), at(start + 6), true);
		expect(editor.text.replace(cipherPattern, '[]')).toBe(layout);

		for (const run of [inEditor, inFile]) {
			cipher = editor.text.match(cipherPattern)![0];
			expect((await run(editor.text, 'save')).replace(cipherPattern, '[]')).toBe(layout);
			dialog = undefined;
			expect(await run(editor.text, 'decryptInPlace')).toBe(layout.replace('[]', 'secret'));
			dialog = undefined;
		}
	});

	it.each([
		['> [!note]\n{> secret\n> more}\n> other', '> [!note]\n> [secret\n> more]\n> other'],
		['- one\n{- secret}\n- three', '- one\n- [secret]\n- three'],
		['- one\n{\t- secret}\n- three', '- one\n\t- [secret]\n- three'],
		['1. one\n{2. secret}', '1. one\n2. [secret]'],
		['{- [ ] secret}\n- [x] done', '- [ ] [secret]\n- [x] done'],
		['- one\n{  secret}\n- three', '- one\n  [secret]\n- three'],
		// a whole list or quote is encrypted with its markers
		['text\n\n{- one\n- two}\n\ntext', 'text\n\n[- one\n- two]\n\ntext'],
		['{> quote}\n\ntext', '[> quote]\n\ntext'],
		['one\n{secret}\nthree', 'one\n[secret]\nthree'],
		['one\n{**secret** -5}\nthree', 'one\n[**secret** -5]\nthree'],
		// the line break is not part of the text
		['{secret\n}\ntext', '[secret]\n\ntext'],
	])('encrypts the right part of %j', (input, expected) => {
		const start = input.indexOf('{');
		const end = input.indexOf('}') - 1;
		const full = input.replace(/[{}]/g, '');
		const range = actions.getRangeToEncrypt(full, start, end);
		expect(full.slice(0, range.start) + '[' + full.slice(range.start, range.end) + ']' + full.slice(range.end)).toBe(expected);
	});

	async function encryptTyped(note: string, body: string) {
		let form: PasswordModal | undefined;
		vi.spyOn(PasswordModal.prototype, 'open').mockImplementation(function (this: PasswordModal) { form = this; });
		file = note;
		await actions.handleEncryptFencePlaintextClick('note.md', body.trim());
		Object.assign(form!, { resultConfirmed: true, resultPassword: 'pw', resultHint: '', resultShowInReadingView: true });
		form!.onClose();
		await vi.waitFor(() => expect(file).not.toBe(note));
		cipher = file.match(cipherPattern)![0];
		const value = new FeatureInplaceTextAnalysis(cipher).decryptable!;
		return { note: file.replace(cipherPattern, 'CIPHER'), text: await CryptoHelperFactory.BuildFromDecryptableOrThrow(value).decryptFromBase64(value.base64CipherText, 'pw') };
	}

	it.each([
		['````', 'a\n```js\ncode\n```\nb'],
		['`````', '````\nx\n````'],
		['~~~', 'a\n```js\ncode\n```'],
	])('encrypts and decrypts a whole block typed with %s', async (fence, body) => {
		const result = await encryptTyped(`above\n\n${fence}encrypt\n${body}\n${fence}\n\n\nbelow`, body);
		expect(result).toEqual({ note: `above\n\n${block('CIPHER')}\n\n\nbelow`, text: body });
		expect(await inFile(`above\n\n${fence}encrypt\n${cipher}\n${fence}\n\n\nbelow`, 'decryptInPlace')).toBe(`above\n\n${body}\n\n\nbelow`);
	});

	it('ignores an example of an encrypt block inside another code block', async () => {
		const example = '````md\n```encrypt\nsecret\n```\n````\n\n';
		const result = await encryptTyped(`${example}${block('secret')}`, 'secret');
		expect(result.note).toBe(`${example}${block('CIPHER')}`);
	});

	it.each(['\n\nsecret\n\n\n', '\nsecret', 'secret\n', '  secret\n\nmore  '])('keeps blank lines and spaces inside a typed block: %j', async body => {
		const result = await encryptTyped(`above\n${block(body)}\n\nbelow`, body);
		expect(result).toEqual({ note: `above\n${block('CIPHER')}\n\nbelow`, text: body });
		expect(await inFile(file, 'decryptInPlace')).toBe(`above\n${body}\n\nbelow`);
	});

	describe('insert encrypted text command', () => {
		async function insert(layout: string, text = 'secret') {
			let form: PasswordModal | undefined;
			vi.spyOn(PasswordModal.prototype, 'open').mockImplementation(function (this: PasswordModal) { form = this; });
			activeFile = { path: 'note.md' };
			const cursor = layout.indexOf('|');
			const editor = new BufferEditor(layout.replace('|', ''));
			editor.setSelection(at(cursor), at(cursor));
			expect(actions.processInsertCommand(true, editor as unknown as Editor)).toBe(true);
			expect(form).toBeUndefined();
			actions.processInsertCommand(false, editor as unknown as Editor);
			await new Promise(resolve => setTimeout(resolve));
			if (form == null) return 'no popup';
			expect(form.showTextToEncrypt).toBe(true);
			const before = editor.text;
			Object.assign(form, { resultConfirmed: true, resultPassword: 'pw', resultHint: '', resultShowInReadingView: true, resultTextToEncrypt: text });
			form.onClose();
			if (text === '') await new Promise(resolve => setTimeout(resolve, 50));
			else await vi.waitFor(() => expect(editor.text).not.toBe(before));
			return editor.text.replace(cipherPattern, 'CIPHER');
		}

		it.each([
			['|', 'CIPHER'],
			['|\nnext', 'CIPHER\nnext'],
			['above\n|\n\nbelow', 'above\nCIPHER\n\nbelow'],
			['code: | end', 'code: CIPHER end'],
			['- one\n- |\n- three', '- one\n- CIPHER\n- three'],
			['a\n```encrypt|\n```\n\nb', `a\n${block('CIPHER')}\n\nb`],
			['a\n```encrypt\n\n|\n```', `a\n${block('CIPHER')}`],
			['```encrypt\nx\n```\n|', '```encrypt\nx\n```\nCIPHER'],
		])('inserts at the cursor or fills the empty block: %j', async (layout, expected) => {
			expect(await insert(layout)).toBe(expected);
		});

		it.each(['```encrypt\ntyp|ed\n```', '```encrypt\ntyped\n```|', 'a 🔐γ AB|CD 🔐 b', '%%🔐β AB|CD 🔐%%'])('does not break into existing encrypted text: %j', async layout => {
			expect(await insert(layout)).toBe('no popup');
		});

		it('works between two encrypted texts on one line', async () => {
			expect(await insert('🔐β AA 🔐 | 🔐β BB 🔐').then(t => t.length)).toBeGreaterThan(20);
		});

		it('does not change the note when no text was entered', async () => {
			expect(await insert('a |', '')).toBe('a ');
		});
	});

	describe('empty block', () => {
		let form: PasswordModal | undefined;

		/** Renders the block starting at `line` and presses its button. */
		async function pressButton(note: string, line: number, lineEnd = line + 1, source = '') {
			form = undefined;
			file = note;
			vi.spyOn(PasswordModal.prototype, 'open').mockImplementation(function (this: PasswordModal) { form = this; });
			const labels: (string | undefined)[] = [];
			let click = (_event: unknown) => {};
			const el = {
				empty() {}, addClass() {},
				createDiv: () => el,
				createEl: (_tag: string, options: { text?: string }) => { labels.push(options.text); return el; },
				onClickEvent: (handler: typeof click) => { click = handler; },
			};
			actions.renderEncryptFenceBlock(source, el as unknown as HTMLElement, {
				sourcePath: 'note.md', getSectionInfo: () => line < 0 ? null : { text: note, lineStart: line, lineEnd },
			});
			expect(labels).toEqual(['Write secret']);
			click({ preventDefault() {} });
			await new Promise(resolve => setTimeout(resolve));
		}

		function submit(text: string) {
			Object.assign(form!, { resultConfirmed: true, resultPassword: 'pw', resultHint: '', resultShowInReadingView: true, resultTextToEncrypt: text });
			form!.onClose();
		}

		it.each(['', '\n', '\n\n\n', '  \n\n'])('writes the popup text encrypted into a block containing %j', async inner => {
			await pressButton(`above\n\`\`\`encrypt\n${inner}\`\`\`\n\n\nbelow`, 1, 5, inner);
			expect(form!.showTextToEncrypt).toBe(true);
			submit('my\n\nsecret');
			await vi.waitFor(() => expect(file.replace(cipherPattern, 'CIPHER')).toBe(`above\n${block('CIPHER')}\n\n\nbelow`));
			expect(file).not.toContain('secret');
			cipher = file.match(cipherPattern)![0];
			expect(await inFile(file, 'decryptInPlace')).toBe('above\nmy\n\nsecret\n\n\nbelow');
		});

		it('fills the block that was clicked when there are several', async () => {
			const empty = '```encrypt\n```';
			await pressButton(`${empty}\n\n${empty}\n\n${empty}`, 3);
			submit('secret');
			await vi.waitFor(() => expect(file.replace(cipherPattern, 'CIPHER')).toBe(`${empty}\n\n${block('CIPHER')}\n\n${empty}`));
		});

		it('does not change the note when no text was entered', async () => {
			const note = '```encrypt\n```';
			await pressButton(note, 0);
			submit('');
			await new Promise(resolve => setTimeout(resolve, 50));
			expect(file).toBe(note);
		});

		it.each([-1, 3])('does not open the popup when the clicked block cannot be found (%i)', async line => {
			await pressButton('```encrypt\n```\n\n> ```encrypt\n> ```', line);
			expect(form).toBeUndefined();
		});
	});

	it.each([
		['before 🔐γ X 🔐 mid ', ' after'], ['> - ', ''], ['```encrypt\n', '\n```'],
	])('replaces labeled text exactly, next to other encrypted text: %j', async (before, after) => {
		const body = cipher.slice(4);
		for (const [open, close] of [['🔐γ ', ''], ['%%🔐γ ', '%%']]) {
			file = `${before}${open}🏷️My bank🏷️💡pet💡${body}${close}${after}`;
			const value = new FeatureInplaceTextAnalysis(`${open}🏷️My bank🏷️💡pet💡${body}${close}`).decryptable!;
			dialog = undefined;
			await finish('decryptInPlace', actions.showDecryptedResultForPassword('note.md', value, 'pw'));
			expect(file).toBe(before.startsWith('`') ? 'secret' : `${before}secret${after}`);
		}
	});

	it.each([['a ', ' b'], ['a\n```encrypt\n', '\n```\nb']])('changes the password on disk, then saves, even if the note changed meanwhile: %j', async (before, after) => {
		vi.spyOn(PluginPasswordModal.prototype, 'openAsync').mockResolvedValue({ password: 'new', hint: 'h' });
		file = before + cipher + after;
		const done = actions.showDecryptedResultForPassword('note.md', new FeatureInplaceTextAnalysis(cipher).decryptable!, 'pw', cipher);
		await vi.waitFor(() => expect(dialog).toBeDefined());
		file = 'synced line\n' + file;
		await dialog!.changePassword!();
		expect(file).not.toContain(cipher);
		file = 'another\n' + file;
		dialog!.text = 'edited';
		await finish('save', done);
		expect(file.replace(cipherPattern, 'CIPHER')).toBe('another\nsynced line\n' + before + 'CIPHER' + after);
		const saved = new FeatureInplaceTextAnalysis(file.match(cipherPattern)![0]).decryptable!;
		expect(saved.hint).toBe('h');
		expect(await CryptoHelperFactory.BuildFromDecryptableOrThrow(saved).decryptFromBase64(saved.base64CipherText, 'new')).toBe('edited');
	});

	it.each(['🔐β ', '%%🔐β '])('replaces only the encrypted part of a line that uses the older marker %s', async prefix => {
		cipher = `${prefix}OLD= ${prefix.startsWith('%%') ? '🔐%%' : '🔐'}`;
		vi.spyOn(CryptoHelperFactory, 'BuildFromDecryptableOrThrow').mockReturnValue({ decryptFromBase64: async () => 'secret' } as never);
		file = `before ${cipher} after`;
		await finish('decryptInPlace', actions.showDecryptedResultForPassword('note.md', new FeatureInplaceTextAnalysis(cipher).decryptable!, 'pw'));
		expect(file).toBe('before secret after');
	});
});
