import { App, Modal, Setting } from 'obsidian';
import { SessionPasswordService } from '../../services/SessionPasswordService.ts';
import { PasswordForm } from '../../services/PasswordForm.ts';
import { getInlineHintError, getInlineLabelError } from './InlineHintValidation.ts';

export default class PasswordModal extends Modal {
	public resultConfirmed = false;
	public resultPassword?: string | null = null;
	public resultHint: string;
	public resultLabel = '';
	public resultShowInReadingView?: boolean | null = null;
	public resultTextToEncrypt?: string | null = null;

	constructor(
		app: App,
		private isEncrypting: boolean,
		private confirmPassword: boolean,
		public showInReadingView: boolean,
		private defaultPassword: string | null = null,
		private defaultHint: string | null = null,
		public showTextToEncrypt = false,
	) {
		super(app);
	}

	onOpen() {
		this.modalEl.classList.add('meld-encrypt-password-dialog');
		const { contentEl } = this;
		contentEl.empty();
		contentEl.classList.add('meld-encrypt-password-modal');
		this.invalidate();

		let showInReadingView = this.showInReadingView;
		let textToEncrypt = '';
		let label = '';
		this.setTitle(this.isEncrypting ? 'Encrypt text' : 'Decrypt text');
		if (this.isEncrypting && SessionPasswordService.getLevel() === SessionPasswordService.LevelKeychain) {
			new Setting(contentEl).setDesc(SessionPasswordService.keychainPasswordChangeExplanation);
		}

		const form = new PasswordForm({
			container: contentEl,
			isEncrypting: this.isEncrypting,
			confirmPassword: this.confirmPassword,
			initialValue: { password: this.defaultPassword ?? '', hint: this.defaultHint ?? '' },
			focus: 'password',
			validateHint: getInlineHintError,
			onChange: () => this.invalidate(),
			onSubmit: ({ password, hint }) => {
				if (getInlineLabelError(label)) return;
				this.resultPassword = password;
				this.resultHint = hint;
				this.resultLabel = label.trim();
				this.resultShowInReadingView = showInReadingView;
				this.resultTextToEncrypt = textToEncrypt;
				this.resultConfirmed = true;
				this.close();
			},
		});

		const labelDescription = 'Says what the text is. Shown in the note and not encrypted.';
		const labelSetting = new Setting(contentEl)
			.setName('Optional label')
			.setDesc(labelDescription)
			.addText(input => {
				input.inputEl.placeholder = 'Label';
				input.onChange(value => {
					label = value;
					this.invalidate();
					labelSetting.setDesc(getInlineLabelError(label) ?? labelDescription);
				});
			});
		if (!this.isEncrypting) labelSetting.settingEl.hide();

		const visibilitySetting = new Setting(contentEl)
			.setName('Show encrypted marker in reading view')
			.addToggle(toggle => {
				toggle.setValue(showInReadingView).onChange(value => {
					showInReadingView = value;
					this.invalidate();
				});
			});
		if (!this.isEncrypting) visibilitySetting.settingEl.hide();

		const textSetting = new Setting(contentEl)
			.setName('Text to encrypt')
			.addTextArea(input => {
				input.setValue('').onChange(value => {
					textToEncrypt = value;
					this.invalidate();
				});
				input.inputEl.rows = 5;
			});
		if (!this.showTextToEncrypt) textSetting.settingEl.hide();

		form.addConfirmButton();
	}

	private invalidate() {
		this.resultConfirmed = false;
		this.resultPassword = null;
		this.resultHint = '';
		this.resultLabel = '';
		this.resultShowInReadingView = null;
		this.resultTextToEncrypt = '';
	}
}
