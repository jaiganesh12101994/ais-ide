/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as vscode from 'vscode';
import type { ChatController } from './chatController';
import type { EngineManager } from './engineManager';
import type { ExtensionMessage, PanelMessage, PanelStrings, PanelView, SettingsTab } from './protocol';
import type { ProvidersController } from './providersController';

/**
 * Hosts the React panel in the right sidebar and connects it to the engine and the chat.
 */
export class ChatViewProvider implements vscode.WebviewViewProvider {

	static readonly viewId = 'aisAgent.chatView';

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly engine: EngineManager,
		private readonly chat: ChatController,
		private readonly providers: ProvidersController,
		private readonly log: vscode.LogOutputChannel,
	) { }

	private post: ((message: ExtensionMessage) => void) | undefined;
	/** A screen asked for before the panel had loaded. */
	private requestedView: ExtensionMessage | undefined;

	/**
	 * Opens the panel on one of its screens: the conversation, History or Settings.
	 */
	async showView(view: PanelView, tab?: SettingsTab): Promise<void> {
		const message: ExtensionMessage = { type: 'showView', view, tab };
		this.requestedView = message;
		await vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
		if (this.post) {
			this.requestedView = undefined;
			this.post(message);
		}
	}

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		const mediaUri = vscode.Uri.joinPath(this.extensionUri, 'media');
		const webview = webviewView.webview;
		webview.options = {
			enableScripts: true,
			localResourceRoots: [mediaUri],
		};
		webview.html = this.renderHtml(webview, mediaUri);

		const post = (message: ExtensionMessage) => void webview.postMessage(message);
		const disposables: vscode.Disposable[] = [
			webview.onDidReceiveMessage((message: PanelMessage) => this.onMessage(post, message)),
			this.engine.onDidChangeState(state => post({ type: 'engineState', state })),
			this.chat.attachPanel(post),
			this.providers.attachPanel(post),
		];
		this.post = post;
		webviewView.onDidDispose(() => {
			if (this.post === post) {
				this.post = undefined;
			}
			vscode.Disposable.from(...disposables).dispose();
		});

		// The engine starts the first time the panel is opened.
		void this.engine.ensureStarted();
	}

	private onMessage(post: (message: ExtensionMessage) => void, message: PanelMessage): void {
		switch (message.type) {
			case 'ready':
				post({ type: 'init', strings: panelStrings(), state: this.engine.state });
				void this.chat.refreshPanel();
				this.providers.postProviders();
				if (this.requestedView) {
					post(this.requestedView);
					this.requestedView = undefined;
				}
				break;
			case 'restartEngine':
				void this.engine.restart();
				break;
			case 'showLog':
				this.log.show();
				break;
			case 'newSession':
				this.chat.newSession();
				break;
			case 'selectSession':
				this.chat.selectSession(message.id);
				break;
			case 'renameSession':
				void this.chat.renameSession(message.id);
				break;
			case 'deleteSession':
				void this.chat.deleteSession(message.id);
				break;
			case 'selectMode':
				void this.chat.selectMode(message.mode);
				break;
			case 'selectApproval':
				void this.chat.selectApproval(message.approval);
				break;
			case 'editApprovalRules':
				void this.chat.editApprovalRules();
				break;
			case 'sendPrompt':
				void this.chat.sendPrompt(message.text, message.context);
				break;
			case 'stop':
				void this.chat.stop();
				break;
			case 'replyPermission':
				void this.chat.replyPermission(message.id, message.decision);
				break;
			case 'selectModel':
				void this.chat.selectModel(message.model);
				break;
			case 'addProvider':
				void this.providers.addProvider(message.id);
				break;
			case 'addCustomProvider':
				void this.providers.addCustomProvider(message.preset);
				break;
			case 'addModel':
				void this.providers.addModel();
				break;
			case 'setFreeModels':
				void this.providers.setFreeModels(message.enabled);
				break;
			case 'manageAllowedActions':
				void this.chat.manageAllowedActions();
				break;
			case 'openExtensionSettings':
				void vscode.commands.executeCommand('workbench.action.openSettings', '@ext:aiside.ais-agent');
				break;
			case 'removeProvider':
				void this.providers.removeProvider(message.id);
				break;
			case 'testProvider':
				void this.providers.testProvider(message.id);
				break;
			case 'refreshProviders':
				void this.providers.refresh();
				break;
			case 'openDiff':
				void this.chat.openDiff(message.toolId);
				break;
			case 'reviewPermission':
				void this.chat.reviewPermission(message.id, message.path);
				break;
			case 'stopCommand':
				void this.chat.stopCommand(message.toolId);
				break;
			case 'undoFrom':
				void this.chat.undoFrom(message.messageId);
				break;
			case 'undoLast':
				void this.chat.undoFrom(undefined);
				break;
			case 'redo':
				void this.chat.redo();
				break;
			case 'addEditorContext':
				this.chat.addEditorContext();
				break;
			case 'attachFiles':
				void this.chat.attachFiles(message.images);
				break;
			case 'attachUris':
				void this.chat.attachUris(message.uris);
				break;
			case 'findFiles':
				void this.chat.findFiles(message.query);
				break;
			case 'openContext':
				void this.chat.openContext(message.uri);
				break;
			case 'editProjectRules':
				void vscode.commands.executeCommand('aisAgent.editProjectRules');
				break;
		}
	}

	private renderHtml(webview: vscode.Webview, mediaUri: vscode.Uri): string {
		const nonce = crypto.randomBytes(16).toString('base64');
		const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, 'index.js'));
		const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, 'styles.css'));
		const csp = [
			`default-src 'none'`,
			`style-src ${webview.cspSource}`,
			`font-src ${webview.cspSource}`,
			`img-src ${webview.cspSource} https: data:`,
			`script-src 'nonce-${nonce}'`,
		].join('; ');

		return `<!DOCTYPE html>
<html lang="${vscode.env.language}">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="${csp}">
	<meta name="viewport" content="width=device-width, initial-scale=1.0">
	<link rel="stylesheet" href="${styleUri}">
</head>
<body>
	<div id="root"></div>
	<script type="module" nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
	}
}

function panelStrings(): PanelStrings {
	return {
		title: vscode.l10n.t("AIS Agent"),
		statusStarting: vscode.l10n.t("Starting engine…"),
		statusReady: vscode.l10n.t("Engine ready"),
		statusStopped: vscode.l10n.t("Engine stopped"),
		statusMissing: vscode.l10n.t("Engine not installed"),
		statusError: vscode.l10n.t("Engine error"),
		restart: vscode.l10n.t("Restart Engine"),
		showLog: vscode.l10n.t("Show Log"),
		newSession: vscode.l10n.t("New Conversation"),
		home: vscode.l10n.t("Back to Home"),
		renameSession: vscode.l10n.t("Rename Conversation"),
		deleteSession: vscode.l10n.t("Delete Conversation"),
		sessionList: vscode.l10n.t("Conversations"),
		untitledSession: vscode.l10n.t("New conversation"),
		emptyTitle: vscode.l10n.t("What should we build?"),
		emptyHint: vscode.l10n.t("Ask a question about your code, or describe a change. You choose what the agent may do without asking."),
		promptPlaceholder: vscode.l10n.t("Ask anything, or @ to add a file. Shift+Enter for a new line."),
		send: vscode.l10n.t("Send"),
		stop: vscode.l10n.t("Stop"),
		working: vscode.l10n.t("Working…"),
		thinking: vscode.l10n.t("Thinking"),
		permissionEdit: vscode.l10n.t("The agent wants to edit:"),
		permissionShell: vscode.l10n.t("The agent wants to run:"),
		permissionOther: vscode.l10n.t("The agent asks for permission:"),
		allowOnce: vscode.l10n.t("Allow"),
		allowAlways: vscode.l10n.t("Always Allow"),
		deny: vscode.l10n.t("Deny"),
		toolInput: vscode.l10n.t("Input"),
		toolOutput: vscode.l10n.t("Output"),
		copy: vscode.l10n.t("Copy"),
		model: vscode.l10n.t("Model"),
		modelsLoading: vscode.l10n.t("Loading models…"),
		freeSuffix: vscode.l10n.t("(free)"),
		providers: vscode.l10n.t("Model Providers"),
		providersTitle: vscode.l10n.t("Model Providers"),
		providersHint: vscode.l10n.t("Add an API key for a service such as OpenRouter, NVIDIA NIM or Cline, or connect a gateway or local server such as OmniRoute or LM Studio. Keys are stored encrypted on this computer and passed only to the local engine."),
		back: vscode.l10n.t("Back to Conversation"),
		addProvider: vscode.l10n.t("Add API Key"),
		addCustomProvider: vscode.l10n.t("Add OpenAI-Compatible"),
		removeProvider: vscode.l10n.t("Remove"),
		testProvider: vscode.l10n.t("Test"),
		testing: vscode.l10n.t("Testing…"),
		testOk: vscode.l10n.t("Works with {0}"),
		testFailed: vscode.l10n.t("Failed: {0}"),
		modelCount: vscode.l10n.t("{0} models"),
		kindKey: vscode.l10n.t("API key"),
		kindCustom: vscode.l10n.t("OpenAI-compatible"),
		kindOllama: vscode.l10n.t("Local"),
		kindFree: vscode.l10n.t("Free"),
		ollamaNotFound: vscode.l10n.t("Ollama was not found. Start Ollama, then refresh, to use its models without a key."),
		refreshProviders: vscode.l10n.t("Refresh"),
		allowSession: vscode.l10n.t("Allow in Conversation"),
		allowSessionHint: vscode.l10n.t("Allow this and similar requests until the conversation ends: {0}"),
		allowAlwaysHint: vscode.l10n.t("Always allow in this project, without asking: {0}"),
		review: vscode.l10n.t("Review"),
		openDiff: vscode.l10n.t("Open Diff"),
		stopCommand: vscode.l10n.t("Stop Command"),
		exitCode: vscode.l10n.t("Exit code {0}"),
		undoFromHere: vscode.l10n.t("Undo from Here"),
		undoLast: vscode.l10n.t("Undo Last Change"),
		redo: vscode.l10n.t("Redo"),
		revertBanner: vscode.l10n.t("Changes from this point are undone ({0} files restored)."),
		revertHint: vscode.l10n.t("Send a message to continue from here, or redo to bring them back."),
		addContext: vscode.l10n.t("Add Current File or Selection"),
		removeContext: vscode.l10n.t("Remove {0}"),
		openContext: vscode.l10n.t("Open {0}"),
		noFilesFound: vscode.l10n.t("No matching files"),
		engineVersion: vscode.l10n.t("Version {0}"),
		starterExplain: vscode.l10n.t("Explain how this project is organized."),
		starterFixTests: vscode.l10n.t("Run the tests and fix any that fail."),
		starterReview: vscode.l10n.t("Review my uncommitted changes for bugs."),
		startersLabel: vscode.l10n.t("Try asking"),
		tipsTitle: vscode.l10n.t("Tips"),
		tipMention: vscode.l10n.t("Type @ to mention a file, or use the paperclip to add your selection."),
		tipAsk: vscode.l10n.t("Right-click code and choose Ask AIS Agent, or use the lightbulb on a problem."),
		tipSafety: vscode.l10n.t("The agent asks before it edits files or runs commands, and you can undo its changes."),
		tipRules: vscode.l10n.t("Tell the agent how to work in this project, in its rules file."),
		editProjectRules: vscode.l10n.t("Edit Project Rules"),
		tipProviders: vscode.l10n.t("Add API keys to use models from other services."),
		modeChat: vscode.l10n.t("Chat"),
		modeChatHint: vscode.l10n.t("Answers questions and plans. Reads your code but never changes it."),
		modeAgent: vscode.l10n.t("Agent"),
		approvalLabel: vscode.l10n.t("How should agent actions be approved?"),
		approvalManual: vscode.l10n.t("Manual Approval"),
		approvalManualHint: vscode.l10n.t("You confirm every edit and command."),
		approvalAuto: vscode.l10n.t("Auto Approval"),
		approvalAutoHint: vscode.l10n.t("Edits in this project and read-only commands go ahead. Asks you about the rest."),
		approvalFull: vscode.l10n.t("Full Access"),
		approvalFullHint: vscode.l10n.t("Runs everything on your computer without asking."),
		approvalCustom: vscode.l10n.t("Custom"),
		approvalCustomHint: vscode.l10n.t("Follows the rules in your rules file."),
		editApprovalRules: vscode.l10n.t("Edit Approval Rules"),
		modeAgentHint: vscode.l10n.t("Writes code, fixes bugs and runs commands, with the approval you choose."),
		modeLabel: vscode.l10n.t("Mode"),
		selectModel: vscode.l10n.t("Select Model"),
		searchModels: vscode.l10n.t("Search models"),
		noModelsFound: vscode.l10n.t("No models match."),
		manageModels: vscode.l10n.t("Manage Models and Providers"),
		recentTitle: vscode.l10n.t("Recent"),
		viewAllHistory: vscode.l10n.t("View All"),
		historyTitle: vscode.l10n.t("History"),
		searchHistory: vscode.l10n.t("Search conversations"),
		noHistory: vscode.l10n.t("No conversations yet. Your conversations appear here."),
		noHistoryMatches: vscode.l10n.t("No conversations match."),
		today: vscode.l10n.t("Today"),
		yesterday: vscode.l10n.t("Yesterday"),
		last7Days: vscode.l10n.t("Previous 7 Days"),
		older: vscode.l10n.t("Older"),
		justNow: vscode.l10n.t("just now"),
		minutesAgo: vscode.l10n.t("{0} min ago"),
		hoursAgo: vscode.l10n.t("{0} h ago"),
		daysAgo: vscode.l10n.t("{0} d ago"),
		settingsTitle: vscode.l10n.t("Settings"),
		tabModels: vscode.l10n.t("Models"),
		tabProviders: vscode.l10n.t("Providers"),
		tabGeneral: vscode.l10n.t("General"),
		modelsHint: vscode.l10n.t("Models from every connected provider. Add a provider or a model to use more."),
		addModel: vscode.l10n.t("Add Model"),
		columnModel: vscode.l10n.t("Model"),
		columnProvider: vscode.l10n.t("Provider"),
		useModel: vscode.l10n.t("Use"),
		inUse: vscode.l10n.t("In use"),
		connectedProviders: vscode.l10n.t("Connected"),
		popularProviders: vscode.l10n.t("Popular Providers"),
		gatewaysAndLocal: vscode.l10n.t("Gateways and Local Servers"),
		connect: vscode.l10n.t("Connect"),
		connected: vscode.l10n.t("Connected"),
		freeModelsSetting: vscode.l10n.t("Free Models"),
		freeModelsSettingHint: vscode.l10n.t("Offer free models that need no key. Prompts sent to them leave your computer."),
		allowedActions: vscode.l10n.t("Always-Allowed Actions"),
		allowedActionsHint: vscode.l10n.t("Actions the agent may take in this project without asking."),
		manage: vscode.l10n.t("Manage"),
		moreSettings: vscode.l10n.t("All AIS Agent Settings"),
		moreSettingsHint: vscode.l10n.t("Ollama address and other options."),
		open: vscode.l10n.t("Open"),
		engineTitle: vscode.l10n.t("Engine"),
		projectRulesHint: vscode.l10n.t("Instructions the agent follows in this project, in AGENTS.md."),
		attach: vscode.l10n.t("Add Context"),
		attachCurrent: vscode.l10n.t("Current File or Selection"),
		attachCurrentHint: vscode.l10n.t("The file open in the editor, or the lines selected in it."),
		attachFiles: vscode.l10n.t("Files and Folders…"),
		attachFilesHint: vscode.l10n.t("Pick any files or folders. You can also type @ in the prompt."),
		attachImages: vscode.l10n.t("Images…"),
		attachImagesHint: vscode.l10n.t("Screenshots or pictures. You can also paste or drop an image into the prompt."),
		pastedImage: vscode.l10n.t("Pasted image {0}"),
		imagesNotSupported: vscode.l10n.t("{0} cannot see images. Choose a model marked as accepting images."),
		fileTooLarge: vscode.l10n.t("{0} is larger than 20 MB and was not added."),
		supportsImages: vscode.l10n.t("Accepts images"),
	};
}
