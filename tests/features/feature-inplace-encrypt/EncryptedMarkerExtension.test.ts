import { describe, expect, it, vi } from 'vitest';
import { EditorSelection, EditorState } from '@codemirror/state';
import { findMarkerRanges } from '../../../src/features/feature-inplace-encrypt/EncryptedMarkerExtension.ts';

vi.mock('obsidian', () => ({}));

/** Text shown as markers, with the cursor or selection at `|`. */
function markers(layout: string, visible?: [number, number][]) {
	const parts = layout.split('|');
	const doc = parts.join('');
	const anchor = parts.length > 1 ? parts[0].length : doc.length;
	const head = parts.length > 2 ? anchor + parts[1].length : anchor;
	const state = EditorState.create({ doc, selection: EditorSelection.single(anchor, head) });
	const ranges = (visible ?? [[0, doc.length]]).map(([from, to]) => ({ from, to }));
	return findMarkerRanges(state, ranges).map(({ from, to, text }) => {
		expect(doc.slice(from, to)).toBe(text);
		return text;
	});
}

describe('encrypted text while editing', () => {
	const a = '🔐γ 🏷️Bank🏷️💡pet💡AB== 🔐';
	const b = '%%🔐β CD= 🔐%%';

	it.each([`x ${a} y ${b} z\n`, `- ${a}\n- ${b}\n`, `> ${a}\n\n${b}\n`])('shows markers in %j', layout => {
		expect(markers(layout)).toEqual([a, b]);
	});

	it.each([`|${a} ${b} z`, `${a}| ${b} z`, `🔐γ 🏷️Ba|nk🏷️💡pet💡AB== 🔐 ${b} z`, `|x ${a}| y ${b} z`])('shows the full text where the cursor or selection is: %j', layout => {
		expect(markers(layout)).toEqual([b]);
	});

	it.each([`\`\`\`encrypt\n${a}\n\`\`\`\n`, `\`\`\`js\n${a}\n`, '🔐 unfinished\n', 'plain 🔐γ 🏷️Bank AB== 🔐 x\n', ''])('leaves %j alone', layout => {
		expect(markers(layout)).toEqual([]);
	});

	it('handles visible parts that start in the middle of a line only once', () => {
		expect(markers(`x ${a} y\n`, [[0, 5], [8, 20]])).toEqual([a]);
	});
});
