/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { approvalModes, decide, parseRules, rulesTemplate, wildcard, type ApprovalRule } from './approval';
import { CommandWatcher } from './commandWatcher';
import type { DiffViewer } from './diffViewer';
import { contextFromEditor, contextFromResource, contextFromWorkspacePath, imageExtensions, imagePreview, isImagePath, openContext } from './editorContext';
import { EngineClient, freeProviderId, workspaceDirectory, type EngineAssistantContent, type EngineError, type EngineEvent, type EngineEventData, type EngineFileChange, type EngineFileDiff, type EngineMessage, type EngineModel, type EnginePermission, type EnginePromptFile, type EngineStoredFile, type EngineRevert, type EngineSession, type EngineToolState } from './engineClient';
import type { EngineManager } from './engineManager';
import { filesWithCrlf, restoreCrlf } from './lineEndings';
import type { AgentMode, ApprovalMode, AssistantPart, ChatEvent, ChatTurn, ContextItem, ExtensionMessage, ModelOption, ModelRef, PermissionDecision, PermissionRequest, RevertState, SessionSummary, ToolStatus, ToolStep } from './protocol';

const activeSessionKey = 'aisAgent.activeSession';
const lastModelKey = 'aisAgent.lastModel';
const lastModeKey = 'aisAgent.lastMode';
/** Saved per project, so trusting the agent in one project does not trust it in another. */
const approvalKey = 'aisAgent.approval';
/** The engine announces model changes in bursts; wait for the burst to end before reloading. */
const modelReloadDelayMs = 300;
const maxInputLength = 4_000;
const maxOutputLength = 20_000;
/** How many files an `@` mention suggests. */
const fileMatchLimit = 12;

/**
 * Requests the user allowed for the rest of a conversation: an action, and the patterns its
 * resources must match (the same patterns "always allow" would save for the project).
 */
interface SessionRule {
	readonly action: string;
	readonly patterns: readonly RegExp[];
}

/** Changes to a tool step; fields left out keep their previous value. */
interface ToolUpdate {
	readonly name?: string;
	readonly status: ToolStatus;
	readonly input?: Record<string, unknown>;
	readonly output?: string;
	readonly hasDiff?: boolean;
	readonly stoppable?: boolean;
	readonly exitCode?: number;
}

/**
 * Runs conversations with the engine: the session list, the open conversation and its live
 * updates. The panel only displays what this class sends it.
 */
export class ChatController implements vscode.Disposable {

	private client: EngineClient | undefined;
	private streamCancellation: vscode.CancellationTokenSource | undefined;
	private panel: ((message: ExtensionMessage) => void) | undefined;
	private sessions: SessionSummary[] = [];
	private activeId: string | undefined;
	private readonly toolSteps = new Map<string, ToolStep>();
	/** What the agent passed to each running tool call, in every conversation. */
	private readonly toolInputs = new Map<string, Record<string, unknown>>();
	/** The assistant message each tool step belongs to. */
	private readonly toolMessages = new Map<string, string>();
	private loadGeneration = 0;
	private models: ModelOption[] = [];
	private defaultModel: ModelRef | undefined;
	private readonly sessionModels = new Map<string, ModelRef>();
	private readonly sessionModes = new Map<string, AgentMode>();
	private readonly hiddenSessions = new Set<string>();
	private modelReload: ReturnType<typeof setTimeout> | undefined;
	private readonly onDidChangeModelsEmitter = new vscode.EventEmitter<void>();
	/** Fires when the list of available models changes. */
	readonly onDidChangeModels = this.onDidChangeModelsEmitter.event;
	/** File patches of edit steps, for opening their diffs. */
	private readonly toolFiles = new Map<string, readonly EngineFileChange[]>();
	private readonly permissions = new Map<string, { readonly sessionId: string; readonly request: PermissionRequest; readonly files: readonly EngineFileDiff[] }>();
	private readonly sessionRules = new Map<string, SessionRule[]>();
	/** Tool calls whose command the user stopped. */
	private readonly stoppedTools = new Set<string>();
	/** IDs of the open conversation's user turns, in order; live turns use their inbox ID. */
	private userTurnIds: string[] = [];
	private revert: RevertState | undefined;
	/** Whether the panel has loaded and can receive messages. */
	private panelReady = false;
	/** Context to add to the prompt box once the panel has loaded. */
	private pendingContext: { items: readonly ContextItem[]; prefill?: string }[] = [];
	private readonly commands = new CommandWatcher((toolId, output) => this.onCommandOutput(toolId, output));
	private readonly disposables: vscode.Disposable[] = [this.onDidChangeModelsEmitter, this.commands];

	constructor(
		private readonly engine: EngineManager,
		private readonly workspaceState: vscode.Memento,
		private readonly globalState: vscode.Memento,
		private readonly diffs: DiffViewer,
		private readonly log: vscode.LogOutputChannel,
		/** The name the user's added providers were saved under, such as "NVIDIA NIM". */
		private readonly savedProviderName: (id: string) => string | undefined,
		/** The custom approval rules. Kept outside the project, so a project cannot bring its own. */
		private readonly approvalRulesPath: string,
	) {
		this.activeId = workspaceState.get<string>(activeSessionKey);
		this.disposables.push(engine.onDidChangeState(() => this.onEngineStateChanged()));
		this.onEngineStateChanged();
	}

	/**
	 * Connects the panel. Returns a disposable that disconnects it.
	 */
	attachPanel(post: (message: ExtensionMessage) => void): vscode.Disposable {
		this.panel = post;
		this.panelReady = false;
		return new vscode.Disposable(() => {
			if (this.panel === post) {
				this.panel = undefined;
				this.panelReady = false;
			}
		});
	}

	/**
	 * Sends the session list and the open conversation to a panel that has just loaded.
	 */
	async refreshPanel(): Promise<void> {
		this.panelReady = true;
		this.postSessions();
		this.postModels();
		this.postMode();
		for (const { items, prefill } of this.pendingContext.splice(0)) {
			this.postToPanel({ type: 'addContext', items, prefill });
		}
		await this.loadTranscript();
	}

	/**
	 * Adds files or lines to the prompt box, and optionally text to the prompt.
	 */
	addContext(items: readonly ContextItem[], prefill?: string): void {
		if (this.panel && this.panelReady) {
			this.postToPanel({ type: 'addContext', items, prefill });
		} else {
			this.pendingContext.push({ items, prefill });
		}
	}

	/**
	 * Adds the active editor's selection, or its whole file, to the prompt box.
	 */
	addEditorContext(): void {
		const editor = vscode.window.activeTextEditor;
		if (!editor) {
			void vscode.window.showInformationMessage(vscode.l10n.t("Open a file to add it to the prompt."));
			return;
		}
		this.addContext([contextFromEditor(editor)]);
	}

	/**
	 * Lets the user pick files, or images, from anywhere on the computer to add to the prompt.
	 */
	async attachFiles(images: boolean): Promise<void> {
		const root = workspaceDirectory();
		const picked = await vscode.window.showOpenDialog({
			title: images ? vscode.l10n.t("Add Images to the Prompt") : vscode.l10n.t("Add Files to the Prompt"),
			openLabel: vscode.l10n.t("Add"),
			canSelectMany: true,
			canSelectFiles: true,
			canSelectFolders: !images,
			defaultUri: root ? vscode.Uri.file(root) : undefined,
			filters: images ? { [vscode.l10n.t("Images")]: [...imageExtensions] } : undefined,
		});
		if (picked?.length) {
			await this.attachUris(picked.map(uri => uri.toString()));
		}
	}

	/**
	 * Adds files dropped on the panel, or picked in a dialog.
	 */
	async attachUris(uris: readonly string[]): Promise<void> {
		const items: ContextItem[] = [];
		for (const value of uris) {
			let uri: vscode.Uri;
			try {
				uri = vscode.Uri.parse(value, true);
			} catch {
				continue;
			}
			const item = contextFromResource(uri);
			if (item) {
				items.push(isImagePath(uri.fsPath) ? { ...item, image: true, preview: await imagePreview(uri.fsPath) } : item);
			}
		}
		if (items.length) {
			this.addContext(items);
		}
	}

	/**
	 * Files matching an `@` mention that is being typed.
	 */
	async findFiles(query: string): Promise<void> {
		let items: ContextItem[] = [];
		try {
			const paths = await this.client?.findFiles(query, fileMatchLimit) ?? [];
			items = paths.map(contextFromWorkspacePath).filter((item): item is ContextItem => !!item);
		} catch (error) {
			this.log.warn(`File search failed: ${error instanceof Error ? error.message : String(error)}`);
		}
		this.postToPanel({ type: 'fileMatches', query, items });
	}

	async openContext(uri: string): Promise<void> {
		await this.run(() => openContext(uri));
	}

	/**
	 * Models the user can pick, from every connected provider.
	 */
	get availableModels(): readonly ModelOption[] {
		return this.models;
	}

	newSession(): void {
		this.setActive(undefined);
		this.postSessions();
		this.postModels();
		this.postMode();
		void this.loadTranscript();
	}

	selectSession(id: string): void {
		this.setActive(id);
		this.postSessions();
		this.postModels();
		this.postMode();
		void this.loadTranscript();
	}

	/**
	 * Switches the open conversation between Chat (read-only) and Agent, or picks the mode for
	 * the next new conversation. The choice is remembered for new conversations.
	 */
	async selectMode(mode: AgentMode): Promise<void> {
		void this.globalState.update(lastModeKey, mode);
		const client = this.client;
		const sessionId = this.activeId;
		if (!client || !sessionId) {
			this.postMode();
			return;
		}
		const previous = this.sessionModes.get(sessionId);
		this.sessionModes.set(sessionId, mode);
		this.postMode();
		try {
			await client.setSessionAgent(sessionId, engineAgent(mode));
		} catch (error) {
			if (previous) {
				this.sessionModes.set(sessionId, previous);
			} else {
				this.sessionModes.delete(sessionId);
			}
			this.postMode();
			this.showError(error);
		}
	}

	/**
	 * Chooses who approves the agent's actions in this project. Requests already waiting are
	 * decided again.
	 */
	async selectApproval(mode: ApprovalMode): Promise<void> {
		if (!approvalModes.includes(mode)) {
			return;
		}
		if (mode === 'full') {
			const confirm = vscode.l10n.t("Turn On Full Access");
			const choice = await vscode.window.showWarningMessage(
				vscode.l10n.t("Let AIS Agent do anything without asking?"),
				{ modal: true, detail: vscode.l10n.t("In this project, the agent will change files and run any command on your computer without asking you. Commands can delete files anywhere, and not everything can be undone. It stays on until you choose another option.") },
				confirm,
			);
			if (choice !== confirm) {
				return;
			}
		}
		await this.workspaceState.update(approvalKey, mode);
		this.log.info(`Approval mode: ${mode}`);
		this.postMode();
		if (mode === 'custom' && !await fs.promises.access(this.approvalRulesPath).then(() => true, () => false)) {
			await this.editApprovalRules();
		}
		const client = this.client;
		const sessionId = this.activeId;
		if (client && sessionId) {
			await this.run(async () => {
				for (const permission of await client.listPermissions(sessionId)) {
					await this.autoDecide(sessionId, permission);
				}
			});
		}
	}

	/**
	 * Opens the custom approval rules, creating the file the first time.
	 */
	async editApprovalRules(): Promise<void> {
		await this.run(async () => {
			await fs.promises.mkdir(path.dirname(this.approvalRulesPath), { recursive: true });
			await fs.promises.writeFile(this.approvalRulesPath, rulesTemplate, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
				if (error.code !== 'EEXIST') {
					throw error;
				}
			});
			await vscode.window.showTextDocument(vscode.Uri.file(this.approvalRulesPath));
		});
	}

	private approvalMode(): ApprovalMode {
		const saved = this.workspaceState.get<ApprovalMode>(approvalKey);
		return saved && approvalModes.includes(saved) ? saved : 'manual';
	}

	/**
	 * Reads the custom rules. With a file that cannot be used, every action asks.
	 */
	private async approvalRules(): Promise<readonly ApprovalRule[]> {
		try {
			return parseRules(await fs.promises.readFile(this.approvalRulesPath, 'utf8'));
		} catch (error) {
			this.log.warn(`Approval rules: ${errorMessage(error)}`);
			this.postNotice(vscode.l10n.t("Your approval rules file could not be used, so the agent asks about everything. {0}", errorMessage(error)), 'error');
			return [];
		}
	}

	/**
	 * Switches the open conversation to another model, or picks the model for the next new
	 * conversation. The choice is remembered for new conversations.
	 */
	async selectModel(model: ModelRef): Promise<void> {
		const ref = { providerID: model.providerID, id: model.id };
		void this.globalState.update(lastModelKey, ref);
		const client = this.client;
		const sessionId = this.activeId;
		if (!client || !sessionId) {
			this.postModels();
			return;
		}
		const previous = this.sessionModels.get(sessionId);
		this.sessionModels.set(sessionId, ref);
		this.postModels();
		try {
			await client.setSessionModel(sessionId, ref);
		} catch (error) {
			if (previous) {
				this.sessionModels.set(sessionId, previous);
			} else {
				this.sessionModels.delete(sessionId);
			}
			this.postModels();
			this.showError(error);
		}
	}

	/**
	 * Keeps a session out of the conversation list, such as the one a provider test uses.
	 */
	hideSession(id: string): void {
		this.hiddenSessions.add(id);
		if (this.sessions.some(s => s.id === id)) {
			this.sessions = this.sessions.filter(s => s.id !== id);
			this.postSessions();
		}
	}

	async renameSession(id = this.activeId): Promise<void> {
		const client = this.client;
		const session = this.sessions.find(s => s.id === id);
		if (!client || !session) {
			return;
		}
		const title = await vscode.window.showInputBox({
			title: vscode.l10n.t("Rename Conversation"),
			value: session.title,
			validateInput: value => value.trim() ? undefined : vscode.l10n.t("Enter a name."),
		});
		if (!title?.trim()) {
			return;
		}
		await this.run(() => client.renameSession(session.id, title.trim()));
	}

	async deleteSession(id = this.activeId): Promise<void> {
		const client = this.client;
		const session = this.sessions.find(s => s.id === id);
		if (!client || !session) {
			return;
		}
		const deleteAction = vscode.l10n.t("Delete");
		const choice = await vscode.window.showWarningMessage(
			vscode.l10n.t("Delete the conversation \"{0}\"?", session.title),
			{ modal: true, detail: vscode.l10n.t("This cannot be undone.") },
			deleteAction,
		);
		if (choice !== deleteAction) {
			return;
		}
		await this.run(async () => {
			await client.deleteSession(session.id);
			this.removeSession(session.id);
		});
	}

	async sendPrompt(text: string, context: readonly ContextItem[] = []): Promise<void> {
		const client = this.client;
		if (!client || !text.trim()) {
			return;
		}
		await this.run(async () => {
			if (this.activeId && this.revert) {
				// Continuing from an undo makes it final: the undone turns are deleted.
				await client.commitRevert(this.activeId);
				this.revert = undefined;
				await this.loadTranscript();
			}
			if (!this.activeId) {
				const mode = this.selectedMode();
				const session = await client.createSession(this.selectedModel(), engineAgent(mode));
				this.sessionModes.set(session.id, mode);
				this.upsertSession(session);
				this.setActive(session.id);
				this.postSessions();
				this.postToPanel({ type: 'transcript', sessionId: session.id, turns: [], busy: true, permissions: [], revert: undefined });
			}
			const files = promptFiles(text, context);
			if (files.length) {
				this.log.info(`Sending with ${files.length} attached: ${files.map(file => file.name).join(', ')}`);
			}
			await client.sendPrompt(this.activeId!, text, files);
		});
	}

	async stop(): Promise<void> {
		const client = this.client;
		const sessionId = this.activeId;
		if (client && sessionId) {
			await this.run(() => client.interrupt(sessionId));
		}
	}

	async replyPermission(requestId: string, decision: PermissionDecision): Promise<void> {
		const client = this.client;
		const sessionId = this.activeId;
		if (!client || !sessionId) {
			return;
		}
		this.log.info(`Permission ${requestId}: user chose "${decision}".`);
		const pending = this.permissions.get(requestId);
		if (decision === 'session' && pending) {
			const rules = this.sessionRules.get(sessionId) ?? [];
			const patterns = pending.request.save.length ? pending.request.save : pending.request.resources;
			rules.push({ action: pending.request.action, patterns: patterns.map(wildcard) });
			this.sessionRules.set(sessionId, rules);
			this.log.info(`Allowed for this conversation: ${pending.request.action} ${patterns.join(', ')}`);
		}
		await this.run(() => client.replyPermission(sessionId, requestId, decision === 'session' ? 'once' : decision));
	}

	/**
	 * Opens the change an edit step made in the diff editor.
	 */
	async openDiff(toolId: string): Promise<void> {
		for (const file of this.toolFiles.get(toolId) ?? []) {
			if (file.patch) {
				await this.run(() => this.diffs.showApplied(file.file, file.patch!));
			}
		}
	}

	/**
	 * Opens the change the agent asks permission for in the diff editor.
	 */
	async reviewPermission(requestId: string, file: string): Promise<void> {
		const change = this.permissions.get(requestId)?.files.find(f => f.file === file);
		if (change) {
			await this.run(() => this.diffs.showProposed(change.file, change.patch));
		}
	}

	/**
	 * Ends one running command. The agent is told first, so it does not simply run it again.
	 */
	async stopCommand(toolId: string): Promise<void> {
		const client = this.client;
		const sessionId = this.activeId;
		const shellId = this.commands.shellId(toolId);
		if (!client || !sessionId || !shellId) {
			return;
		}
		const command = this.toolSteps.get(toolId)?.title ?? '';
		this.stoppedTools.add(toolId);
		this.log.info(`Stopping command ${shellId}: ${command}`);
		await this.run(async () => {
			await client.sendPrompt(sessionId, vscode.l10n.t("I stopped the command \"{0}\". Do not run it again unless I ask.", command));
			await client.stopShell(shellId);
		});
	}

	/**
	 * Undoes the conversation from a user turn on: its messages and the files the agent changed.
	 * The undo can be reversed with {@link redo} until the next prompt.
	 */
	async undoFrom(turnId: string | undefined): Promise<void> {
		const client = this.client;
		const sessionId = this.activeId;
		if (!client || !sessionId) {
			return;
		}
		await this.run(async () => {
			if ((await client.listActiveSessionIds()).has(sessionId)) {
				void vscode.window.showInformationMessage(vscode.l10n.t("Stop the agent before undoing its changes."));
				return;
			}
			const users = (await client.listMessages(sessionId)).filter(m => m.type === 'user');
			const target = turnId === undefined
				? users[users.length - 1]
				: users.find(m => m.id === turnId) ?? users[this.userTurnIds.indexOf(turnId)];
			const last = users[users.length - 1];
			if (!target || !last) {
				return;
			}
			const root = workspaceDirectory();
			const changed = await client.diffTurns(sessionId, target.id, last.id).catch(() => []);
			const crlf = await filesWithCrlf(changed.map(f => f.file), root);
			const revert = await client.stageRevert(sessionId, target.id);
			const files = revert.files?.map(f => f.file) ?? [];
			const restored = await restoreCrlf(files, crlf, root);
			this.log.info(`Undid conversation from ${target.id}: ${files.length} files restored${restored.length ? `, CRLF kept for ${restored.join(', ')}` : ''}.`);
			await this.loadTranscript();
		});
	}

	/**
	 * Brings back what the last undo removed.
	 */
	async redo(): Promise<void> {
		const client = this.client;
		const sessionId = this.activeId;
		if (client && sessionId && this.revert) {
			await this.run(async () => {
				await client.clearRevert(sessionId);
				this.log.info('Undo reversed.');
				await this.loadTranscript();
			});
		}
	}

	/**
	 * Lets the user remove actions they chose to always allow in this project.
	 */
	async manageAllowedActions(): Promise<void> {
		const client = this.client;
		if (!client) {
			void vscode.window.showWarningMessage(vscode.l10n.t("The AIS Agent engine is not running."));
			return;
		}
		await this.run(async () => {
			const projectId = await client.projectId();
			const saved = projectId ? await client.listSavedPermissions(projectId) : [];
			if (!saved.length) {
				void vscode.window.showInformationMessage(vscode.l10n.t("No actions are always allowed in this project."));
				return;
			}
			const picked = await vscode.window.showQuickPick(saved.map(permission => ({ label: permission.resource, description: permission.action, permission })), {
				title: vscode.l10n.t("Always-Allowed Actions"),
				placeHolder: vscode.l10n.t("Select the actions the agent should ask about again"),
				canPickMany: true,
			});
			for (const item of picked ?? []) {
				await client.removeSavedPermission(item.permission.id);
				this.log.info(`Removed saved permission: ${item.permission.action} ${item.permission.resource}`);
			}
		});
	}

	dispose(): void {
		clearTimeout(this.modelReload);
		this.streamCancellation?.cancel();
		this.streamCancellation?.dispose();
		vscode.Disposable.from(...this.disposables).dispose();
	}

	private onEngineStateChanged(): void {
		const connection = this.engine.state.kind === 'ready' ? this.engine.connection : undefined;
		this.streamCancellation?.cancel();
		this.streamCancellation?.dispose();
		this.streamCancellation = undefined;
		this.client = undefined;
		this.commands.clear();
		this.models = [];
		this.defaultModel = undefined;
		this.postModels();
		this.onDidChangeModelsEmitter.fire();
		if (!connection) {
			return;
		}
		const client = new EngineClient(connection, workspaceDirectory());
		const cancellation = new vscode.CancellationTokenSource();
		this.client = client;
		this.streamCancellation = cancellation;
		void client.streamEvents(
			event => this.onEngineEvent(event),
			() => void this.reloadAfterConnect(client),
			cancellation.token,
		);
	}

	/**
	 * Runs after the event stream (re)connects: anything that happened while it was down is
	 * picked up by reloading the list and the open conversation.
	 */
	private async reloadAfterConnect(client: EngineClient): Promise<void> {
		this.log.info('Connected to the engine event stream.');
		try {
			const sessions = await client.listSessions();
			if (client !== this.client) {
				return;
			}
			for (const session of sessions) {
				if (session.model) {
					this.sessionModels.set(session.id, { providerID: session.model.providerID, id: session.model.id });
				}
				if (session.agent) {
					this.sessionModes.set(session.id, modeOfAgent(session.agent));
				}
			}
			this.sessions = sessions.filter(s => !this.hiddenSessions.has(s.id)).map(toSummary);
			this.sortSessions();
			if (this.activeId && !this.sessions.some(s => s.id === this.activeId)) {
				this.setActive(undefined);
			}
			this.postSessions();
			this.postMode();
			await Promise.all([this.loadTranscript(), this.loadModels(client)]);
		} catch (error) {
			this.log.error(`Could not load conversations: ${errorMessage(error)}`);
		}
	}

	private scheduleModelReload(): void {
		clearTimeout(this.modelReload);
		this.modelReload = setTimeout(() => {
			if (this.client) {
				void this.loadModels(this.client);
			}
		}, modelReloadDelayMs);
	}

	/**
	 * Loads the models of the connected providers. Right after start-up the engine may still be
	 * setting up the folder and return none; it sends `model.updated` when they are ready.
	 */
	private async loadModels(client: EngineClient): Promise<void> {
		try {
			const [models, providers, defaultModel] = await Promise.all([
				client.listModels(),
				client.listProviders(),
				client.defaultModel().catch(() => undefined),
			]);
			if (client !== this.client) {
				return;
			}
			const providerNames = new Map(providers.map(p => [p.id, p.name]));
			// The engine's own hosted service: shown by what it offers, not by its brand.
			providerNames.set(freeProviderId, vscode.l10n.t("Free Models"));
			this.models = models
				.map(model => toModelOption(model, this.savedProviderName(model.providerID) ?? providerNames.get(model.providerID) ?? model.providerID))
				.sort((a, b) => a.providerName.localeCompare(b.providerName) || a.name.localeCompare(b.name));
			this.defaultModel = defaultModel ? { providerID: defaultModel.providerID, id: defaultModel.id } : undefined;
			this.log.info(`Models available: ${this.models.length} from ${new Set(this.models.map(m => m.providerID)).size} providers.`);
			this.postModels();
			this.onDidChangeModelsEmitter.fire();
		} catch (error) {
			this.log.error(`Could not load models: ${errorMessage(error)}`);
		}
	}

	/**
	 * The model of the open conversation, or the one a new conversation will start with.
	 */
	private selectedModel(): ModelRef | undefined {
		if (this.activeId) {
			const current = this.sessionModels.get(this.activeId);
			if (current) {
				return current;
			}
		} else {
			const last = this.globalState.get<ModelRef>(lastModelKey);
			if (last && this.models.some(m => sameModel(m, last))) {
				return last;
			}
		}
		const fallback = this.defaultModel;
		if (fallback && this.models.some(m => sameModel(m, fallback))) {
			return fallback;
		}
		return this.models[0];
	}

	/**
	 * The mode of the open conversation, or the one a new conversation will start with.
	 */
	private selectedMode(): AgentMode {
		const current = this.activeId ? this.sessionModes.get(this.activeId) : undefined;
		return current ?? this.globalState.get<AgentMode>(lastModeKey) ?? 'agent';
	}

	private postMode(): void {
		this.postToPanel({ type: 'mode', mode: this.selectedMode(), approval: this.approvalMode() });
	}

	private postModels(): void {
		const selected = this.selectedModel();
		this.postToPanel({ type: 'models', models: this.models, selected: selected ? { providerID: selected.providerID, id: selected.id } : undefined });
	}

	private async loadTranscript(): Promise<void> {
		const generation = ++this.loadGeneration;
		const client = this.client;
		const sessionId = this.activeId;
		this.toolSteps.clear();
		this.toolFiles.clear();
		this.commands.clear();
		this.userTurnIds = [];
		this.revert = undefined;
		if (!client || !sessionId) {
			this.postToPanel({ type: 'transcript', sessionId: undefined, turns: [], busy: false, permissions: [], revert: undefined });
			return;
		}
		try {
			const [messages, active, permissions, session] = await Promise.all([
				client.listMessages(sessionId),
				client.listActiveSessionIds(),
				client.listPermissions(sessionId),
				client.getSession(sessionId),
			]);
			if (generation !== this.loadGeneration) {
				return;
			}
			const busy = active.has(sessionId);
			this.revert = toRevertState(session.revert);
			this.userTurnIds = messages.filter(m => m.type === 'user').map(m => m.id);
			const turns = this.toTurns(messages, busy);
			this.postToPanel({
				type: 'transcript',
				sessionId,
				turns,
				busy,
				permissions: permissions.map(p => this.trackPermission(sessionId, p)),
				revert: this.revert,
			});
			if (busy) {
				this.watchRunningCommands(client, messages);
			}
			// Requests made while the panel was not listening. Answering one removes its card.
			for (const permission of permissions) {
				await this.autoDecide(sessionId, permission);
			}
		} catch (error) {
			this.log.error(`Could not load the conversation: ${errorMessage(error)}`);
		}
	}

	private onEngineEvent(event: EngineEvent): void {
		const data = event.data ?? {};
		const sessionId = data.sessionID;

		switch (event.type) {
			case 'permission.asked':
				this.log.info(`Permission asked (${data.id}): ${data.action} ${data.resources?.join(', ') ?? ''}`);
				break;
			case 'session.tool.called':
				if (data.id && data.input) {
					this.toolInputs.set(data.id, data.input);
				}
				break;
			case 'session.tool.success':
			case 'session.tool.failed':
				if (data.id) {
					this.toolInputs.delete(data.id);
				}
				break;
			case 'permission.replied':
				this.log.info(`Permission answered (${data.requestID}): ${data.reply}`);
				break;
		}

		switch (event.type) {
			case 'model.updated':
			case 'provider.updated':
			case 'integration.updated':
				this.scheduleModelReload();
				return;
			case 'session.model.selected':
				if (sessionId && data.model) {
					this.sessionModels.set(sessionId, { providerID: data.model.providerID, id: data.model.id });
					if (sessionId === this.activeId) {
						this.postModels();
						if (data.previous && !sameModel(data.previous, data.model)) {
							this.postNotice(vscode.l10n.t("Switched to {0}.", this.modelName(data.model)), 'info');
						}
					}
				}
				return;
			case 'permission.asked':
				if (sessionId && data.id) {
					void this.onPermissionAsked(sessionId, { ...data, id: data.id });
				}
				return;
			case 'session.revert.staged':
			case 'session.revert.cleared':
			case 'session.revert.committed':
				if (sessionId && sessionId === this.activeId) {
					this.revert = event.type === 'session.revert.staged' ? toRevertState(data.revert) : undefined;
					this.postToPanel({ type: 'chatEvent', sessionId, event: { type: 'revert', revert: this.revert } });
				}
				return;
			case 'session.created':
			case 'session.renamed':
				if (sessionId && !this.hiddenSessions.has(sessionId)) {
					this.upsertSession({ id: sessionId, title: data.title, time: { created: Date.now(), updated: Date.now() } });
					this.postSessions();
				}
				return;
			case 'session.deleted':
				if (sessionId) {
					this.removeSession(sessionId);
				}
				return;
		}

		if (!sessionId || sessionId !== this.activeId) {
			return;
		}
		const chatEvent = this.toChatEvent(event.type, data);
		if (chatEvent) {
			this.postToPanel({ type: 'chatEvent', sessionId, event: chatEvent });
		}
	}

	private toChatEvent(type: string, data: EngineEventData): ChatEvent | undefined {
		const messageId = data.assistantMessageID ?? '';
		switch (type) {
			case 'session.inbox.enqueued':
				if (data.item?.type === 'user' && data.inboxID) {
					if (!this.userTurnIds.includes(data.inboxID)) {
						this.userTurnIds.push(data.inboxID);
					}
					return { type: 'userMessage', id: data.inboxID, text: data.item.payload?.text ?? '', context: storedContext(data.item.payload?.files) };
				}
				return undefined;
			case 'session.execution.started':
				return { type: 'busy', busy: true };
			case 'session.execution.succeeded':
				return { type: 'busy', busy: false };
			case 'session.execution.interrupted':
				this.postNotice(vscode.l10n.t("Stopped."), 'info');
				return { type: 'busy', busy: false };
			case 'session.execution.failed':
				this.postNotice(failureText(data.error), 'error');
				return { type: 'busy', busy: false };
			case 'session.step.failed':
				return data.error?.type === 'aborted' ? undefined : { type: 'notice', id: `step-${messageId}`, text: failureText(data.error), severity: 'error' };
			case 'session.text.delta':
			case 'session.reasoning.delta': {
				const kind = type === 'session.text.delta' ? 'text' : 'reasoning';
				return { type: 'textDelta', messageId, partId: partId(kind, data.ordinal ?? 0), kind, delta: data.delta ?? '' };
			}
			case 'session.tool.input.started':
				return this.updateTool(messageId, data.id, { name: data.name ?? '', status: 'running' });
			case 'session.tool.called':
				return this.updateTool(messageId, data.id, { status: 'running', input: data.input });
			case 'session.tool.progress': {
				const shellId = data.metadata?.shellID;
				if (!data.id || !shellId || !this.client) {
					return undefined;
				}
				this.commands.watch(this.client, data.id, shellId);
				return this.updateTool(messageId, data.id, { status: 'running', stoppable: true });
			}
			case 'session.tool.success':
				return this.finishTool(messageId, data.id, 'completed', data, toolOutput(data));
			case 'session.tool.failed': {
				const stopped = !!data.id && this.stoppedTools.has(data.id);
				return this.finishTool(messageId, data.id, 'error', data, stopped ? vscode.l10n.t("Stopped by you.") : data.error?.message ?? toolOutput(data));
			}
			case 'permission.replied':
				return data.requestID ? { type: 'permissionResolved', id: data.requestID } : undefined;
		}
		return undefined;
	}

	/**
	 * Merges a tool update with what is already known about that tool call.
	 */
	private updateTool(messageId: string, toolId: string | undefined, update: ToolUpdate): ChatEvent | undefined {
		if (!toolId) {
			return undefined;
		}
		const previous = this.toolSteps.get(toolId);
		const name = update.name || previous?.name || '';
		const step: ToolStep = {
			kind: 'tool',
			id: toolId,
			name,
			status: update.status,
			title: update.input ? toolTitle(name, update.input) : previous?.title ?? name,
			input: update.input ? formatInput(update.input) : previous?.input,
			output: update.output ?? previous?.output,
			hasDiff: update.hasDiff ?? previous?.hasDiff,
			stoppable: update.status === 'running' && (update.stoppable ?? previous?.stoppable),
			exitCode: update.exitCode ?? previous?.exitCode,
		};
		this.toolSteps.set(toolId, step);
		this.toolMessages.set(toolId, messageId);
		return { type: 'toolUpdate', messageId, step };
	}

	private finishTool(messageId: string, toolId: string | undefined, status: ToolStatus, data: EngineEventData, output: string | undefined): ChatEvent | undefined {
		if (!toolId) {
			return undefined;
		}
		this.commands.unwatch(toolId);
		const files = data.metadata?.files?.filter(file => !!file.patch);
		if (files?.length) {
			this.toolFiles.set(toolId, files);
		}
		return this.updateTool(messageId, toolId, { status, output, hasDiff: !!files?.length, exitCode: nonZero(data.metadata?.exit) });
	}

	/**
	 * Shows a running command's output as it arrives.
	 */
	private onCommandOutput(toolId: string, output: string): void {
		const messageId = this.toolMessages.get(toolId);
		const sessionId = this.activeId;
		if (!messageId || !sessionId || this.toolSteps.get(toolId)?.status !== 'running') {
			return;
		}
		const event = this.updateTool(messageId, toolId, { status: 'running', output: tail(output, maxOutputLength) });
		if (event) {
			this.postToPanel({ type: 'chatEvent', sessionId, event });
		}
	}

	/**
	 * After a reload while the agent works, follows the output of commands that are still running.
	 */
	private watchRunningCommands(client: EngineClient, messages: readonly EngineMessage[]): void {
		for (const message of messages) {
			if (message.type !== 'assistant') {
				continue;
			}
			for (const item of message.content) {
				const shellId = item.type === 'tool' && item.state.status === 'running' ? item.state.metadata?.shellID : undefined;
				if (item.type === 'tool' && shellId) {
					this.toolMessages.set(item.id, message.id);
					this.commands.watch(client, item.id, shellId);
				}
			}
		}
	}

	/**
	 * Remembers a permission request so its diff can be shown and its "allow" patterns applied.
	 */
	private trackPermission(sessionId: string, permission: EnginePermission): PermissionRequest {
		const files = (permission.metadata?.files ?? []).flatMap(f => f.patch ? [{ ...f, patch: f.patch }] : []);
		const request: PermissionRequest = {
			id: permission.id,
			action: permission.action,
			resources: permission.resources ?? [],
			save: permission.save ?? [],
			files: files.map(f => ({ path: f.file, additions: f.additions ?? 0, deletions: f.deletions ?? 0 })),
		};
		this.permissions.set(permission.id, { sessionId, request, files });
		return request;
	}

	/**
	 * Answers a new request, or shows it when the user must decide.
	 */
	private async onPermissionAsked(sessionId: string, data: EngineEventData & { readonly id: string }): Promise<void> {
		const permission: EnginePermission = { id: data.id, sessionID: sessionId, action: data.action ?? '', resources: data.resources, save: data.save, metadata: data.metadata, source: data.source };
		if (!await this.autoDecide(sessionId, permission) && sessionId === this.activeId) {
			this.postToPanel({ type: 'chatEvent', sessionId, event: { type: 'permissionAsked', request: this.trackPermission(sessionId, permission) } });
		}
	}

	/**
	 * Answers a request that the user already allowed for this conversation, or that the approval
	 * mode decides. Returns whether it did. Chat mode is read-only, so there the user decides.
	 */
	private async autoDecide(sessionId: string, permission: EnginePermission): Promise<boolean> {
		const resources = permission.resources ?? [];
		const allowed = (this.sessionRules.get(sessionId) ?? []).some(rule =>
			rule.action === permission.action && resources.every(resource => rule.patterns.some(pattern => pattern.test(resource))));
		const mode = this.sessionModes.get(sessionId) === 'agent' ? this.approvalMode() : 'manual';
		const decision = allowed ? 'allow' : decide(mode, { action: permission.action, resources, input: this.toolInputs.get(permission.source?.id ?? '') }, workspaceDirectory(), mode === 'custom' ? await this.approvalRules() : []);
		const client = this.client;
		if (decision === 'ask' || !client) {
			return false;
		}
		this.log.info(`Permission ${permission.id}: ${decision} (${allowed ? 'allowed for this conversation' : `${mode} approval`}): ${permission.action} ${resources.join(', ')}`);
		try {
			await client.replyPermission(sessionId, permission.id, decision === 'allow' ? 'once' : 'reject');
			return true;
		} catch (error) {
			// The user can still answer it in the panel.
			this.showError(error);
			return false;
		}
	}

	/**
	 * Converts stored messages to turns. When the session is not running, steps that never
	 * finished (for example because the engine restarted) are shown as stopped.
	 */
	private toTurns(messages: readonly EngineMessage[], busy: boolean): ChatTurn[] {
		const turns: ChatTurn[] = [];
		for (const message of messages) {
			switch (message.type) {
				case 'user':
					turns.push({ kind: 'user', id: message.id, text: message.text, context: storedContext(message.files) });
					break;
				case 'assistant':
					turns.push({ kind: 'assistant', id: message.id, parts: this.toParts(message.content, busy) });
					if (message.error && message.error.type !== 'aborted') {
						turns.push({ kind: 'notice', id: `error-${message.id}`, text: failureText(message.error), severity: 'error' });
					}
					break;
				case 'model-switched':
					turns.push({ kind: 'notice', id: message.id, text: vscode.l10n.t("Switched to {0}.", this.modelName(message.model)), severity: 'info' });
					break;
				case 'idle':
					if (message.outcome === 'interrupted') {
						turns.push({ kind: 'notice', id: message.id, text: vscode.l10n.t("Stopped."), severity: 'info' });
					} else if (message.outcome === 'failed') {
						// The failed step usually reported the same error already.
						const text = failureText(message.error);
						const previous = turns[turns.length - 1];
						if (previous?.kind !== 'notice' || previous.text !== text) {
							turns.push({ kind: 'notice', id: message.id, text, severity: 'error' });
						}
					}
					break;
			}
		}
		return turns;
	}

	private toParts(content: readonly EngineAssistantContent[], busy: boolean): AssistantPart[] {
		const parts: AssistantPart[] = [];
		let texts = 0;
		let reasonings = 0;
		for (const item of content) {
			if (item.type === 'text') {
				parts.push({ kind: 'text', id: partId('text', texts++), text: item.text });
			} else if (item.type === 'reasoning') {
				parts.push({ kind: 'reasoning', id: partId('reasoning', reasonings++), text: item.text });
			} else if (item.type === 'tool') {
				const input = item.state.input ?? {};
				if (busy && item.state.status === 'running') {
					this.toolInputs.set(item.id, input);
				}
				const files = item.state.metadata?.files?.filter(file => !!file.patch);
				if (files?.length) {
					this.toolFiles.set(item.id, files);
				}
				const step: ToolStep = {
					kind: 'tool',
					id: item.id,
					name: item.name,
					status: item.state.status === 'completed' ? 'completed' : item.state.status === 'error' || !busy ? 'error' : 'running',
					title: toolTitle(item.name, input),
					input: formatInput(input),
					output: item.state.status === 'error' ? item.state.error?.message : toolOutput(item.state),
					hasDiff: !!files?.length,
					stoppable: busy && item.state.status === 'running' && !!item.state.metadata?.shellID,
					exitCode: nonZero(item.state.metadata?.exit),
				};
				this.toolSteps.set(step.id, step);
				parts.push(step);
			}
		}
		return parts;
	}

	private modelName(model: ModelRef): string {
		return this.models.find(m => sameModel(m, model))?.name ?? model.id;
	}

	private postNotice(text: string, severity: 'info' | 'error'): void {
		if (this.activeId) {
			this.postToPanel({ type: 'chatEvent', sessionId: this.activeId, event: { type: 'notice', id: `notice-${Date.now()}`, text, severity } });
		}
	}

	private upsertSession(session: EngineSession): void {
		const summary = toSummary(session);
		const index = this.sessions.findIndex(s => s.id === session.id);
		if (index >= 0) {
			this.sessions[index] = { ...this.sessions[index], title: session.title ? summary.title : this.sessions[index].title };
		} else {
			this.sessions.push(summary);
		}
		this.sortSessions();
	}

	private removeSession(id: string): void {
		this.sessions = this.sessions.filter(s => s.id !== id);
		if (this.activeId === id) {
			this.setActive(undefined);
			void this.loadTranscript();
		}
		this.postSessions();
	}

	private sortSessions(): void {
		this.sessions.sort((a, b) => b.updated - a.updated);
	}

	private setActive(id: string | undefined): void {
		this.activeId = id;
		void this.workspaceState.update(activeSessionKey, id);
	}

	private postSessions(): void {
		this.postToPanel({ type: 'sessions', sessions: this.sessions, activeId: this.activeId });
	}

	private postToPanel(message: ExtensionMessage): void {
		this.panel?.(message);
	}

	private async run(action: () => Promise<void>): Promise<void> {
		try {
			await action();
		} catch (error) {
			this.showError(error);
		}
	}

	private showError(error: unknown): void {
		const message = errorMessage(error);
		this.log.error(message);
		void vscode.window.showErrorMessage(vscode.l10n.t("AIS Agent: {0}", message));
	}
}

/**
 * Chat mode uses the engine's read-only planning agent; Agent mode its default agent.
 */
function engineAgent(mode: AgentMode): string {
	return mode === 'chat' ? 'plan' : 'build';
}

function modeOfAgent(agent: string): AgentMode {
	return agent === 'plan' ? 'chat' : 'agent';
}

function toSummary(session: EngineSession): SessionSummary {
	return {
		id: session.id,
		title: session.title || vscode.l10n.t("New conversation"),
		updated: session.time.updated ?? session.time.created,
	};
}

function partId(kind: 'text' | 'reasoning', ordinal: number): string {
	return `${kind === 'text' ? 't' : 'r'}${ordinal}`;
}

function toRevertState(revert: EngineRevert | undefined): RevertState | undefined {
	return revert ? { messageId: revert.messageID, files: revert.files?.map(f => f.file) ?? [] } : undefined;
}

function nonZero(exit: number | null | undefined): number | undefined {
	return typeof exit === 'number' && exit !== 0 ? exit : undefined;
}

function tail(text: string, max: number): string {
	return text.length > max ? `…\n${text.slice(-max)}` : text;
}

function sameModel(a: ModelRef, b: ModelRef): boolean {
	return a.providerID === b.providerID && a.id === b.id;
}

/**
 * Models of the OpenCode service that cost nothing need no key; their prompts go to OpenCode.
 */
function toModelOption(model: EngineModel, providerName: string): ModelOption {
	const free = model.providerID === 'opencode' && !!model.cost?.length && model.cost.every(cost => !cost.input && !cost.output);
	const images = !!model.capabilities?.input?.includes('image');
	return { providerID: model.providerID, id: model.id, name: model.name || model.id, providerName, free, images };
}

/**
 * A short description of what a tool call does, for its collapsed row.
 */
function toolTitle(name: string, input: Record<string, unknown>): string {
	for (const key of ['path', 'filePath', 'file']) {
		const filePath = input[key];
		if (typeof filePath === 'string' && filePath) {
			const root = workspaceDirectory();
			return root && path.isAbsolute(filePath) ? path.relative(root, filePath) || filePath : filePath;
		}
	}
	for (const key of ['command', 'pattern', 'query', 'url', 'description']) {
		const value = input[key];
		if (typeof value === 'string' && value) {
			return value.split('\n')[0];
		}
	}
	return name;
}

function formatInput(input: Record<string, unknown>): string | undefined {
	if (!Object.keys(input).length) {
		return undefined;
	}
	return truncate(JSON.stringify(input, undefined, 2), maxInputLength);
}

type ToolResult = Pick<EngineToolState, 'content' | 'metadata'>;

function toolOutput(state: ToolResult): string | undefined {
	const patches = state.metadata?.files?.map(file => file.patch).filter((patch): patch is string => !!patch);
	if (patches?.length) {
		return truncate(patches.join('\n'), maxOutputLength);
	}
	const text = state.content?.map(item => item.text ?? '').join('\n').trim();
	return text ? truncate(text, maxOutputLength) : undefined;
}

function failureText(error: EngineError | undefined): string {
	return vscode.l10n.t("The agent stopped with an error: {0}", error?.message ?? error?.type ?? vscode.l10n.t("unknown error"));
}

function truncate(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}\n…` : text;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * The files to send with a prompt. An item added by an `@` mention is sent only while the
 * prompt still mentions it.
 */
function promptFiles(text: string, context: readonly ContextItem[]): EnginePromptFile[] {
	const files: EnginePromptFile[] = [];
	const seen = new Set<string>();
	for (const item of context) {
		if (seen.has(item.uri)) {
			continue;
		}
		if (item.mentioned) {
			const mention = `@${item.label}`;
			const start = text.indexOf(mention);
			if (start < 0) {
				continue;
			}
			files.push({ uri: item.uri, name: item.label, mention: { start, end: start + mention.length, text: mention } });
		} else {
			files.push({ uri: item.uri, name: item.label });
		}
		seen.add(item.uri);
	}
	return files;
}

/**
 * The files stored with a user message, for display.
 */
function storedContext(files: readonly EngineStoredFile[] | undefined): ContextItem[] | undefined {
	const items = (files ?? []).map(file => ({ uri: file.source?.type === 'uri' && file.source.uri ? file.source.uri : '', label: file.name ?? '' })).filter(item => item.label);
	return items.length ? items : undefined;
}
