
export const ENCRYPTED_ICON = '🔐';

/** Fenced block id for ```encrypt … ``` (plaintext → Encrypt UI, ciphertext → Decrypt UI). */
export const MELD_ENCRYPT_FENCE_LANG = 'encrypt';

/** Older vaults; still registered so existing notes keep working. */
export const MELD_ENCRYPT_FENCE_LANG_LEGACY = 'meld-encrypted';

export const MELD_ENCRYPT_BLOCK_HEADER = 'ENCRYPTED DATA:';

export const _PREFIX_C = '%%🔐γ ';
export const _PREFIX_C_VISIBLE = '🔐γ ';
export const _PREFIX_B = '%%🔐β ';
export const _PREFIX_B_VISIBLE = '🔐β ';

export const _PREFIX_A = '%%🔐α ';
export const _PREFIX_A_VISIBLE = '🔐α ';
export const _PREFIX_OBSOLETE = '%%🔐 ';
export const _PREFIX_OBSOLETE_VISIBLE = '🔐 ';

export const _PREFIX_ENCODE_DEFAULT = _PREFIX_C;
export const _PREFIX_ENCODE_DEFAULT_VISIBLE = _PREFIX_C_VISIBLE;

// Should be listed by evaluation priority
export const _PREFIXES = [
	_PREFIX_C,
	_PREFIX_C_VISIBLE,
	_PREFIX_B,
	_PREFIX_B_VISIBLE,
	_PREFIX_A,
	_PREFIX_A_VISIBLE,
	_PREFIX_OBSOLETE,
	_PREFIX_OBSOLETE_VISIBLE
];

export const _SUFFIX_WITH_COMMENT = ' 🔐%%';
export const _SUFFIX_NO_COMMENT = ' 🔐';

// Should be listed by evaluation priority
export const _SUFFIXES = [
	_SUFFIX_WITH_COMMENT,
	_SUFFIX_NO_COMMENT
]

export const _HINT = '💡';

/** Optional readable description of the encrypted text, stored before the hint. */
/** Shown under the label field. */
export const LABEL_DESCRIPTION = 'Useful for hinting what the text is of or for. (Not encrypted)';
export const _LABEL = '🏷️';
