---
title: In-Place Encryption
layout: default
parent: User Guide
nav_order: 2
---

# In-Place Encryption

This feature lets you encrypt a selected text within your note.

Inline password hints cannot contain 💡 or 🔐, because these characters delimit
the encrypted block and its hint.

You can also add an optional label that says what the encrypted text is, such as
`Bank login`. Like the password hint, **a label is not encrypted**: anyone who can
open the note can read it. Labels cannot contain 🏷️, 💡, 🔐 or `%%`. You can add,
change or remove a label later by decrypting the text and choosing **Save**.

## To Encrypt Selected Text

### Option 1: Use the Command Palette

1. Go to **Files** by clicking the **Files** icon ![files](assets/fil_ico.png). 
2. Create a new note by clicking the **New note** icon ![new_note](assets/new_not_ico.png) or select an existing one.
3. Select a text to encrypt. 
    > Note: A partial selection will be expanded to include the whole line if the **Expand selection to whole line** setting is enabled (see the [Settings](settings.md) section).
4. Open the **Command palette** by clicking the **Open command palette** icon ![command_palette](assets/cmd_pal_ico.png).
5. Type or scroll to **Encrypt selection**, then select it.
6. Enter and confirm a password. You can add an optional password hint.
7. Click **Encrypt**.

### Option 2: Use the Encrypt selection Ribbon Button

1. Go to **Files** by clicking the **Files** icon ![files](assets/fil_ico.png). 
2. Create a new note by clicking the **New note** icon ![new_note](assets/new_not_ico.png) or select an existing one.
3. Select a text to encrypt. 
    > Note: A partial selection will be expanded to include the whole line if the **Expand selection to whole line** setting is enabled.
4. Click the **Encrypt selection** ribbon button.
5. Enter and confirm a password. You can add an optional password hint.
6. Click **Encrypt**.

## To Reveal or Decrypt Selected Text 

### Option 1: Use the Command Palette

1. Go to **Files** by clicking the **Files** icon ![files](assets/fil_ico.png). 
2. Select the note with the encrypted text. 
3. Place your cursor anywhere on the encrypted text.
   ![Example encrypted block in the editor](assets/enc_text.png)
   The screenshot shows a legacy block; current blocks use a newer format with the same cursor-based workflow.
4. Open the **Command palette** by clicking the **Open command palette** icon ![command_palette](assets/cmd_pal_ico.png).
5. Type or scroll to **Decrypt**, then select it.
6. Enter the correct password. 
   > Note: Your previously used password is filled in by default (you can change this in the plugin settings).
7. Your decrypted text appears in a dialog window. You can save it, copy the text, or click **Decrypt in-place** to decrypt the text directly in the note.
   ![dialog_window](assets/dia_win.png)
   
### Option 2: Use the Decrypt at Cursor Ribbon Button

1. Go to **Files** by clicking the **Files** icon ![files](assets/fil_ico.png). 
2. Select the note with the encrypted text. 
3. Place your cursor anywhere on the encrypted text.
   ![Example encrypted block in the editor](assets/enc_text.png)
   The screenshot shows a legacy block; current blocks use a newer format with the same cursor-based workflow.
4. Click the **Decrypt at Cursor** ribbon button.
5. Enter the correct password. 
   > Note: Your previously used password is filled in by default (you can change this in the plugin settings).
6. Your decrypted text appears in a dialog window. You can save it, copy the text, or click **Decrypt in-place** to decrypt the text directly in the note.
   ![dialog_window](assets/dia_win.png)

### Clicking Encrypted Text

In reading view and live preview, visible encrypted text is shown as a clickable item with its label and password hint, if it has
any: `🔐 ENCRYPTED | 🏷️ LABEL: Bank login | 💡 PASS-HINT: pet`. Click it to open the decrypted
text, where you can also copy it, save changes or decrypt it in-place.

While editing, move the cursor onto it to see the full encrypted text.

## Saving Edited Text

In the editor's decrypted-text dialog, **Save** re-encrypts your edits using the
same password, hint, and reading-view marker visibility. Legacy inline blocks
are upgraded to the current encryption format when saved this way.
**Change password** re-encrypts the last saved text with a new password and hint, and keeps
the dialog open. Edits in the dialog stay there until you save them. It only changes this
encrypted text, not other text that uses the same password.
**Decrypt in-place** asks for confirmation, then replaces the block with plaintext in the note.

In the password dialog, Enter moves through the password, confirmation, and
hint fields as applicable. Moving to the hint field does not accept the dialog;
press Enter there to submit, whether you enter a hint or leave it empty. Closing
the dialog before submission discards the result.
