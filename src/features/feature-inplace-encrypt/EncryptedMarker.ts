import { FeatureInplaceTextAnalysis } from './featureInplaceTextAnalysis.ts';
import type { MarkerStyle } from './IFeatureInplaceEncryptSettings.ts';

/** Encrypted text within a line, including its lock icons. */
export const ENCRYPTED_TEXT_PATTERN = /%%🔐.*?🔐%%|🔐.*?🔐/gu;

/** Clickable stand-in for encrypted text: icon and name, then the label and password hint if there are any. */
export function createEncryptedMarker(encryptedText: string): HTMLElement {
	const decryptable = new FeatureInplaceTextAnalysis(encryptedText).decryptable;
	const marker = createSpan({ cls: 'meld-encrypt-marker' });
	addPart(marker, '🔐', 'Encrypted');
	if (decryptable?.label) {
		marker.appendText(' | ');
		addPart(marker, '🏷️', 'Label:', decryptable.label);
	}
	if (decryptable?.hint) {
		marker.appendText(' | ');
		addPart(marker, '💡', 'Pass-Hint:', decryptable.hint);
	}
	return marker;
}

function addPart(marker: HTMLElement, icon: string, name: string, value = ''): void {
	marker.createSpan({ cls: 'meld-encrypt-marker-icon', text: `${icon} ` });
	marker.createSpan({ cls: 'meld-encrypt-marker-name', text: `${name} ` });
	marker.appendText(value);
}

/** Set on the page rather than on each marker, so that a changed setting shows everywhere at once. */
export function applyMarkerStyle(body: HTMLElement, style: MarkerStyle = 'full', namesInCaps = true): void {
	body.toggleClass('meld-encrypt-marker-hide-names', style === 'icons');
	body.toggleClass('meld-encrypt-marker-hide-icons', style === 'names');
	body.toggleClass('meld-encrypt-marker-title-case', !namesInCaps);
}

const LINE_CONTAINERS = 'p, li, td, th, h1, h2, h3, h4, h5, h6, dt, dd, pre, div';

/**
 * Replace encrypted text in rendered Markdown with clickable markers. Looks at whole lines rather than single text
 * nodes, because a label or hint may contain formatting, tags or links.
 */
export function replaceEncryptedText(root: HTMLElement, onCreate: (marker: HTMLElement, encryptedText: string) => void): void {
	const lines: Text[][] = [];
	let container: Element | null = null;
	const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
	while (walker.nextNode()) {
		const node = walker.currentNode;
		if (node.nodeType !== Node.TEXT_NODE) {
			if (node.nodeName === 'BR') container = null;
			continue;
		}
		const parent = node.parentElement;
		if (parent == null || parent.closest('.meld-encrypt-marker, .meld-encrypt-skip-marker-replace')) {
			continue;
		}
		const nodeContainer = parent.closest(LINE_CONTAINERS) ?? root;
		if (nodeContainer !== container) lines.push([]);
		container = nodeContainer;
		lines[lines.length - 1].push(node as Text);
	}

	for (const nodes of lines) {
		const text = nodes.map(node => node.data).join('');
		// Last one first, so that the positions of the others stay valid
		for (const match of [...text.matchAll(ENCRYPTED_TEXT_PATTERN)].reverse()) {
			const range = root.ownerDocument.createRange();
			range.setStart(...locate(nodes, match.index));
			range.setEnd(...locate(nodes, match.index + match[0].length, true));
			range.deleteContents();
			const marker = createEncryptedMarker(match[0]);
			onCreate(marker, match[0]);
			range.insertNode(marker);
		}
	}
}

/** Text node and position in it for a position in the joined text of `nodes`. */
function locate(nodes: Text[], position: number, isEnd = false): [Text, number] {
	for (const node of nodes) {
		if (position < node.length || (isEnd && position === node.length)) {
			return [node, position];
		}
		position -= node.length;
	}
	const last = nodes[nodes.length - 1];
	return [last, last.length];
}
