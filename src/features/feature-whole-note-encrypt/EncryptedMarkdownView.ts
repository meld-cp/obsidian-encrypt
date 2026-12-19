import { MarkdownView, Notice, TFile, ViewStateResult, resolveSubpath } from "obsidian";
import { FileData, FileDataHelper, JsonFileEncoding } from "../../services/FileDataHelper.ts";
import { PasswordAndHint, SessionPasswordService } from "../../services/SessionPasswordService.ts";
import PluginPasswordModal from "../../PluginPasswordModal.ts";
import { ENCRYPTED_FILE_EXTENSIONS } from "../../services/Constants.ts";
import { getDecryptedMarkdownMetadata } from "../../services/DecryptedMarkdownMetadata.ts";
import type { AutoLockService } from "../../services/AutoLockService.ts";

export class EncryptedMarkdownView extends MarkdownView {

	static VIEW_TYPE = 'meld-encrypted-view';
	autoLock?: AutoLockService;
	private autoLocked = false;
	private passwordModal?: PluginPasswordModal;

	passwordAndHint : PasswordAndHint | null = null;
	encryptedData : FileData | null = null;
	private pendingEncryptedData: FileData | null = null;
	private viewDataRequest = 0;
	private isChangingPassword = false;
	private isUnlocking = false;
	private pendingNavigation: Record<string, unknown> | null = null;
	cachedUnencryptedData : string = '';
	dataWasChangedSinceLastSave = false;
	
	isSavingEnabled = false;
	isLoadingFileInProgress = false;
	isSavingInProgress = false;
	saveInProgress : Promise<void> | null = null;
	
	override allowNoFile = false;

	origFile:TFile | null; // used resync password cache when renaming the file
	
	override getViewType(): string {
		return EncryptedMarkdownView.VIEW_TYPE;
	}

	override canAcceptExtension(extension: string): boolean {
		return ENCRYPTED_FILE_EXTENSIONS.includes( extension );
	}

	protected override async onOpen(): Promise<void> {
		await super.onOpen();

		// add view actions
		this.addAction(
			'key-round',
			'Change password',
			() => this.changePassword(),
		)

		this.addAction(
			'lock',
			'Lock & Close',
			() => { this.lockAndClose(); },
		)
	}

	override setEphemeralState(state: unknown): void {
		if (!state || typeof state !== 'object' || !('subpath' in state)
			|| typeof state.subpath !== 'string' || !state.subpath || state.subpath.startsWith('#^')) {
			super.setEphemeralState(state);
			return;
		}
		if (this.isUnlocking) {
			this.pendingNavigation = { ...state };
			return;
		}
		if (!this.isSavingEnabled) {
			super.setEphemeralState(state);
			return;
		}
		const target = resolveSubpath(getDecryptedMarkdownMetadata(this.getUnencryptedViewData()), state.subpath);
		// MarkdownView normally resolves subpaths from MetadataCache. Encrypted files
		// have no plaintext cache, so supply the same locations from the unlocked view.
		super.setEphemeralState(target ? {
			...state, subpath: undefined, line: target.start.line,
			startLoc: target.start, endLoc: target.end ?? null,
		} : state);
	}

	override async onLoadFile(file: TFile): Promise<void> {
		if (this.autoLocked) return;
		this.isUnlocking = true;
		this.pendingNavigation = null;
		// Invalidate decrypts started for the previously loaded file.
		const request = ++this.viewDataRequest;
		const isCurrentRequest = () => request === this.viewDataRequest;
		//console.debug('onLoadFile', {file});
		this.setViewBusy( true );
		this.isSavingEnabled = false;
		try{

			this.setUnencryptedViewData('', true);

			if (!this.app.workspace.layoutReady ){
				this.leaf.detach();
				return;
			};

			const fileContents = await this.app.vault.read( file );
			if (!isCurrentRequest()) return;
			const encryptedData = JsonFileEncoding.decode( fileContents );

			const level = SessionPasswordService.getLevel();
			const bypassProvider = this.autoLock?.enabled && (
				level === SessionPasswordService.LevelKeychain || level === SessionPasswordService.LevelExternalFile
			);
			const cachedPasswordAndHint = bypassProvider || this.autoLock?.requiresPassword
				? SessionPasswordService.blankPasswordAndHint
				: await SessionPasswordService.getByFile( file );
			if (!isCurrentRequest()) return;
			let passwordAndHint: PasswordAndHint | null = { ...cachedPasswordAndHint, hint: encryptedData.hint };

			// try to decrypt the file content
			let decryptedText: string|null = null;

			if ( passwordAndHint.password.length > 0 ) {
				decryptedText = await FileDataHelper.decrypt( encryptedData, passwordAndHint.password );
				if (!isCurrentRequest()) return;
			}
			while( decryptedText == null ){
				// prompt for password
				this.passwordModal = new PluginPasswordModal(
					this.app,
					`Decrypt "${file.basename}"`,
					false,
					false,
					{ password: '', hint: encryptedData.hint }
				);
				passwordAndHint = await this.passwordModal.open2Async();
				this.passwordModal = undefined;
				if (!isCurrentRequest()) return;

				if ( passwordAndHint == null ) {
					// user cancelled
					this.leaf.detach();
					return;
				}

				decryptedText = await FileDataHelper.decrypt( encryptedData, passwordAndHint.password );
				if (!isCurrentRequest()) return;
				if ( decryptedText == null ) {
					new Notice('Decryption failed');
				}
			}

			if (passwordAndHint == null) return;
			this.autoLock?.unlocked();
			if (!isCurrentRequest()) return;
			this.encryptedData = encryptedData;
			this.passwordAndHint = passwordAndHint;
			SessionPasswordService.putByFile( passwordAndHint, file );

			this.setUnencryptedViewData( decryptedText, true );
			
			this.isLoadingFileInProgress = true;
			try{
				this.origFile = file;
				await super.onLoadFile(file);
			}finally{
				if (isCurrentRequest()) {
					this.isLoadingFileInProgress = false;
					this.isSavingEnabled = true; // allow saving after the file is loaded with a password
				}
			}

		}finally{
			//console.debug('onLoadFile done');
			if (isCurrentRequest()) {
				this.isUnlocking = false;
				const navigation = this.pendingNavigation;
				this.pendingNavigation = null;
				this.setViewBusy(false);
				if (navigation && this.isSavingEnabled) this.setEphemeralState(navigation);
			}
		}

	}

	private setViewBusy( busy: boolean ) {
		this.contentEl.classList.toggle('meld-encrypt-busy', busy);
	}

	public detachSafely(){
		this
			.save()
			.then( () => {
				this.isSavingEnabled = false;
				this.leaf.detach();
			})
			.catch( (reason:unknown) => {
				console.error('Failed to save the file before detaching the view', reason);
				new Notice('Failed to save the file before detaching the view');
			})
		;
	}

	override async onUnloadFile(file: TFile): Promise<void> {
		this.pendingNavigation = null;
		
		if ( this.passwordAndHint == null || this.encryptedData == null ) {
			return;
		}
		
		if (this.isSavingInProgress){
			console.debug( 'Saving is in progress, but forcing another save because the file is being unloaded' );
			// wait for the save to finish before saving again. If two saves
			// overlap, the first one to finish resets isSavingInProgress and
			// the other one writes the unencrypted view data to the file
			await this.saveInProgress;
			this.dataWasChangedSinceLastSave = true;
		}
		await super.onUnloadFile(file);
	}
	
	override async onRename(file: TFile): Promise<void> {
		//console.debug('onRename', { newfile: file, oldfile:this.file});
		if (this.origFile){
			SessionPasswordService.clearForFile( this.origFile );
		}

		if (!this.autoLocked && this.passwordAndHint!=null){
			SessionPasswordService.putByFile( this.passwordAndHint, file );
		}
		await super.onRename(file);    
	}


	private getUnencryptedViewData(): string {
		return super.getViewData();
	}

	override getViewData(): string {
		// something is reading the data.. maybe to save it

		if (this.isSavingInProgress) {
			const data = this.pendingEncryptedData ?? this.encryptedData;
			if ( data == null ) {
				throw new Error('encryptedData is unexpectedly null');
			}
			// Expose the pending ciphertext to the writer without marking it as saved.
			return JsonFileEncoding.encode( data );
		}
		
		if (this.autoLocked) return this.encryptedData ? JsonFileEncoding.encode(this.encryptedData) : '';
		// not saving, so return the unencrypted view data
		return this.getUnencryptedViewData();
	}

	private setUnencryptedViewData(data: string, clear: boolean): void {
		//console.debug('setUnencryptedViewData', {data, clear});
		this.cachedUnencryptedData = data;
		super.setViewData(data, clear);
	}

	override setViewData(data: string, clear: boolean): void {
		if (this.autoLocked) return;
		// something is setting the view data, perhaps from reading from the
		// file... or some other plugin is adding some markdown

		//console.debug('setViewData', {data, clear});

		if ( this.file == null ) {
			console.debug( 'View data will not be set because file is null' )
			return;
		}

		if ( this.isLoadingFileInProgress ){
			return;
		}
		const request = ++this.viewDataRequest;
		const file = this.file;

		try{
			console.debug( 'View is being set with encoded FileData, trying to decode', {data} );
			if (this.passwordAndHint == null){
				console.error('passwordAndHint == null');
				return;
			}
			const newEncoded = JsonFileEncoding.decode(data);
			if (this.pendingEncryptedData != null
				&& JsonFileEncoding.encode(newEncoded) === JsonFileEncoding.encode(this.pendingEncryptedData)){
				// Ignore our own pending write: its new password is not committed yet,
				// and the editor may already contain newer edits.
				return;
			}
			
			FileDataHelper.decrypt( newEncoded, this.passwordAndHint.password ).then( decryptedText => {
				if (request !== this.viewDataRequest || this.file !== file) return;
				if ( decryptedText == null ){
					console.debug('View was being set with encoded data but the decryption failed, closing view');
					this.isSavingEnabled = false; // don't overwrite the data when we detach
					this.leaf.detach();
					return;
				}
				this.setUnencryptedViewData(decryptedText, clear);
			}).catch( (reason:unknown) => {
				if (request !== this.viewDataRequest || this.file !== file) return;
				console.error('Failed to decrypt the data that was set to the view', reason);
				new Notice('Failed to decrypt the data that was set to the view');
			});
		}catch{
			this.dataWasChangedSinceLastSave = true;
			this.setUnencryptedViewData(data, clear);
			return;
		}

	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		if (this.autoLocked) return;
		const position = this.isSavingEnabled && typeof state === 'object' && state !== null
			&& 'mode' in state && (state.mode === 'source' || state.mode === 'preview') && state.mode !== this.getMode()
			? {
				...this.getEphemeralState(),
				// Reading view omits the inactive editor's selection from its state.
				cursor: { from: this.editor.getCursor('anchor'), to: this.editor.getCursor('head') },
			} : null;
		if ( typeof state === 'object' && state != null && 'mode' in state && state.mode == 'preview' ){
			await this.save(); // save before preview
		}
		this.isSavingEnabled = false;
		try{
			await super.setState(state, result);
			if (this.autoLocked) return;
			super.setViewData(this.cachedUnencryptedData, false);
			// Reinjecting plaintext reloads the document; restore the position through
			// MarkdownView so each mode can apply its own cursor and scroll handling.
			if (position) this.setEphemeralState(position);
		}finally{
			this.isSavingEnabled = true;
		}
		//console.debug('setState done');
	}

	override save(clear?: boolean): Promise<void> {
		console.debug('save', { clear });
		if ( this.isSavingInProgress ) {
			console.debug('Saving was prevented because another save is in progress, Obsidian will try again later if the content changed.');
			return Promise.resolve();
		}

		this.saveInProgress = this.encryptAndSave( clear );
		return this.saveInProgress;
	}

	private async encryptAndSave(clear?: boolean, newPasswordAndHint?: PasswordAndHint): Promise<void> {

		this.isSavingInProgress = true;
		this.setViewBusy( true );
		try{
			
			const file = this.file;
			if (file == null){
				console.debug('Saving was prevented beacuse there is no file loaded in the view yet');
				return;
			}

			if ( !ENCRYPTED_FILE_EXTENSIONS.includes( file.extension ) ){
				console.debug('Saving was prevented because the file is not an encrypted file');
				return;
			}

			if (!this.isSavingEnabled){
				if (this.passwordAndHint == null){
					console.debug('Saving was prevented because the file was not yet loaded with a password');
				}else{
					console.debug('Saving was prevented because it was explicitly disabled');
				}
				return;
			}

			if (this.passwordAndHint == null){
				console.debug('Saving was prevented beacuse there is no password set');
				return;
			}
			const passwordAndHint = newPasswordAndHint ?? this.passwordAndHint;
			
			const unencryptedDataToSave = this.getUnencryptedViewData();
			// If the file was opened from an older encryption format, rewrite it as v3 on the next save.
			const needsVersionUpgrade = this.encryptedData != null && this.encryptedData.version !== FileDataHelper.DEFAULT_VERSION;
			
			if (
				newPasswordAndHint == null
				&& !needsVersionUpgrade
				&& !this.dataWasChangedSinceLastSave
				&& this.cachedUnencryptedData.length == unencryptedDataToSave.length
				&& this.cachedUnencryptedData == unencryptedDataToSave
			){
				console.debug('Saving was prevented because the data was not changed');
				return;
			}

			// Keep the note dirty until both encryption and the disk write succeed.
			this.dataWasChangedSinceLastSave = true;

			// build up-to-date encrypted data
			const encryptedDataToSave = await FileDataHelper.encrypt(
				passwordAndHint.password,
				passwordAndHint.hint,
				unencryptedDataToSave
			);
			if (newPasswordAndHint && (
				this.file !== file || !this.isSavingEnabled || !ENCRYPTED_FILE_EXTENSIONS.includes(file.extension)
			)){
				throw new Error('The note is no longer available for changing its password');
			}
			this.pendingEncryptedData = encryptedDataToSave;

			// call the real save.. which will call getViewData... getViewData will
			// decide whether to return encrypted or unencrypted data (encrypted
			// in this case becase this.isSavingInProgress is true)
			await super.save(clear);

			this.encryptedData = encryptedDataToSave;
			this.cachedUnencryptedData = unencryptedDataToSave;
			if (newPasswordAndHint){
				// Commit before releasing the save lock so subsequent saves use the new key.
				this.passwordAndHint = newPasswordAndHint;
				if (!this.autoLocked) SessionPasswordService.putByFile(newPasswordAndHint, file);
			}
			this.dataWasChangedSinceLastSave = this.getUnencryptedViewData() !== unencryptedDataToSave;

		} finally{
			this.pendingEncryptedData = null;
			this.isSavingInProgress = false;
			this.setViewBusy( false );
		}
		
	}

	autoLockAndClose() {
		if (this.autoLocked) return;
		this.autoLocked = true;
		this.contentEl.inert = true;
		this.contentEl.hide();
		++this.viewDataRequest;
		this.passwordModal?.close();
		if (this.file) SessionPasswordService.clearForFile(this.file);
		void this.finishAutoLock();
	}

	private async finishAutoLock() {
		try {
			while (this.isSavingInProgress) await this.saveInProgress;
			if (this.passwordAndHint && !this.isUnlocking) {
				// save() can return early during a mode switch or another write.
				if (!this.isSavingEnabled) throw new Error('View is still changing state');
				await this.save();
				if (this.dataWasChangedSinceLastSave || this.getUnencryptedViewData() !== this.cachedUnencryptedData) {
					throw new Error('Pending changes');
				}
			}
			this.isSavingEnabled = false;
			this.leaf.detach();
			this.passwordAndHint = null;
			this.cachedUnencryptedData = '';
		} catch {
			// Keep the editor and its unsaved changes hidden until the write succeeds.
			const retry = this.containerEl.createEl('button', { text: 'Locked. Save failed. Retry saving before closing.' });
			retry.addEventListener('click', () => {
				retry.remove();
				void this.finishAutoLock();
			}, { once: true });
		}
	}

	lockAndClose() {
		if (this.autoLocked) return;
		this.detachSafely();
		if ( this.file != null ){
			SessionPasswordService.clearForFile( this.file );
		}
	}

	async changePassword(): Promise<void> {
		if (this.isChangingPassword || this.autoLocked) return;
		if (this.file == null){
			console.debug('Unable to change password beacuse there is no file loaded in the view yet');
			return;
		}

		const file = this.file;
		this.isChangingPassword = true;
		try{
			const pwm = new PluginPasswordModal(
				this.app,
				`Change password for "${file.basename}"`,
				true,
				true,
				await SessionPasswordService.getByFile( file ),
				SessionPasswordService.getLevel() === SessionPasswordService.LevelKeychain
					? SessionPasswordService.keychainPasswordChangeExplanation : undefined
			);
			if (this.autoLocked) return;
			this.passwordModal = pwm;
			const newPwh = await pwm.openAsync();

			while (this.isSavingInProgress) await this.saveInProgress;
			if (
				this.autoLocked || this.file !== file || !this.isSavingEnabled || this.passwordAndHint == null
				|| !ENCRYPTED_FILE_EXTENSIONS.includes(file.extension)
			){
				throw new Error('The note is no longer available for changing its password');
			}

			// Stage the new credentials for this write; commit them only when it succeeds.
			this.saveInProgress = this.encryptAndSave(undefined, newPwh);
			await this.saveInProgress;

			new Notice( 'Password changed' );
		} catch {
			new Notice( 'Password wasn\'t changed' );
		} finally {
			this.passwordModal = undefined;
			this.isChangingPassword = false;
		}
	}


}
