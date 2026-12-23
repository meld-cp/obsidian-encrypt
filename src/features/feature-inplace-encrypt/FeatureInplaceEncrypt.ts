import { Editor, EditorPosition, MarkdownView, MarkdownPostProcessorContext, MarkdownSectionInformation, normalizePath, Notice, TFile } from "obsidian";
import DecryptModal from "./DecryptModal.ts";
import { IMeldEncryptPluginFeature } from "../IMeldEncryptPluginFeature.ts";
import MeldEncrypt from "../../main.ts";
import { IMeldEncryptPluginSettings } from "../../settings/MeldEncryptPluginSettings.ts";
import { IFeatureInplaceEncryptSettings, MarkerStyle } from "./IFeatureInplaceEncryptSettings.ts";
import PasswordModal from "./PasswordModal.ts";
import PluginPasswordModal from '../../PluginPasswordModal.ts';
import { UiHelper } from "../../services/UiHelper.ts";
import { PasswordAndHint, SessionPasswordService } from "../../services/SessionPasswordService.ts";
import { CryptoHelperFactory } from "../../services/CryptoHelperFactory.ts";
import { Decryptable } from "./Decryptable.ts";
import { EncryptFence, findEncryptFences, getFenceStart } from './EncryptFences.ts';
import { encryptedMarkerExtension } from './EncryptedMarkerExtension.ts';
import { applyMarkerStyle, createEncryptedMarker, replaceEncryptedText } from './EncryptedMarker.ts';
import { getInlineHintError, getInlineLabelError } from './InlineHintValidation.ts';
import { FeatureInplaceTextAnalysis } from "./featureInplaceTextAnalysis.ts";
import { ENCRYPTED_ICON, MELD_ENCRYPT_FENCE_LANG, MELD_ENCRYPT_FENCE_LANG_LEGACY, _HINT, _LABEL, _PREFIXES, _PREFIX_ENCODE_DEFAULT, _PREFIX_ENCODE_DEFAULT_VISIBLE, _SUFFIXES, _SUFFIX_NO_COMMENT, _SUFFIX_WITH_COMMENT } from "./FeatureInplaceConstants.ts";

type EditorCipherContext = { editor: Editor; innerStart: EditorPosition; innerEnd: EditorPosition };

/** Encrypted text whose decrypted text is open in the popup. `editorContext` is null when the note is not being edited. */
type OpenCipher = { decryptable: Decryptable; password: string; editorContext: EditorCipherContext | null; cipherLine?: string };

enum EncryptOrDecryptMode{
	Encrypt = 'encrypt',
	Decrypt = 'decrypt'
}

export default class FeatureInplaceEncrypt implements IMeldEncryptPluginFeature{
	plugin:MeldEncrypt;
	pluginSettings: IMeldEncryptPluginSettings;
	featureSettings:IFeatureInplaceEncryptSettings;

	async onload(plugin:MeldEncrypt, settings:IMeldEncryptPluginSettings) {
		this.plugin = plugin;
		this.pluginSettings = settings;
		this.featureSettings = settings.featureInplaceEncrypt;

		this.updateMarkerStyle();
		this.plugin.registerEvent(this.plugin.app.workspace.on('window-open', window => this.updateMarkerStyle(window.doc.body)));

		this.plugin.registerMarkdownPostProcessor(
			(el,ctx) => this.processEncryptedCodeBlockProcessor(el, ctx)
		);

		this.plugin.registerEditorExtension(encryptedMarkerExtension((path, encryptedText) => {
			const decryptable = new FeatureInplaceTextAnalysis(encryptedText).decryptable;
			this.runModalAction(() => this.handleReadingIndicatorClick(path, decryptable, encryptedText));
		}));

		const renderEncryptFence = (source: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) =>
			this.renderEncryptFenceBlock(source, el, ctx);
		this.plugin.registerMarkdownCodeBlockProcessor(MELD_ENCRYPT_FENCE_LANG, renderEncryptFence);
		this.plugin.registerMarkdownCodeBlockProcessor(MELD_ENCRYPT_FENCE_LANG_LEGACY, renderEncryptFence);

		plugin.addCommand({
			id: 'in-place-encrypt',
			name: 'Encrypt selection',
			icon: 'lock-keyhole',
			editorCheckCallback: (checking, editor, view) => this.processEncryptCommand( checking, editor )
		});

		plugin.addCommand({
			id: 'in-place-decrypt',
			name: 'Decrypt',
			icon: 'lock-keyhole-open',
			editorCheckCallback: (checking, editor, view) => this.processDecryptCommand( checking, editor )
		});

		plugin.addCommand({
			id: 'in-place-insert-encrypted',
			name: 'Insert encrypted text',
			icon: 'lock-keyhole',
			editorCheckCallback: (checking, editor, view) => this.processInsertCommand( checking, editor )
		});

		this.plugin.addRibbonIcon(
			'lock-keyhole',
			'Encrypt selection',
			(_) => {
				const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
				if (activeView == null ){
					return;
				}
				return this.processEncryptCommand(false, activeView.editor);
			}
		);

		this.plugin.addRibbonIcon(
			'lock-keyhole-open',
			'Decrypt at Cursor',
			(_) => {
				const activeView = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
				if (activeView == null ){
					return;
				}
				return this.processDecryptCommand(false, activeView.editor);
			}
		);

		// Only needed when the plugin is enabled or updated while notes are already open
		if (plugin.app.workspace.layoutReady) {
			this.runModalAction(() => this.redrawOpenNotes());
		}

	}

	/**
	 * Obsidian keeps callouts and tables it has already drawn in live preview when a plugin is enabled or updated.
	 * Opening the note again in the same tab draws them again.
	 */
	private async redrawOpenNotes(): Promise<void> {
		for (const leaf of this.plugin.app.workspace.getLeavesOfType('markdown')) {
			const view = leaf.view;
			if (!(view instanceof MarkdownView) || view.getMode() !== 'source' || !view.editor.getValue().includes(ENCRYPTED_ICON)) {
				continue;
			}
			const hadFocus = view.editor.hasFocus();
			const state = leaf.getViewState();
			const position: unknown = leaf.getEphemeralState();
			await leaf.setViewState({ type: 'empty' });
			await leaf.setViewState(state, position);
			if (hadFocus && leaf.view instanceof MarkdownView) {
				leaf.view.editor.focus();
			}
		}
	}

	onunload(){
		this.getWindowBodies().forEach(body => applyMarkerStyle(body));
	}

	/** Main window and any pop-out windows. */
	private getWindowBodies(): Set<HTMLElement> {
		const workspace = this.plugin.app.workspace;
		const bodies = new Set([workspace.containerEl.ownerDocument.body]);
		workspace.iterateAllLeaves(leaf => { bodies.add(leaf.view.containerEl.ownerDocument.body); });
		return bodies;
	}

	private updateMarkerStyle(...newBodies: HTMLElement[]): void {
		const { markerStyle, markerNamesInCaps } = this.featureSettings;
		[...this.getWindowBodies(), ...newBodies].forEach(body => applyMarkerStyle(body, markerStyle, markerNamesInCaps));
	}

	private processEncryptedCodeBlockProcessor(el: HTMLElement, ctx: MarkdownPostProcessorContext){
		replaceEncryptedText(el, (marker, encryptedText) => {
			marker.onClickEvent(() => {
				const decryptable = new FeatureInplaceTextAnalysis(encryptedText).decryptable;
				this.runModalAction(async () => this.handleReadingIndicatorClick(
					ctx.sourcePath,
					decryptable && await this.findSourceDecryptable(ctx.sourcePath, decryptable)
				));
			});
		});
	}

	/** The encrypted text as written in the note. Rendering drops formatting characters from labels and hints. */
	private async findSourceDecryptable(path: string, decryptable: Decryptable): Promise<Decryptable> {
		const file = this.plugin.app.vault.getAbstractFileByPath(path);
		const sources = this.plugin.app.workspace.getLeavesOfType('markdown')
			.map(leaf => leaf.view)
			.filter(view => view instanceof MarkdownView && view.file?.path === path && view.getMode() === 'source')
			.map(view => (view as MarkdownView).editor.getValue());
		if (file instanceof TFile) {
			sources.push(await this.plugin.app.vault.read(file));
		}
		// "==" at the end may have been taken for highlighting
		const base64CipherText = decryptable.base64CipherText.replace(/=+$/, '');
		for (const source of sources) {
			const range = this.resolveCipherInnerOffsets(source, { ...decryptable, base64CipherText });
			const original = range && new FeatureInplaceTextAnalysis(source.slice(range.lo, range.hi)).decryptable;
			if (original) {
				return original;
			}
		}
		return decryptable;
	}

	private renderEncryptFenceBlock(
		source: string,
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext
	): void {
		el.empty();
		el.addClass('meld-encrypt-skip-marker-replace');
		const innerTrim = source.trim();
		const analysis = new FeatureInplaceTextAnalysis(innerTrim);
		const path = ctx.sourcePath;

		if (innerTrim.length === 0) {
			const actions = el.createDiv({ cls: 'meld-encrypt-fenced-actions' });
			const btn = actions.createEl('button', { text: 'Write secret', cls: 'mod-cta meld-encrypt-fenced-encrypt-btn' });
			btn.onClickEvent((ev) => {
				ev.preventDefault();
				void this.handleEmptyEncryptFenceClick(path, ctx.getSectionInfo(el));
			});
			return;
		}

		if (analysis.canDecrypt && analysis.decryptable != null) {
			el.toggleClass('meld-encrypt-fence-hidden', !analysis.decryptable.showInReadingView);
			const decryptable = analysis.decryptable;
			const marker = createEncryptedMarker(innerTrim);
			marker.onClickEvent((ev) => {
				ev.preventDefault();
				void this.handleReadingIndicatorClick(path, decryptable, innerTrim);
			});
			el.createDiv({ cls: 'meld-encrypt-fenced-marker' }).append(marker);
			return;
		}

		if (analysis.canEncrypt && innerTrim.length > 0) {
			const details = el.createEl('details', { cls: 'meld-encrypt-fenced-details' });
			details.createEl('summary', { cls: 'meld-encrypt-fenced-summary', text: 'Set for Encryption' });
			const body = details.createDiv({ cls: 'meld-encrypt-fenced-body' });
			body.createEl('pre', { cls: 'meld-encrypt-fenced-cipher', text: source.replace(/\r\n/g, '\n') });
			const actions = el.createDiv({ cls: 'meld-encrypt-fenced-actions' });
			const btn = actions.createEl('button', { text: 'Encrypt', cls: 'mod-cta meld-encrypt-fenced-encrypt-btn' });
			btn.onClickEvent((ev) => {
				ev.preventDefault();
				void this.handleEncryptFencePlaintextClick(path, innerTrim);
			});
			return;
		}

		el.createEl('pre', { text: source });
	}

	/**
	 * Leave out the line break at the end of a selection, and the list or quote marker at the start of it when
	 * neighbouring lines belong to the same list, quote or callout, so the encrypted text stays inside.
	 */
	private getRangeToEncrypt(full: string, start: number, end: number): { start: number; end: number } {
		const selected = full.slice(start, end);
		if (selected.trim().length > 0) {
			end -= this.getTrailingLineBreak(full, start, end).length;
		}
		if (start > 0 && full.charAt(start - 1) !== '\n') {
			return { start, end };
		}
		const marker = /^(?:[ \t]*(?:>|[-*+][ \t]|\d+[.)][ \t]))+[ \t]*(?:\[[^\]\n]\][ \t]+)?|^[ \t]+/;
		const prefix = full.slice(start, end).match(marker)?.[0];
		const lineBefore = full.slice(0, Math.max(start - 1, 0)).split('\n').pop() ?? '';
		const lineAfter = full.slice(end).split('\n')[1] ?? '';
		if (prefix == null || !(marker.test(lineBefore) || marker.test(lineAfter))) {
			return { start, end };
		}
		return { start: start + prefix.length, end };
	}

	/** Text to put in place of full[start, end): the encrypted text itself, or a block if that range is already one. */
	private wrapSelectionEncryptedBlock(encodedPayload: string, full: string, start: number, end: number): string {
		const lineBreak = this.getTrailingLineBreak(full, start, end);
		const isBlock = findEncryptFences(full).some(fence =>
			getFenceStart(full, fence) === start
			&& (end === fence.end || end === fence.end - this.getTrailingLineBreak(full, fence.start, fence.end).length)
		);
		if (!isBlock) {
			return encodedPayload + lineBreak;
		}
		return (
			'```'
			+ MELD_ENCRYPT_FENCE_LANG
			+ '\n'
			+ encodedPayload
			+ '\n'
			+ '```'
			+ ( lineBreak.length > 0 ? '\n' : '' )
		);
	}

	/** Line break at the end of full[start, end), which has to survive when that range is replaced. */
	private getTrailingLineBreak(full: string, start: number, end: number): string {
		return full.slice(start, end).match(/\r?\n$/)?.[0] ?? '';
	}

	/** Match fence body across \\r\\n vs \\n and outer trim (preview vs editor). */
	private normalizeEncryptFenceInner(s: string): string {
		return s.replace(/\r\n/g, '\n').trim();
	}

	private getLineNumber(full: string, offset: number): number {
		return full.slice(0, offset).split('\n').length - 1;
	}

	/** Block whose text matches the one shown in the preview. If several do, the one closest to `line`. */
	private findPlainEncryptFenceBlockRange(full: string, innerTrimmed: string, line = 0): { blockStart: number; blockEnd: number; plainInner: string } | null {
		const target = this.normalizeEncryptFenceInner(innerTrimmed);
		const distance = (f: EncryptFence) => Math.abs(this.getLineNumber(full, f.start) - line);
		const fence = findEncryptFences(full)
			.filter(f => this.normalizeEncryptFenceInner(f.inner) === target)
			.sort((a, b) => distance(a) - distance(b))[0];
		return fence != null ? { blockStart: fence.start, blockEnd: fence.end, plainInner: fence.inner } : null;
	}

	/**
	 * Prefer any open Markdown editor buffer for this file (unsaved text matches preview).
	 * Same encrypt path as "Encrypt selection": {@link encryptSelection}.
	 */
	private findPlainEncryptFenceInOpenEditors(
		path: string,
		innerTrimmed: string,
		line?: number
	): { editor: Editor; blockStart: EditorPosition; blockEnd: EditorPosition; plainInner: string } | null {
		const targetPath = normalizePath(path);
		const leaves = this.plugin.app.workspace.getLeavesOfType('markdown');
		for (const leaf of leaves) {
			const view = leaf.view;
			if (!(view instanceof MarkdownView) || !view.file || normalizePath(view.file.path) !== targetPath) {
				continue;
			}
			if (view.getMode() !== 'source') {
				continue; // changes to the hidden editor of a reading view are not saved
			}
			const editor = view.editor;
			const range = this.findPlainEncryptFenceBlockRange(editor.getValue(), innerTrimmed, line);
			if (range != null) {
				return {
					editor,
					blockStart: editor.offsetToPos(range.blockStart),
					blockEnd: editor.offsetToPos(range.blockEnd),
					plainInner: range.plainInner,
				};
			}
		}
		return null;
	}

	/** Ask for the text in the popup, so that it is only ever written to the note encrypted. */
	private async handleEmptyEncryptFenceClick(path: string, section: MarkdownSectionInformation | null): Promise<void> {
		// Make sure the clicked block can be found again before anything is typed
		const lines = section == null ? [] : findEncryptFences(section.text)
			.filter(f => f.inner.trim().length === 0)
			.map(f => this.getLineNumber(section.text, f.start))
			.filter(line => line >= section.lineStart && line <= section.lineEnd);
		if (lines.length !== 1) {
			new Notice('Could not find this block in the note. Blocks inside a list, quote or callout are not supported.');
			return;
		}
		await this.handleEncryptFencePlaintextClick(path, '', lines[0]);
	}

	/** `emptyBlockLine`: line of the block when it is empty and the popup has to ask for the text. */
	private async handleEncryptFencePlaintextClick(path: string, innerTrimmed: string, emptyBlockLine?: number): Promise<void> {
		const file = this.plugin.app.vault.getAbstractFileByPath(path);
		if (!(file instanceof TFile)) {
			new Notice('Could not open this note file.');
			return;
		}

		const editorHit = this.findPlainEncryptFenceInOpenEditors(path, innerTrimmed, emptyBlockLine);

		let defaultPassword = '';
		let defaultHint = '';
		if (this.pluginSettings.rememberPassword) {
			const guess = await SessionPasswordService.getByPathAsync(path);
			defaultPassword = guess.password;
			defaultHint = guess.hint;
		}

		const confirmPassword = this.pluginSettings.confirmPassword;
		const pwModal = new PasswordModal(
			this.plugin.app,
			true,
			confirmPassword,
			this.featureSettings.showMarkerWhenReadingDefault,
			defaultPassword,
			defaultHint,
			/*showTextToEncrypt*/ emptyBlockLine != null
		);

		pwModal.onClose = () => this.runModalAction(async () => {
			if (!pwModal.resultConfirmed) {
				return;
			}
			const typedText = pwModal.resultTextToEncrypt ?? '';
			if (emptyBlockLine != null && typedText.length === 0) {
				new Notice('No text was entered, so nothing was encrypted.');
				return;
			}
			const pw = pwModal.resultPassword ?? '';
			const hint = pwModal.resultHint;
			const showReading =
				pwModal.resultShowInReadingView ?? this.featureSettings.showMarkerWhenReadingDefault;

			if (editorHit != null) {
				const encryptable = new Encryptable();
				encryptable.text = emptyBlockLine != null ? typedText : editorHit.plainInner.replace(/\r\n/g, '\n');
				encryptable.hint = hint;
				encryptable.label = pwModal.resultLabel;
				const encrypted = await this.encryptSelection(
					editorHit.editor,
					encryptable,
					pw,
					editorHit.blockStart,
					editorHit.blockEnd,
					showReading
				);
				if (encrypted) SessionPasswordService.putByPath({ password: pw, hint }, path);
				return;
			}

			const full = await this.plugin.app.vault.read(file);
			const range = this.findPlainEncryptFenceBlockRange(full, innerTrimmed, emptyBlockLine);
			if (range == null) {
				new Notice(
					'Could not find this ```encrypt``` block on disk. Save the note (Ctrl+S), or open it in Edit / Live Preview so the block is in the editor, then try again.'
				);
				return;
			}
			const crypto = CryptoHelperFactory.BuildDefault();
			const encodedText = this.encodeEncryption(
				await crypto.encryptToBase64(emptyBlockLine != null ? typedText : range.plainInner.replace(/\r\n/g, '\n'), pw),
				hint,
				showReading,
				pwModal.resultLabel
			);
			const latest = await this.plugin.app.vault.read(file);
			const rangeAgain = this.findPlainEncryptFenceBlockRange(latest, innerTrimmed, emptyBlockLine);
			if (rangeAgain == null) {
				new Notice('Could not find this ```encrypt``` block (file changed). Save and try again.');
				return;
			}
			const wrapped = this.wrapSelectionEncryptedBlock(encodedText, latest, rangeAgain.blockStart, rangeAgain.blockEnd);
			const newContent =
				latest.slice(0, rangeAgain.blockStart) + wrapped + latest.slice(rangeAgain.blockEnd);
			await this.plugin.app.vault.modify(file, newContent);
			SessionPasswordService.putByPath({ password: pw, hint }, path);
		});
		pwModal.open();
	}

	/** Locate cipher in raw markdown: exact line, then full line containing base64 (spacing / line endings). */
	private resolveCipherInnerOffsets(
		full: string,
		decryptable: Decryptable,
		cipherLine?: string
	): { lo: number; hi: number } | null {
		if (cipherLine != null && cipherLine.length > 0) {
			const i = full.indexOf(cipherLine);
			if (i >= 0) {
				return { lo: i, hi: i + cipherLine.length };
			}
		}
		// The cipher text is unique, so it is enough to find it and take the markers around it on the same line
		const i = full.indexOf(decryptable.base64CipherText);
		if (i < 0) {
			return null;
		}
		const lineStart = i === 0 ? 0 : full.lastIndexOf('\n', i - 1) + 1;
		const lineEndIdx = full.indexOf('\n', i);
		const lineEnd = lineEndIdx < 0 ? full.length : lineEndIdx;
		const open = full.lastIndexOf(ENCRYPTED_ICON, i);
		const close = full.indexOf(ENCRYPTED_ICON, i);
		if (open < lineStart || close < 0 || close >= lineEnd) {
			return { lo: lineStart, hi: lineEnd };
		}
		const end = close + ENCRYPTED_ICON.length;
		const isHidden = open - 2 >= lineStart && full.startsWith('%%', open - 2) && full.startsWith('%%', end);
		return isHidden ? { lo: open - 2, hi: end + 2 } : { lo: open, hi: end };
	}

	/** Widen the encrypted text's range to the `encrypt` block around it, if there is one. */
	private resolveDecryptFenceReplaceOffsets(
		full: string,
		innerLo: number,
		innerHi: number
	): { start: number; end: number } {
		const fence = findEncryptFences(full).find(
			f => innerLo < f.innerStart + f.inner.length && innerHi > f.innerStart
		);
		if (fence == null) {
			return { start: innerLo, end: innerHi };
		}
		return { start: getFenceStart(full, fence), end: fence.end };
	}

	private expandMeldEncryptedFenceIfAny(
		editor: Editor,
		innerStart: EditorPosition,
		innerEnd: EditorPosition
	): { start: EditorPosition; end: EditorPosition } {
		const full = editor.getValue();
		const a = editor.posToOffset(innerStart);
		const b = editor.posToOffset(innerEnd);
		const span = this.resolveDecryptFenceReplaceOffsets(full, a, b);
		return {
			start: editor.offsetToPos(span.start),
			end: editor.offsetToPos(span.end),
		};
	}

	private async handleReadingIndicatorClick( path: string, decryptable?:Decryptable, cipherLine?: string ){
		if (decryptable == null){
			new Notice('❌ Decryption failed!');
			return;
		}

		if ( await this.showDecryptedTextIfPasswordKnown( path, decryptable, cipherLine ) ){
			return;
		}

		const pw = await this.fetchPasswordFromUser( decryptable.hint );

		if ( pw == null ){
			return;
		}

		// Remember the password before the popup opens, because it can be changed there
		const remember = () => SessionPasswordService.putByPath({ password: pw, hint: decryptable.hint }, path);
		if ( !await this.showDecryptedResultForPassword( path, decryptable, pw, cipherLine, remember ) ){
			new Notice('❌ Decryption failed!');
		}

	}

	private resolveEditorCipherRange(
		path: string,
		decryptable: Decryptable,
		cipherLine?: string
	): EditorCipherContext | null {
		const targetPath = normalizePath(path);
		const leaves = this.plugin.app.workspace.getLeavesOfType('markdown');
		for (const leaf of leaves) {
			const view = leaf.view;
			if (!(view instanceof MarkdownView) || !view.file || normalizePath(view.file.path) !== targetPath) {
				continue;
			}
			if (view.getMode() !== 'source') {
				continue; // changes to the hidden editor of a reading view are not saved
			}
			const editor = view.editor;
			const inner = this.resolveCipherInnerOffsets(editor.getValue(), decryptable, cipherLine);
			if (inner == null) {
				continue;
			}
			return {
				editor,
				innerStart: editor.offsetToPos(inner.lo),
				innerEnd: editor.offsetToPos(inner.hi),
			};
		}
		return null;
	}

	private async resolveVaultDecryptReplaceRange(
		path: string,
		decryptable: Decryptable,
		cipherLine?: string
	): Promise<{ file: TFile; full: string; start: number; end: number } | null> {
		const af = this.plugin.app.vault.getAbstractFileByPath(path);
		if (!(af instanceof TFile)) {
			return null;
		}
		const full = await this.plugin.app.vault.read(af);
		const inner = this.resolveCipherInnerOffsets(full, decryptable, cipherLine);
		if (inner == null) {
			return null;
		}
		const span = this.resolveDecryptFenceReplaceOffsets(full, inner.lo, inner.hi);
		return { file: af, full, start: span.start, end: span.end };
	}

	/** Put text in the place of the encrypted text, in the open editor or else on disk. Returns false if it wasn't found. */
	private async replaceCipher(path: string | null, cipher: OpenCipher, text: string, isEncrypted: boolean): Promise<boolean> {
		const getInsertion = (full: string, start: number, end: number) => isEncrypted
			? this.wrapSelectionEncryptedBlock(text, full, start, end)
			: text + this.getTrailingLineBreak(full, start, end);

		if (cipher.editorContext != null) {
			const { editor, innerStart, innerEnd } = cipher.editorContext;
			const range = this.expandMeldEncryptedFenceIfAny(editor, innerStart, innerEnd);
			const start = editor.posToOffset(range.start);
			const insertion = getInsertion(editor.getValue(), start, editor.posToOffset(range.end));
			editor.setSelection(range.start, range.end);
			editor.replaceSelection(insertion);
			const newStart = start + insertion.indexOf(text);
			cipher.editorContext = {
				editor,
				innerStart: editor.offsetToPos(newStart),
				innerEnd: editor.offsetToPos(newStart + text.length),
			};
			return true;
		}

		// Look it up again each time, because the note can change while the popup is open
		const range = path == null ? null : await this.resolveVaultDecryptReplaceRange(path, cipher.decryptable, cipher.cipherLine);
		if (range == null) {
			new Notice('Could not update the note (cipher text not found on disk).');
			return false;
		}
		const { file, full, start, end } = range;
		await this.plugin.app.vault.modify(file, full.slice(0, start) + getInsertion(full, start, end) + full.slice(end));
		return true;
	}

	/** Encrypt text and put it in the place of the encrypted text. */
	private async reencryptCipher(
		path: string | null,
		cipher: OpenCipher,
		text: string,
		label: string | undefined,
		{ password, hint }: PasswordAndHint
	): Promise<boolean> {
		const markerError = getInlineHintError(hint) ?? getInlineLabelError(label);
		if (markerError) {
			new Notice(markerError);
			return false;
		}
		const { showInReadingView } = cipher.decryptable;
		const base64CipherText = await CryptoHelperFactory.BuildDefault().encryptToBase64(text, password);
		const encodedText = this.encodeEncryption(base64CipherText, hint, showInReadingView, label);
		if (!await this.replaceCipher(path, cipher, encodedText, true)) {
			return false;
		}
		cipher.decryptable = { ...cipher.decryptable, base64CipherText, hint, label };
		cipher.password = password;
		cipher.cipherLine = undefined;
		return true;
	}

	/** Same Decrypt modal as the editor command (Save / Copy / Decrypt in-place); prefers live editor, else vault. */
	private async presentDecryptModal(path: string | null, decryptedText: string, cipher: OpenCipher): Promise<boolean> {
		return new Promise<boolean>((resolve) => {
			const decryptModal = new DecryptModal(this.plugin.app, '🔓', decryptedText, cipher.decryptable.label);
			let passwordChange = Promise.resolve();

			const applyNewPassword = async (newPassword: PasswordAndHint): Promise<void> => {
				try {
					// The text and label as last saved. Edits in the popup are only written by its Save button.
					if (await this.reencryptCipher(path, cipher, decryptedText, cipher.decryptable.label, newPassword)) {
						if (path != null) SessionPasswordService.putByPath(newPassword, path);
						new Notice('Password changed');
					}
				} catch (error) {
					console.error('Failed to change password', error);
					new Notice('Password wasn\'t changed');
				}
			};
			decryptModal.changePassword = async () => {
				const newPassword = await new PluginPasswordModal(
					this.plugin.app,
					'Change password',
					/*isEncrypting*/ true,
					/*confirmPassword*/ true,
					{ password: cipher.password, hint: cipher.decryptable.hint ?? '' },
					SessionPasswordService.getLevel() === SessionPasswordService.LevelKeychain
						? SessionPasswordService.keychainPasswordChangeExplanation : undefined,
					getInlineHintError,
					'Confirm'
				).openAsync().catch(() => null);
				if (newPassword == null) return;
				passwordChange = applyNewPassword(newPassword);
				await passwordChange;
			};

			const applyResult = async (): Promise<void> => {
				if (!decryptModal.decryptInPlace && !decryptModal.save) {
					return;
				}
				await passwordChange;
				cipher.editorContext?.editor.focus();
				if (decryptModal.decryptInPlace) {
					await this.replaceCipher(path, cipher, decryptModal.text, false);
				} else {
					await this.reencryptCipher(path, cipher, decryptModal.text, decryptModal.label, {
						password: cipher.password,
						hint: cipher.decryptable.hint ?? '',
					});
				}
			};
			decryptModal.onClose = () => this.runModalAction(async () => {
				try {
					await applyResult();
				} finally {
					resolve(true);
				}
			});
			decryptModal.open();
		});
	}

	private async openDecryptModalForInPlaceEditor(
		editor: Editor,
		decryptable: Decryptable,
		password: string,
		selectionStart: EditorPosition,
		selectionEnd: EditorPosition,
		decryptedText: string
	): Promise<boolean> {
		const active = this.plugin.app.workspace.getActiveFile();
		return this.presentDecryptModal(active?.path ?? null, decryptedText, {
			decryptable,
			password,
			editorContext: { editor, innerStart: selectionStart, innerEnd: selectionEnd },
		});
	}
	
	private async showDecryptedResultForPassword(
		vaultPath: string,
		decryptable: Decryptable,
		pw: string,
		cipherLine?: string,
		onDecrypted?: () => void
	): Promise<boolean> {
		const crypto =  CryptoHelperFactory.BuildFromDecryptableOrThrow( decryptable );

		const decryptedText = await crypto.decryptFromBase64( decryptable.base64CipherText, pw );

		if (decryptedText === null) {
			return false;
		}

		const editorContext = this.resolveEditorCipherRange(vaultPath, decryptable, cipherLine);
		onDecrypted?.();
		return this.presentDecryptModal(vaultPath, decryptedText, { decryptable, password: pw, editorContext, cipherLine });
	}

	private async fetchPasswordFromUser( hint:string ): Promise<string|null|undefined> {
		// fetch password
		return new Promise<string|null|undefined>( (resolve) => {
			const pwModal = new PasswordModal(
				this.plugin.app,
				/*isEncrypting*/ false,
				/*confirmPassword*/ false,
				/*defaultShowInReadingView*/ this.featureSettings.showMarkerWhenReadingDefault,
				'',
				hint
			);

			pwModal.onClose = () =>{
				resolve( pwModal.resultPassword );
			}

			pwModal.open();


		} );
	}

	private async showDecryptedTextIfPasswordKnown(
		filePath: string,
		decryptable: Decryptable,
		cipherLine?: string
	) : Promise<boolean> {
		const bestGuessPasswordAndHint = await SessionPasswordService.getByPathAsync(filePath);
		return await this.showDecryptedResultForPassword(
			filePath,
			decryptable,
			bestGuessPasswordAndHint.password,
			cipherLine
		);
	}

	public getSettingDefinitions(saveSettingCallback: () => Promise<void>): import("obsidian").SettingDefinitionItem[] {
		return [{
			type: 'group',
			heading: 'In-place encryption',
			items: [
				{
					name: 'Expand selection to whole line?',
					desc: 'Partial selections will get expanded to the whole line.',
					render: row => {
						row.addToggle(toggle => toggle.setValue(this.featureSettings.expandToWholeLines).onChange(async value => {
							this.featureSettings.expandToWholeLines = value;
							await saveSettingCallback();
						}));
					},
				},
				{
					name: 'Search limit for markers',
					desc: 'How far to look for markers when encrypting/decrypting.',
					render: row => {
						row.addText(text => {
							text.setValue(this.featureSettings.markerSearchLimit.toString()).onChange(async value => {
								const num = parseInt(value);
								if (!isNaN(num)) {
									this.featureSettings.markerSearchLimit = num;
									await saveSettingCallback();
								}
							});
							text.inputEl.type = 'number';
							text.inputEl.min = '1000';
							text.inputEl.max = '9999999';
						});
					},
				},
				{
					name: 'By default, show encrypted marker when reading',
					desc: 'When encrypting inline text, should the default be to have a visible marker in reading view?',
					render: row => {
						row.addToggle(toggle => toggle.setValue(this.featureSettings.showMarkerWhenReadingDefault).onChange(async value => {
							this.featureSettings.showMarkerWhenReadingDefault = value;
							await saveSettingCallback();
						}));
					},
				},
				{
					name: 'Encrypted text style',
					desc: 'What encrypted text shows in your notes. The label and password hint only show when they are set.',
					render: row => {
						row.addDropdown(dropdown => dropdown
							.addOption('full', 'Icons and names')
							.addOption('icons', 'Icons only')
							.addOption('names', 'Names only')
							.setValue(this.featureSettings.markerStyle ?? 'full')
							.onChange(async value => {
								this.featureSettings.markerStyle = value as MarkerStyle;
								this.updateMarkerStyle();
								await saveSettingCallback();
							}));
					},
				},
				{
					name: 'Names in all caps',
					desc: 'Show the names as ENCRYPTED, LABEL and PASS-HINT. When off: Encrypted, Label and Pass-Hint.',
					render: row => {
						row.addToggle(toggle => toggle.setValue(this.featureSettings.markerNamesInCaps ?? true).onChange(async value => {
							this.featureSettings.markerNamesInCaps = value;
							this.updateMarkerStyle();
							await saveSettingCallback();
						}));
					},
				},
			],
		}];
	}

	private processEncryptCommand(
		checking: boolean,
		editor: Editor
	): boolean {
		if ( checking && UiHelper.isSettingsModalOpen(this.plugin.app.workspace.containerEl.ownerDocument) ){
			// Settings is open, ensures this command can show up in other
			// plugins which list commands e.g. customizable-sidebar
			return true;
		}

		let startPos = editor.getCursor('from');
		let endPos = editor.getCursor('to');

		const nothingSelected = !editor.somethingSelected();
		if ( nothingSelected){
			if ( this.featureSettings.expandToWholeLines ){
				const startLine = startPos.line;
				startPos = { line: startLine, ch: 0 }; // want the start of the first line

				const endLine = endPos.line;
				const endLineText = editor.getLine(endLine);
				endPos = { line: endLine, ch: endLineText.length }; // want the end of last line
			}else{
				if (!checking){
					new Notice('Please select text to encrypt.');
				}
				return false;
			}
		}

		// check we are not within encrypted text or have selected encrypted text

		const foundStartMarkerPos = this.getClosestPrefixCursorPos( editor, startPos );
		const foundEndMarkerPos = this.getClosestSuffixCursorPos( editor, startPos );

		if ( foundStartMarkerPos != null && foundEndMarkerPos != null && foundStartMarkerPos.line === foundEndMarkerPos.line ){

			// start pos checks
			// check if the start position is within the encrypted text
			if ( startPos.line === foundStartMarkerPos.line && startPos.ch >= foundStartMarkerPos.ch && startPos.ch < foundEndMarkerPos.ch ){
				// the start position is within the encrypted text, so we do not encrypt
				return false;
			}

			// end pos checks
			// check if the end position is within the encrypted text
			if ( endPos.line === foundEndMarkerPos.line && endPos.ch >= foundStartMarkerPos.ch && endPos.ch < foundEndMarkerPos.ch ){
				// the end position is within the encrypted text, so we do not encrypt
				return false;
			}
			
		}
			
		// get selection to encrypt
		const range = this.getRangeToEncrypt(editor.getValue(), editor.posToOffset(startPos), editor.posToOffset(endPos));
		startPos = editor.offsetToPos(range.start);
		endPos = editor.offsetToPos(range.end);
		const selectionText = editor.getRange(startPos, endPos);

		// check have not selected encrypted text or part of it
		if ( selectionText.includes( ENCRYPTED_ICON ) ){
			return false; // do not encrypt within encrypted text
		}
		
		// Encrypt selected text
		if ( selectionText.length === 0 ){
			// prompt to encrypt text
			// selection is empty, prompt for text to encrypt
			return checking || this.promptForTextToEncrypt(
				checking,
				editor,
				startPos
			);
		}

		return this.processSelection(
			checking,
			editor,
			selectionText,
			startPos,
			endPos,
			EncryptOrDecryptMode.Encrypt
		);
	}

	/** Ask for text in the popup and insert it encrypted at the cursor, or in the empty block the cursor is in. */
	private processInsertCommand(
		checking: boolean,
		editor: Editor
	): boolean {
		const pos = editor.getCursor('to');
		if (checking) {
			return this.promptForTextToEncrypt(checking, editor, pos);
		}

		const full = editor.getValue();
		const offset = editor.posToOffset(pos);
		const fence = findEncryptFences(full).find(
			f => offset >= f.start && offset <= f.end - this.getTrailingLineBreak(full, f.start, f.end).length
		);
		if (fence != null && fence.inner.trim().length === 0) {
			return this.promptForTextToEncrypt(checking, editor, editor.offsetToPos(fence.start), editor.offsetToPos(fence.end));
		}

		const lineStart = full.lastIndexOf('\n', offset - 1) + 1;
		const line = full.slice(offset === 0 ? 0 : lineStart).split('\n')[0];
		const inMarker = [...line.matchAll(/(?:%%)?🔐.*?🔐(?:%%)?/gu)].some(marker => {
			const start = lineStart + marker.index;
			return offset > start && offset < start + marker[0].length;
		});
		if (fence != null || inMarker) {
			new Notice('Move out of the encrypted text first.');
			return false;
		}
		return this.promptForTextToEncrypt(checking, editor, pos);
	}

	private processDecryptCommand(
		checking: boolean,
		editor: Editor
	): boolean {

		if ( checking && UiHelper.isSettingsModalOpen(this.plugin.app.workspace.containerEl.ownerDocument) ){
			// Settings is open, ensures this command can show up in other
			// plugins which list commands e.g. customizable-sidebar
			return true;
		}

		let startPos = editor.getCursor('from');
		let endPos = editor.getCursor('to');

		const nothingSelected = !editor.somethingSelected();

		if ( nothingSelected ){
			// nothing selected, first assume user wants to decrypt, expand to start and end markers...
			// but if no markers found then prompt to encrypt text
			const foundStartPos = this.getClosestPrefixCursorPos( editor, startPos );
			const foundEndPos = this.getClosestSuffixCursorPos( editor, startPos );

			if (
				foundStartPos == null
				|| foundEndPos == null
				|| ( startPos.line < foundStartPos.line )
				|| ( endPos.line > foundEndPos.line )
			){
				if( !checking ){
					new Notice('Please select text to decrypt or place Cursor on encrypted text.');
				}
				return false;
			}

			startPos = foundStartPos;
			endPos = foundEndPos;
		}

		const innerSpan = this.getInnerDecryptSpan(editor, startPos, endPos);
		const decryptStart = innerSpan?.start ?? startPos;
		const decryptEnd = innerSpan?.end ?? endPos;
		const selectionText = editor.getRange(decryptStart, decryptEnd);

		return this.processSelection(
			checking,
			editor,
			selectionText,
			decryptStart,
			decryptEnd,
			EncryptOrDecryptMode.Decrypt
		);
	}

	/** If the range wraps a fenced block, narrow to the inline cipher span for parsing and decrypt. */
	private getInnerDecryptSpan(
		editor: Editor,
		rangeStart: EditorPosition,
		rangeEnd: EditorPosition
	): { start: EditorPosition; end: EditorPosition } | null {
		const oA = editor.posToOffset(rangeStart);
		const oB = editor.posToOffset(rangeEnd);
		const midPos = editor.offsetToPos(Math.floor((oA + oB) / 2));
		const p = this.getClosestPrefixCursorPos(editor, midPos);
		const s = this.getClosestSuffixCursorPos(editor, midPos);
		if (p == null || s == null) {
			return null;
		}
		const oP = editor.posToOffset(p);
		const oS = editor.posToOffset(s);
		if (oP < oA || oS > oB) {
			return null;
		}
		return { start: p, end: s };
	}

	private promptForTextToEncrypt(
		checking: boolean,
		editor: Editor,
		pos: EditorPosition,
		endPos = pos
	) : boolean {

		// show dialog with password, confirmation, hint and text
		// insert into editor at pos, replacing anything up to endPos

		const activeFile = this.plugin.app.workspace.getActiveFile();
		if (activeFile == null){
			return false;
		}
		
		if (checking) {
			return true;
		}

		this.runModalAction(async () => {
			// Fetch password from user

			// determine default password and hint
			let defaultPassword = '';
			let defaultHint = '';
			if ( this.pluginSettings.rememberPassword ){
				const bestGuessPasswordAndHint = await SessionPasswordService.getByPathAsync( activeFile.path );

				defaultPassword = bestGuessPasswordAndHint.password;
				defaultHint = bestGuessPasswordAndHint.hint;
			}

			const confirmPassword = this.pluginSettings.confirmPassword;

			const pwModal = new PasswordModal(
				this.plugin.app,
				true,
				confirmPassword,
				/*defaultShowInReadingView*/ this.featureSettings.showMarkerWhenReadingDefault,
				defaultPassword,
				defaultHint,
				/*showTextToEncrypt*/ true
			);
			pwModal.onClose = () => this.runModalAction(async () => {
				if ( !pwModal.resultConfirmed ){
					return;
				}
				const pw = pwModal.resultPassword ?? ''
				const hint = pwModal.resultHint;
				const textToEncrypt = pwModal.resultTextToEncrypt ?? '';
				if (textToEncrypt.length === 0) {
					new Notice('No text was entered, so nothing was encrypted.');
					return;
				}

				const encryptable = new Encryptable();
				encryptable.text = textToEncrypt;
				encryptable.hint = hint;
				encryptable.label = pwModal.resultLabel;

				const encrypted = await this.encryptSelection(
					editor,
					encryptable,
					pw,
					pos,
					endPos,
					pwModal.resultShowInReadingView ?? this.featureSettings.showMarkerWhenReadingDefault
				);

				// remember password
				if (encrypted) SessionPasswordService.putByPath( { password:pw, hint: hint }, activeFile.path );
			});
			pwModal.open();
		});

		return false;
	}

	private getClosestPrefixCursorPos( editor: Editor, fromEditorPosition: EditorPosition ): EditorPosition | null{
		
		const maxLookback = this.featureSettings.markerSearchLimit;

		const maxLengthPrefix = _PREFIXES.reduce((prev,cur, i) => {
			if (i== 0) return cur;
			if ( cur.length > prev.length ) return cur;
			return prev;
		} );
		const initOffset = editor.posToOffset( fromEditorPosition ) + maxLengthPrefix.length;

		const minOffset = Math.max(initOffset - maxLookback, 0);

		for (let offset = initOffset; offset >= minOffset; offset--) {
			const offsetPos = editor.offsetToPos(offset);
			for (const prefix of _PREFIXES) {
				const prefixStartOffset = offset - prefix.length;
				const prefixStartPos = editor.offsetToPos(prefixStartOffset);
			
				const testText = editor.getRange( prefixStartPos, offsetPos );

				if (testText == prefix){
					return editor.offsetToPos(prefixStartOffset);
				}
			}
		}

		return null;

	}

	private getClosestSuffixCursorPos( editor: Editor, fromEditorPosition:EditorPosition ): EditorPosition | null{
		const maxLookForward = this.featureSettings.markerSearchLimit;

		const maxLengthPrefix = _PREFIXES.reduce((prev,cur, i) => {
			if (i== 0) return cur;
			if ( cur.length > prev.length ) return cur;
			return prev;
		} );
		
		const initOffset = editor.posToOffset( fromEditorPosition ) - maxLengthPrefix.length + 1;
		const lastLineNum = editor.lastLine();

		const maxOffset = Math.min( initOffset + maxLookForward, editor.posToOffset( {line:lastLineNum, ch:editor.getLine(lastLineNum).length} ) );

		for (let offset = initOffset; offset <= maxOffset; offset++) {
			const offsetPos = editor.offsetToPos(offset);
			for (const suffix of _SUFFIXES) {	
				const textEndOffset = offset + suffix.length;
				const textEndPos = editor.offsetToPos(textEndOffset);
				
				const testText = editor.getRange( offsetPos, textEndPos );
				
				if (testText == suffix){
					return textEndPos;
				}
			}
		}
		
		return null;
	}

	private processSelection(
		checking: boolean,
		editor: Editor,
		selectionText: string,
		finalSelectionStart: EditorPosition,
		finalSelectionEnd: EditorPosition,
		mode:EncryptOrDecryptMode
	) : boolean {
		const selectionAnalysis = new FeatureInplaceTextAnalysis( selectionText );

		if (selectionAnalysis.isEmpty) {
			if (!checking){
				new Notice(`Nothing to ${mode == EncryptOrDecryptMode.Encrypt ? "Encrypt" : "Decrypt"}.`);
			}
			return false;
		}

		if ( mode == EncryptOrDecryptMode.Encrypt && !selectionAnalysis.canEncrypt ) {
			if (!checking){
				new Notice('Unable to encrypt that.');
			}
			return false;
		}

		if ( mode == EncryptOrDecryptMode.Decrypt && !selectionAnalysis.canDecrypt ) {
			if (!checking){
				new Notice('Unable to decrypt that.');
			}
			return false;
		}

		const activeFile = this.plugin.app.workspace.getActiveFile();
		if (activeFile == null){
			return false;
		}

		if (checking) {
			return true;
		}

		
		this.runModalAction(async () => {
			// Fetch password from user

			// determine default password and hint
			let defaultPassword = '';
			let defaultHint = selectionAnalysis.decryptable?.hint;
			if ( this.pluginSettings.rememberPassword ){
				const bestGuessPasswordAndHint = await SessionPasswordService.getByPathAsync( activeFile.path );

				defaultPassword = bestGuessPasswordAndHint.password;
				defaultHint = defaultHint ?? bestGuessPasswordAndHint.hint;
			}

			if (!selectionAnalysis.canEncrypt && selectionAnalysis.decryptable && defaultPassword) {
				if (await this.decryptSelection(editor, selectionAnalysis.decryptable, defaultPassword, finalSelectionStart, finalSelectionEnd, true)) return;
			}

			const confirmPassword = selectionAnalysis.canEncrypt && this.pluginSettings.confirmPassword;

			const pwModal = new PasswordModal(
				this.plugin.app,
				selectionAnalysis.canEncrypt,
				confirmPassword,
				/*defaultShowInReadingView*/ this.featureSettings.showMarkerWhenReadingDefault,
				defaultPassword,
				defaultHint
			);

			pwModal.onClose = () => this.runModalAction(async () => {
				if ( !pwModal.resultConfirmed ){
					return;
				}
				const pw = pwModal.resultPassword ?? ''
				const hint = pwModal.resultHint;

				if (selectionAnalysis.canEncrypt) {

					const encryptable = new Encryptable();
					encryptable.text = selectionText;
					encryptable.hint = hint;
				encryptable.label = pwModal.resultLabel;

					const encrypted = await this.encryptSelection(
						editor,
						encryptable,
						pw,
						finalSelectionStart,
						finalSelectionEnd,
						pwModal.resultShowInReadingView ?? this.featureSettings.showMarkerWhenReadingDefault
					);

					// remember password
					if (encrypted) SessionPasswordService.putByPath( { password:pw, hint: hint }, activeFile.path );

				} else if ( selectionAnalysis.decryptable ) {

					await this.decryptSelection(
						editor,
						selectionAnalysis.decryptable,
						pw,
						finalSelectionStart,
						finalSelectionEnd,
						/*silentFailure*/ false,
						// remember password, before the popup opens because it can be changed there
						() => SessionPasswordService.putByPath( { password:pw, hint: hint }, activeFile.path )
					);
				
				}
			});
			pwModal.open();
		});

		return true;
	}

	private async encryptSelection(
		editor: Editor,
		encryptable: Encryptable,
		password: string,
		finalSelectionStart: EditorPosition,
		finalSelectionEnd: EditorPosition,
		showInReadingView: boolean
	) {
		const hintError = getInlineHintError(encryptable.hint) ?? getInlineLabelError(encryptable.label);
		if (hintError) {
			new Notice(hintError);
			return false;
		}
		//encrypt
		const crypto = CryptoHelperFactory.BuildDefault();
		const encodedText = this.encodeEncryption(
			await crypto.encryptToBase64(encryptable.text, password),
			encryptable.hint,
			showInReadingView,
			encryptable.label
		);
		const wrapped = this.wrapSelectionEncryptedBlock(
			encodedText,
			editor.getValue(),
			editor.posToOffset(finalSelectionStart),
			editor.posToOffset(finalSelectionEnd)
		);
		editor.setSelection(finalSelectionStart, finalSelectionEnd);
		editor.replaceSelection(wrapped);
		return true;
	}

	private async decryptSelection(
		editor: Editor,
		decryptable: Decryptable,
		password: string,
		selectionStart: EditorPosition,
		selectionEnd: EditorPosition,
		silentFailure = false,
		onDecrypted?: () => void
	) : Promise<boolean> {

		const crypto = CryptoHelperFactory.BuildFromDecryptableOrThrow(decryptable);
		const decryptedText = await crypto.decryptFromBase64(decryptable.base64CipherText, password);
		if (decryptedText === null) {
			if (!silentFailure) new Notice('❌ Decryption failed!');
			return false;
		}
		onDecrypted?.();
		return await this.openDecryptModalForInPlaceEditor(
			editor,
			decryptable,
			password,
			selectionStart,
			selectionEnd,
			decryptedText
		);
	}

	private runModalAction(action: () => Promise<void>): void {
		void action().catch((error: unknown) => {
			console.error('Failed to process inline encryption dialog', error);
			new Notice('Failed to process inline encryption dialog. Your text has not been saved.');
		});
	}

	private encodeEncryption( encryptedText: string, hint: string = '', showInReadingView: boolean, label: string = '' ): string {
		if (
			!_PREFIXES.some( (prefix) => encryptedText.includes(prefix) )
			&& !_SUFFIXES.some( (suffix) => encryptedText.includes(suffix) )
		) {
			const prefix = showInReadingView ? _PREFIX_ENCODE_DEFAULT_VISIBLE : _PREFIX_ENCODE_DEFAULT;
			const suffix = showInReadingView ? _SUFFIX_NO_COMMENT : _SUFFIX_WITH_COMMENT;

			const labelPart = label.length > 0 ? _LABEL + label + _LABEL : '';
			const hintPart = hint.length > 0 ? _HINT + hint + _HINT : '';
			return prefix.concat(labelPart, hintPart, encryptedText, suffix);
		}
		return encryptedText;
	}
}

class Encryptable{
	text:string;
	hint:string;
	label?:string;
}
