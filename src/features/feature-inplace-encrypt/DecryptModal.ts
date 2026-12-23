import { App, Modal, Notice, Setting, TextAreaComponent } from 'obsidian';
import ConfirmModal from './ConfirmModal.ts';
import { LABEL_DESCRIPTION } from './FeatureInplaceConstants.ts';
import { getInlineLabelError } from './InlineHintValidation.ts';

export default class DecryptModal extends Modal {
	text: string;
	label: string;
	decryptInPlace = false;
	save = false;
	
	/** Changes the password in the note. This popup stays open, with any edits in it left unsaved. */
	changePassword: (() => Promise<void>) | null = null;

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
				.setDesc(LABEL_DESCRIPTION)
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
					new ConfirmModal(this.app, 'Once decrypted, sync or recovery plugins may catch and save a readable copy. If you plan to encrypt this text again, strongly avoid decrypting it here.', () => {
						this.decryptInPlace = true;
						this.text = cTextArea.getValue();
						this.close();
					}).open();
				});
			});
		}

		const changePassword = this.changePassword;
		if (!this.readOnly && changePassword) {
			sActions.addButton( cb => {
				cb
					.setButtonText('Change password')
					.setClass('meld-encrypt-decrypt-actions-left')
					.onClick( () => changePassword() );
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
						const labelError = getInlineLabelError(label);
						if (labelError) {
							new Notice(labelError);
							return;
						}
						this.save = true;
						this.label = label.trim();
						this.text = cTextArea.getValue();
						this.close();
					});
			});
		}

	}

}
