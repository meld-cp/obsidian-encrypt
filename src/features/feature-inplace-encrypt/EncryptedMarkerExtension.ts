import { type Extension, type EditorState, Prec, type StateField } from '@codemirror/state';
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view';
import { editorInfoField, editorLivePreviewField, type MarkdownFileInfo } from 'obsidian';
import { findCodeFences } from './EncryptFences.ts';
import { createEncryptedMarker, ENCRYPTED_TEXT_PATTERN } from './EncryptedMarker.ts';
import { FeatureInplaceTextAnalysis } from './featureInplaceTextAnalysis.ts';

type OpenEncryptedText = (path: string, encryptedText: string) => void;

// The casts are needed because Obsidian's types refer to the CommonJS copy of the same CodeMirror types
const getFile = (state: EditorState) => state.field(editorInfoField as unknown as StateField<MarkdownFileInfo>, false)?.file;
const isLivePreview = (state: EditorState) => state.field(editorLivePreviewField as unknown as StateField<boolean>, false) ?? false;

class EncryptedMarkerWidget extends WidgetType {
	constructor(private encryptedText: string, private open: OpenEncryptedText) {
		super();
	}

	override eq(other: EncryptedMarkerWidget): boolean {
		return other.encryptedText === this.encryptedText;
	}

	override toDOM(view: EditorView): HTMLElement {
		const marker = createEncryptedMarker(this.encryptedText);
		// Keep the cursor where it is, otherwise the click would show the full text instead
		marker.addEventListener('mousedown', event => event.preventDefault());
		marker.addEventListener('click', () => {
			const file = getFile(view.state);
			if (file) this.open(file.path, this.encryptedText);
		});
		return marker;
	}

	override ignoreEvent(): boolean {
		return true;
	}
}

/** Encrypted text to show as a marker: outside code blocks, and not touched by the cursor or selection. */
export function findMarkerRanges(state: EditorState, visibleRanges: readonly { from: number; to: number }[]): { from: number; to: number; text: string }[] {
	const found: { from: number; to: number; text: string }[] = [];
	let nextLine = 0;
	for (const visible of visibleRanges) {
		for (let position = Math.max(visible.from, nextLine); position <= visible.to;) {
			const line = state.doc.lineAt(position);
			for (const match of line.text.matchAll(ENCRYPTED_TEXT_PATTERN)) {
				const from = line.from + match.index;
				const to = from + match[0].length;
				const isTouched = state.selection.ranges.some(range => range.from <= to && range.to >= from);
				if (!isTouched && new FeatureInplaceTextAnalysis(match[0]).canDecrypt) {
					found.push({ from, to, text: match[0] });
				}
			}
			position = nextLine = line.to + 1;
		}
	}
	if (found.length === 0) {
		return found;
	}
	const fences = findCodeFences(state.doc.toString());
	return found.filter(({ from }) => !fences.some(fence => from >= fence.start && from < fence.end));
}

/** Shows encrypted text as a clickable marker while editing in live preview. */
export function encryptedMarkerExtension(open: OpenEncryptedText): Extension {
	const build = (view: EditorView): DecorationSet => {
		if (!isLivePreview(view.state)) {
			return Decoration.none;
		}
		return Decoration.set(findMarkerRanges(view.state, view.visibleRanges).map(
			({ from, to, text }) => Decoration.replace({ widget: new EncryptedMarkerWidget(text, open) }).range(from, to)
		));
	};
	return Prec.highest(ViewPlugin.fromClass(class {
		decorations: DecorationSet;

		constructor(view: EditorView) {
			this.decorations = build(view);
		}

		update(update: ViewUpdate): void {
			const modeChanged = isLivePreview(update.startState) !== isLivePreview(update.state);
			if (update.docChanged || update.selectionSet || update.viewportChanged || modeChanged) {
				this.decorations = build(update.view);
			}
		}
	}, { decorations: plugin => plugin.decorations }));
}
