/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import * as vscode from 'vscode';
import { ChatController } from './chatController';
import { ChatViewProvider } from './chatViewProvider';
import { DiffViewer } from './diffViewer';
import { contextFromEditor, contextFromProblem, contextFromResource, editProjectRules, ProblemActionProvider } from './editorContext';
import { workspaceDirectory } from './engineClient';
import { EngineManager } from './engineManager';
import { ProvidersController } from './providersController';
import type { ContextItem } from './protocol';
import { ProviderStore } from './providerStore';

let engine: EngineManager | undefined;

export function activate(context: vscode.ExtensionContext): void {
	const log = vscode.window.createOutputChannel(vscode.l10n.t("AIS Agent"), { log: true });
	context.subscriptions.push(log);

	const store = new ProviderStore(context.globalState, context.secrets);
	context.subscriptions.push(store);

	engine = new EngineManager(context.extensionPath, context.globalStorageUri.fsPath, () => store.engineSettings(), log);
	context.subscriptions.push(engine);

	const diffs = new DiffViewer(workspaceDirectory);
	context.subscriptions.push(diffs);

	const chat = new ChatController(engine, context.workspaceState, context.globalState, diffs, log, id => store.list().find(p => p.id === id)?.name, path.join(context.globalStorageUri.fsPath, 'approval-rules.json'));
	context.subscriptions.push(chat);

	const providers = new ProvidersController(store, engine, chat, log);
	context.subscriptions.push(providers);

	const provider = new ChatViewProvider(context.extensionUri, engine, chat, providers, log);
	context.subscriptions.push(vscode.window.registerWebviewViewProvider(ChatViewProvider.viewId, provider));

	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.restartEngine', () => engine?.restart()));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.showLog', () => log.show()));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.manageProviders', () => provider.showView('settings', 'providers')));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.newConversation', async () => {
		await provider.showView('chat');
		chat.newSession();
	}));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.showHistory', () => provider.showView('history')));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.showSettings', () => provider.showView('settings')));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.manageAllowedActions', () => chat.manageAllowedActions()));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.undoLastChange', () => chat.undoFrom(undefined)));

	/** Shows the panel and adds context to its prompt box. */
	const addToPrompt = async (items: readonly ContextItem[], prefill?: string) => {
		await vscode.commands.executeCommand(`${ChatViewProvider.viewId}.focus`);
		chat.addContext(items, prefill);
	};
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.askAgent', async () => {
		const editor = vscode.window.activeTextEditor;
		await addToPrompt(editor ? [contextFromEditor(editor)] : []);
	}));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.addFileToPrompt', async (uri?: vscode.Uri, selected?: readonly vscode.Uri[]) => {
		const items = (selected?.length ? selected : uri ? [uri] : []).map(contextFromResource).filter((item): item is ContextItem => !!item);
		await addToPrompt(items);
	}));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.fixProblem', async (uri: vscode.Uri, diagnostic: vscode.Diagnostic) => {
		const { item, prompt } = contextFromProblem(await vscode.workspace.openTextDocument(uri), diagnostic);
		await addToPrompt([item], prompt);
	}));
	context.subscriptions.push(vscode.commands.registerCommand('aisAgent.editProjectRules', () => editProjectRules()));
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider({ scheme: 'file' }, new ProblemActionProvider(), { providedCodeActionKinds: ProblemActionProvider.kinds }));
	context.subscriptions.push(vscode.languages.registerCodeActionsProvider({ scheme: 'untitled' }, new ProblemActionProvider(), { providedCodeActionKinds: ProblemActionProvider.kinds }));

	void showOnFirstLaunch(context.globalState);
}

const introducedKey = 'aisAgent.introduced';

/**
 * Opens the AIS Agent panel the first time AIS IDE starts, even if another view, such as
 * Copilot's chat, would otherwise be shown in the right sidebar.
 */
async function showOnFirstLaunch(globalState: vscode.Memento): Promise<void> {
	if (globalState.get<boolean>(introducedKey)) {
		return;
	}
	await globalState.update(introducedKey, true);
	await vscode.commands.executeCommand('workbench.view.extension.aisAgent');
}

export async function deactivate(): Promise<void> {
	await engine?.stop();
}
