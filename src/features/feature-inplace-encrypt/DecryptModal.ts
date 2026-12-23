import { App, Modal, Notice, Setting, TextAreaComponent } from 'obsidian';
import ConfirmModal from './ConfirmModal.ts';
import { getInlineLabelError } from './InlineHintValidation.ts';

export type NewPassword = { password: string; hint: string };

export default class DecryptModal extends Modal {
	text: string;
	label: string;
	decryptInPlace = false;
	save = false;
	
	/** Set when the text has to be saved with another password and hint. */
	newPassword: NewPassword | null = null;
	/** Asks for them. Resolves to null when cancelled. */
	askNewPassword: (() => Promise<NewPassword | null>) | null = null;

	canDecryptInPlace = true;
	readOnly = false;

	constructor(
		app: App,
		title: string,
		text = '',
		label = ''
	) {
		super(app);
		this.titleEl.setText(title);
		this.text = text;
		this.label = label;
	}

	onOpen() {
		const { contentEl } = this;

		contentEl.empty();
		contentEl.classList.add('meld-encrypt-decrypt-modal');

		let cTextArea : TextAreaComponent;
		const sText = new Setting(contentEl)
			.addTextArea( cb=>{
				cTextArea = cb;
				cb.setValue(this.text);
				cb.inputEl.readOnly = this.readOnly;
				cb.inputEl.setSelectionRange(0,0)
				cb.inputEl.rows = 10;
			})
		;
		sText.settingEl.querySelector('.setting-item-info')?.remove();

		let label = this.label;
		if (!this.readOnly) {
			new Setting(contentEl)
				.setName('Optional label')
				.setDesc('Says what the text is. Shown in the note and not encrypted.')
				.addText( cb => {
					cb.setValue(label).onChange( value => { label = value; } );
				})
			;
		}

		const sActions = new Setting(contentEl).setClass('meld-encrypt-decrypt-actions');

		if (!this.readOnly && this.canDecryptInPlace){
			sActions.addButton( cb =>{
				cb.setDestructive()
				.setButtonText('Decrypt in-place')
				.setClass('meld-encrypt-decrypt-actions-left')
				.onClick( _ =>{
					new ConfirmModal(this.app, 'The text will be written to the note unencrypted.', () => {
						this.decryptInPlace = true;
						this.text = cTextArea.getValue();
						this.close();
					}).open();
				});
			});
		}

		const saveAndClose = () => {
			const labelError = getInlineLabelError(label);
			if (labelError) {
				new Notice(labelError);
				return;
			}
			this.save = true;
			this.label = label.trim();
			this.text = cTextArea.getValue();
			this.close();
		};

		const askNewPassword = this.askNewPassword;
		if (!this.readOnly && askNewPassword) {
			sActions.addButton( cb => {
				cb
					.setButtonText('Change password')
					.setClass('meld-encrypt-decrypt-actions-left')
					.onClick( async () => {
						this.newPassword = await askNewPassword();
						if (this.newPassword) saveAndClose();
					});
			});
		}

		sActions
			.addButton( cb =>{
				cb
					.setButtonText('Copy')
					.onClick( async _ =>{
						await navigator.clipboard.writeText( cTextArea.getValue() );
						new Notice('Copied!');
					})
				;
			})
		;

		if (!this.readOnly) {
			sActions.addButton(cb => {
				cb
					.setButtonText('Save')
					.onClick( _ =>{
						this.newPassword = null;
						saveAndClose();
					});
			});
		}

	}

}
