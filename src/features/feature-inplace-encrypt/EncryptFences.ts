import { MELD_ENCRYPT_BLOCK_HEADER, MELD_ENCRYPT_FENCE_LANG, MELD_ENCRYPT_FENCE_LANG_LEGACY } from './FeatureInplaceConstants.ts';

export type EncryptFence = { start: number; innerStart: number; inner: string; end: number };
type CodeFence = EncryptFence & { isEncrypt: boolean; isClosed: boolean };

/**
 * Every code block in the note. Follows the Markdown rule that a block ends at a fence of the same character that is
 * at least as long as the opening one, so longer fences can hold other code blocks.
 * `end` includes the line break after the closing fence.
 */
export function findCodeFences(full: string): CodeFence[] {
	const fences: CodeFence[] = [];
	let open: { fence: string; isEncrypt: boolean; start: number; innerStart: number } | null = null;
	let offset = 0;
	const close = (innerEnd: number, end: number, isClosed: boolean) => {
		if (open == null) return;
		const { start, innerStart, isEncrypt } = open;
		const inner = full.slice(innerStart, innerEnd).replace(/\r?\n$/, '');
		fences.push({ start, innerStart, inner, end, isEncrypt, isClosed });
		open = null;
	};
	for (const line of full.split('\n')) {
		const lineStart = offset;
		const lineEnd = Math.min(lineStart + line.length + 1, full.length);
		offset = lineStart + line.length + 1;
		if (open == null) {
			const opening = line.match(/^( {0,3})(`{3,}(?=[^`]*$)|~{3,})\s*(.*?)\s*$/);
			if (opening) {
				const [, indent, fence, lang] = opening;
				open = {
					fence,
					isEncrypt: indent === '' && [MELD_ENCRYPT_FENCE_LANG, MELD_ENCRYPT_FENCE_LANG_LEGACY].includes(lang),
					start: lineStart,
					innerStart: lineEnd,
				};
			}
			continue;
		}
		const closing = line.match(/^ {0,3}(`{3,}|~{3,})\s*$/)?.[1];
		if (closing?.startsWith(open.fence)) {
			close(lineStart, lineEnd, true);
		}
	}
	close(full.length, full.length, false);
	return fences;
}

/** Every closed `encrypt` block in the note. */
export function findEncryptFences(full: string): EncryptFence[] {
	return findCodeFences(full).filter(fence => fence.isEncrypt && fence.isClosed);
}

/** Start of the block, including the header line that older blocks have above them. */
export function getFenceStart(full: string, fence: EncryptFence): number {
	const header = full.slice(0, fence.start).match(new RegExp(`${MELD_ENCRYPT_BLOCK_HEADER}\\s*\\n$`, 'i'));
	return header?.index ?? fence.start;
}
