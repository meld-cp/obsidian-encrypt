import { App, Component, MarkdownRenderer, Modal, Notice, Setting, TextAreaComponent } from 'obsidian';

export default class DecryptModal extends Modal {
	text: string;
	decryptInPlace = false;
	save = false;

	canDecryptInPlace = true;
	readOnly = false;
	isPreviewMode = true;
	private cTextArea: TextAreaComponent | undefined;
	private contentContainer: HTMLElement | undefined;
	private markdownComponent: Component | undefined;

	constructor(
		app: App,
		title: string,
		text = ''
	) {
		super(app);
		this.titleEl.setText(title);
		this.text = text;
	}

	onOpen() {
		const { contentEl } = this;

		contentEl.empty();
		contentEl.classList.add('meld-encrypt-decrypt-modal');

		if (!this.readOnly) {
			const modeToggleSetting = new Setting(contentEl)
				.setName('Display Mode')
				.addToggle(toggle => {
					toggle
						.setValue(this.isPreviewMode)
						.onChange(value => {
							this.isPreviewMode = value;
							this.refreshContent();
						});
					toggle.toggleEl.setAttribute('aria-label', 'Toggle between preview and edit mode');
				});
			modeToggleSetting.nameEl.style.marginBottom = '0.5em';
		}

		this.contentContainer = document.createElement('div');
		this.contentContainer.style.marginTop = '1em';
		contentEl.appendChild(this.contentContainer);
		this.refreshContent();

		const sActions = new Setting(contentEl);

		if (!this.readOnly) {
			sActions.addButton(cb => {
				cb.setButtonText('Save').onClick(() => {
					this.captureEditorText();
					this.save = true;
					this.close();
				});
			});
		}

		sActions.addButton(cb => {
			cb.setButtonText('Copy').onClick(async () => {
				this.captureEditorText();
				await navigator.clipboard.writeText(this.text);
				new Notice('Copied!');
			});
		});

		if (!this.readOnly && this.canDecryptInPlace) {
			sActions.addButton(cb => {
				cb.setDestructive()
					.setButtonText('Decrypt in-place')
					.onClick(() => {
						this.captureEditorText();
						this.decryptInPlace = true;
						this.close();
					});
			});
		}
	}

	onClose() {
		this.markdownComponent?.unload();
		this.markdownComponent = undefined;
		this.contentContainer?.empty();
	}

	private captureEditorText() {
		if (this.cTextArea) {
			this.text = this.cTextArea.getValue();
		}
	}

	private refreshContent() {
		if (!this.contentContainer) return;
		this.markdownComponent?.unload();
		this.markdownComponent = undefined;
		this.cTextArea = undefined;
		this.contentContainer.empty();

		if (this.isPreviewMode && !this.readOnly) {
			const previewContainer = document.createElement('div');
			previewContainer.classList.add('markdown-preview-view');
			previewContainer.style.maxHeight = '400px';
			previewContainer.style.overflowY = 'auto';
			previewContainer.style.border = '1px solid var(--background-modifier-border)';
			previewContainer.style.borderRadius = '4px';
			previewContainer.style.padding = '8px';
			this.contentContainer.appendChild(previewContainer);

			this.markdownComponent = new Component();
			void MarkdownRenderer.renderMarkdown(this.text, previewContainer, '', this.markdownComponent);
			this.markdownComponent.load();
			return;
		}

		const setting = new Setting(this.contentContainer);
		setting.addTextArea(cb => {
			this.cTextArea = cb;
			cb.setValue(this.text);
			cb.inputEl.readOnly = this.readOnly;
			cb.inputEl.setSelectionRange(0, 0);
			cb.inputEl.rows = 10;
			cb.inputEl.focus();
			cb.onChange(value => { this.text = value; });
		});
		setting.settingEl.querySelector('.setting-item-info')?.remove();
	}
}
