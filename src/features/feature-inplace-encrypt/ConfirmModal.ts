import { App, Modal, Setting } from 'obsidian';

export default class ConfirmModal extends Modal {
	constructor(app: App, private message: string, private onConfirm: () => void) {
		super(app);
		this.titleEl.setText('Are you sure?');
	}

	onOpen() {
		this.contentEl.empty();
		new Setting(this.contentEl)
			.setDesc(this.message)
			.addButton(button => button.setButtonText('Cancel').onClick(() => this.close()))
			.addButton(button => button.setDestructive().setButtonText('Yes').onClick(() => {
				this.close();
				this.onConfirm();
			}));
	}
}
