/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import type { ChatController } from './chatController';
import { EngineClient, freeProviderId, workspaceDirectory, type EngineIntegration, type EngineMessage } from './engineClient';
import type { EngineManager } from './engineManager';
import type { CatalogProvider, ExtensionMessage, ProviderEntry, ProviderTestState } from './protocol';
import { fetchOpenAiModels, ollamaProviderId, type ProviderStore } from './providerStore';

/** Shown first when adding a provider, in this order. */
const featuredIntegrations = [
	'anthropic', 'openai', 'google', 'openrouter', 'nvidia', 'cline-pass', 'deepseek', 'groq', 'mistral', 'xai',
	'kilo', 'requesty', 'vercel', 'togetherai', 'fireworks-ai', 'huggingface', 'cerebras', 'moonshotai', 'zai',
];

/** Clearer names for engine providers whose own name hides what they are. */
function integrationName(id: string, name: string): string {
	switch (id) {
		case 'nvidia': return vscode.l10n.t("NVIDIA NIM");
		case 'cline-pass': return vscode.l10n.t("Cline (ClinePass)");
		default: return name;
	}
}

interface GatewayPreset {
	readonly label: string;
	readonly detail: string;
	readonly name: string;
	readonly baseUrl: string;
}

/**
 * OpenAI-compatible services the engine has no built-in entry for, mostly gateways and model
 * servers that run on the user's own computer or network. Choosing one fills in its usual address.
 */
/**
 * Services shown as one-click tiles on the Providers tab, with what each is good for.
 */
function popularKeyProviders(): { readonly id: string; readonly name: string; readonly description: string }[] {
	return [
		{ id: 'anthropic', name: 'Anthropic', description: vscode.l10n.t("Claude models") },
		{ id: 'openai', name: 'OpenAI', description: vscode.l10n.t("GPT and o-series models") },
		{ id: 'google', name: 'Google Gemini', description: vscode.l10n.t("Gemini models") },
		{ id: 'openrouter', name: 'OpenRouter', description: vscode.l10n.t("Hundreds of models with one key") },
		{ id: 'nvidia', name: integrationName('nvidia', 'NVIDIA'), description: vscode.l10n.t("Models hosted by NVIDIA") },
		{ id: 'cline-pass', name: integrationName('cline-pass', 'Cline'), description: vscode.l10n.t("Models through a Cline account") },
		{ id: 'deepseek', name: 'DeepSeek', description: vscode.l10n.t("DeepSeek chat and reasoning models") },
		{ id: 'groq', name: 'Groq', description: vscode.l10n.t("Very fast open models") },
		{ id: 'mistral', name: 'Mistral', description: vscode.l10n.t("Mistral and Codestral models") },
		{ id: 'xai', name: 'xAI', description: vscode.l10n.t("Grok models") },
	];
}

function gatewayPresets(): GatewayPreset[] {
	return [
		{ label: 'OmniRoute', name: 'OmniRoute', baseUrl: 'http://localhost:20128/v1', detail: vscode.l10n.t("Local AI gateway that routes to many providers") },
		{ label: 'LiteLLM Proxy', name: 'LiteLLM', baseUrl: 'http://localhost:4000/v1', detail: vscode.l10n.t("Self-hosted gateway for many providers") },
		{ label: vscode.l10n.t("NVIDIA NIM (Self-Hosted)"), name: 'NVIDIA NIM (self-hosted)', baseUrl: 'http://localhost:8000/v1', detail: vscode.l10n.t("A NIM container on your own computer or server") },
		{ label: 'LM Studio', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', detail: vscode.l10n.t("Local models with LM Studio's server turned on") },
		{ label: 'vLLM', name: 'vLLM', baseUrl: 'http://localhost:8000/v1', detail: vscode.l10n.t("Self-hosted model server") },
		{ label: 'llama.cpp', name: 'llama.cpp', baseUrl: 'http://localhost:8080/v1', detail: vscode.l10n.t("llama-server on your computer") },
		{ label: 'Jan', name: 'Jan', baseUrl: 'http://localhost:1337/v1', detail: vscode.l10n.t("Local models with Jan's API server turned on") },
	];
}
const testPrompt = 'Reply with the single word OK.';
const testTimeoutMs = 60_000;
const testPollIntervalMs = 1_000;

/**
 * The Providers screen: adds, tests and removes the services that supply models. Keys go to
 * the provider store; the engine reads them when it starts, so changes restart the engine.
 */
export class ProvidersController implements vscode.Disposable {

	private panel: ((message: ExtensionMessage) => void) | undefined;
	private readonly disposables: vscode.Disposable[] = [];

	constructor(
		private readonly store: ProviderStore,
		private readonly engine: EngineManager,
		private readonly chat: ChatController,
		private readonly log: vscode.LogOutputChannel,
	) {
		this.disposables.push(
			store.onDidChange(() => this.postProviders()),
			chat.onDidChangeModels(() => this.postProviders()),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('aisAgent.ollama') || event.affectsConfiguration('aisAgent.freeModels')) {
					void this.applyChanges();
				}
			}),
		);
	}

	/**
	 * Connects the panel. Returns a disposable that disconnects it.
	 */
	attachPanel(post: (message: ExtensionMessage) => void): vscode.Disposable {
		this.panel = post;
		this.postProviders();
		return new vscode.Disposable(() => {
			if (this.panel === post) {
				this.panel = undefined;
			}
		});
	}

	postProviders(): void {
		this.panel?.({
			type: 'providers',
			providers: this.entries(),
			catalog: this.catalog(),
			ollamaDetected: this.store.ollama.detected,
			freeModels: vscode.workspace.getConfiguration('aisAgent').get<boolean>('freeModels', true),
		});
	}

	/**
	 * Turns the free models on or off for all workspaces.
	 */
	async setFreeModels(enabled: boolean): Promise<void> {
		await vscode.workspace.getConfiguration('aisAgent').update('freeModels', enabled, vscode.ConfigurationTarget.Global);
	}

	/**
	 * Adds a model: to a service added by address, or by connecting a new provider.
	 */
	async addModel(): Promise<void> {
		const custom = this.store.list().filter(provider => provider.kind === 'custom');
		const keyAction = { label: vscode.l10n.t("$(key) Connect a Provider with an API Key…"), detail: vscode.l10n.t("Anthropic, OpenAI, OpenRouter, NVIDIA NIM, Cline and more: their models are added for you") };
		const customAction = { label: vscode.l10n.t("$(server) Add an OpenAI-Compatible Service…"), detail: vscode.l10n.t("OmniRoute, LiteLLM, LM Studio, vLLM or any other service by address") };
		const existing = custom.map(provider => ({ label: vscode.l10n.t("$(add) Add a Model to {0}", provider.name), detail: provider.baseUrl, provider }));
		const picked = await vscode.window.showQuickPick([...existing, keyAction, customAction], {
			title: vscode.l10n.t("Add Model"),
			placeHolder: vscode.l10n.t("Where does the model come from?"),
		});
		if (!picked) {
			return;
		}
		if (picked === keyAction) {
			return this.addProvider();
		}
		if (picked === customAction) {
			return this.addCustomProvider();
		}
		const provider = existing.find(item => item === picked)?.provider;
		if (!provider) {
			return;
		}
		const typed = await vscode.window.showInputBox({
			title: vscode.l10n.t("Add a Model to {0}", provider.name),
			prompt: vscode.l10n.t("The model ID at the service. Separate several with commas."),
			ignoreFocusOut: true,
			validateInput: value => splitList(value).length ? undefined : vscode.l10n.t("Enter at least one model ID."),
		});
		if (!typed) {
			return;
		}
		await this.store.addModels(provider.id, splitList(typed));
		this.log.info(`Models added to ${provider.id}.`);
		await this.applyChanges();
	}

	/**
	 * Connects one of the engine's built-in providers with an API key. With an ID, asks only for
	 * that provider's key.
	 */
	async addProvider(id?: string): Promise<void> {
		const client = this.client();
		if (!client) {
			return;
		}
		let integrations: EngineIntegration[];
		try {
			integrations = await client.listIntegrations();
		} catch (error) {
			this.showError(error);
			return;
		}
		const connected = new Set(this.store.list().map(p => p.id));
		const choices = integrations
			.map(integration => ({ integration, envName: integration.methods.find(m => m.type === 'env')?.names?.[0] }))
			.filter((item): item is { integration: EngineIntegration; envName: string } => !!item.envName)
			.map(item => ({
				label: integrationName(item.integration.id, item.integration.name),
				description: connected.has(item.integration.id) ? vscode.l10n.t("Connected, replace key") : item.envName,
				integration: item.integration,
				envName: item.envName,
			}))
			.sort((a, b) => rank(a.integration.id) - rank(b.integration.id) || a.label.localeCompare(b.label));
		type Choice = typeof choices[number];
		const featured = choices.filter(choice => featuredIntegrations.includes(choice.integration.id));
		const others = choices.filter(choice => !featuredIntegrations.includes(choice.integration.id));
		const items: (Choice | vscode.QuickPickItem)[] = [
			{ label: vscode.l10n.t("Popular"), kind: vscode.QuickPickItemKind.Separator },
			...featured,
			{ label: vscode.l10n.t("All Providers"), kind: vscode.QuickPickItemKind.Separator },
			...others,
		];
		const pickedItem = id ? choices.find(choice => choice.integration.id === id) : await vscode.window.showQuickPick(items, {
			title: vscode.l10n.t("Add Provider"),
			placeHolder: vscode.l10n.t("Choose the service your API key is for"),
			matchOnDescription: true,
		});
		const picked = choices.find(choice => choice === pickedItem);
		if (id && !picked) {
			void vscode.window.showWarningMessage(vscode.l10n.t("This version of the engine does not offer {0}.", id));
		}
		if (!picked) {
			return;
		}
		const key = await vscode.window.showInputBox({
			title: vscode.l10n.t("{0} API Key", picked.label),
			prompt: vscode.l10n.t("The key is stored encrypted on this computer and only passed to the local engine."),
			password: true,
			ignoreFocusOut: true,
			validateInput: value => value.trim() ? undefined : vscode.l10n.t("Enter the API key."),
		});
		if (!key?.trim()) {
			return;
		}
		await this.store.addKeyProvider(picked.integration.id, picked.label, picked.envName, key.trim());
		this.log.info(`Provider added: ${picked.integration.id}.`);
		await this.applyChanges();
	}

	/**
	 * Adds an OpenAI-compatible service by address, such as OmniRoute, LiteLLM or LM Studio.
	 */
	async addCustomProvider(presetName?: string): Promise<void> {
		const title = vscode.l10n.t("Add OpenAI-Compatible Provider");
		const other = { label: vscode.l10n.t("Other Service…"), detail: vscode.l10n.t("Any service with an OpenAI-compatible API") };
		const presets = gatewayPresets();
		const service = presetName ? presets.find(item => item.name === presetName) ?? other : await vscode.window.showQuickPick<GatewayPreset | typeof other>([...presets, other], {
			title,
			placeHolder: vscode.l10n.t("Choose the service, or Other for any OpenAI-compatible API"),
			matchOnDetail: true,
		});
		if (!service) {
			return;
		}
		const preset = presets.find(item => item === service);
		const name = await vscode.window.showInputBox({
			title,
			prompt: vscode.l10n.t("A name for the provider, for example LM Studio."),
			value: preset?.name,
			ignoreFocusOut: true,
			validateInput: value => value.trim() ? undefined : vscode.l10n.t("Enter a name."),
		});
		if (!name?.trim()) {
			return;
		}
		const baseUrl = await vscode.window.showInputBox({
			title,
			prompt: vscode.l10n.t("The API address, usually ending in /v1."),
			value: preset?.baseUrl,
			placeHolder: 'http://127.0.0.1:1234/v1',
			ignoreFocusOut: true,
			validateInput: value => isHttpUrl(value.trim()) ? undefined : vscode.l10n.t("Enter an address starting with http:// or https://."),
		});
		if (!baseUrl?.trim()) {
			return;
		}
		const key = await vscode.window.showInputBox({
			title,
			prompt: vscode.l10n.t("The API key. Leave it empty if the service needs none."),
			password: true,
			ignoreFocusOut: true,
		});
		if (key === undefined) {
			return;
		}
		const url = baseUrl.trim().replace(/\/+$/, '');
		const found = await vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: vscode.l10n.t("Looking up the models of {0}…", name.trim()) },
			() => fetchOpenAiModels(url, key.trim() || undefined),
		);
		let models: readonly string[];
		if (found.length) {
			const picked = await vscode.window.showQuickPick(found.map(id => ({ label: id, picked: true })), {
				title,
				placeHolder: vscode.l10n.t("Choose the models to offer"),
				canPickMany: true,
				ignoreFocusOut: true,
			});
			if (!picked?.length) {
				return;
			}
			models = picked.map(item => item.label);
		} else {
			const typed = await vscode.window.showInputBox({
				title,
				prompt: vscode.l10n.t("The service did not list its models. Enter model IDs, separated by commas."),
				ignoreFocusOut: true,
				validateInput: value => splitList(value).length ? undefined : vscode.l10n.t("Enter at least one model ID."),
			});
			if (!typed) {
				return;
			}
			models = splitList(typed);
		}
		await this.store.addCustomProvider(name.trim(), url, models, key.trim() || undefined);
		this.log.info(`Custom provider added: ${url} with ${models.length} models.`);
		await this.applyChanges();
	}

	async removeProvider(id: string): Promise<void> {
		const provider = this.store.list().find(p => p.id === id);
		if (!provider) {
			return;
		}
		const removeAction = vscode.l10n.t("Remove");
		const choice = await vscode.window.showWarningMessage(
			vscode.l10n.t("Remove the provider \"{0}\"?", provider.name),
			{ modal: true, detail: vscode.l10n.t("Its API key is deleted from this computer.") },
			removeAction,
		);
		if (choice !== removeAction) {
			return;
		}
		await this.store.remove(id);
		this.log.info(`Provider removed: ${id}.`);
		await this.applyChanges();
	}

	/**
	 * Sends a short prompt to the provider's first model in a hidden conversation, to check that
	 * the key and address work.
	 */
	async testProvider(id: string): Promise<void> {
		const post = (state: ProviderTestState) => this.panel?.({ type: 'providerTest', id, state });
		const client = this.client();
		const model = this.chat.availableModels.find(m => m.providerID === id);
		if (!client || !model) {
			post({ status: 'failed', message: vscode.l10n.t("This provider has no models available.") });
			return;
		}
		post({ status: 'testing' });
		let sessionId: string | undefined;
		try {
			const session = await client.createSession(model);
			sessionId = session.id;
			this.chat.hideSession(session.id);
			await client.sendPrompt(session.id, testPrompt);
			const result = await waitForAnswer(client, session.id);
			this.log.info(`Provider test ${id} (${model.id}): ${result ?? 'ok'}`);
			post(result ? { status: 'failed', message: result } : { status: 'ok', model: model.name });
		} catch (error) {
			post({ status: 'failed', message: errorMessage(error) });
		} finally {
			if (sessionId) {
				await client.deleteSession(sessionId).catch(error => this.log.warn(`Could not delete the test conversation: ${errorMessage(error)}`));
			}
		}
	}

	/**
	 * Checks again whether Ollama is running, and restarts the engine if that changed.
	 */
	async refresh(): Promise<void> {
		const before = this.store.ollama;
		const after = await this.store.detectOllama();
		if (before.detected !== after.detected || before.models.join() !== after.models.join()) {
			await this.applyChanges();
		} else {
			this.postProviders();
		}
	}

	dispose(): void {
		vscode.Disposable.from(...this.disposables).dispose();
	}

	/**
	 * Restarts the engine so it picks up changed keys and providers. Asks first if a task is running.
	 */
	private async applyChanges(): Promise<void> {
		this.postProviders();
		const state = this.engine.state.kind;
		if (state !== 'ready' && state !== 'error') {
			return;
		}
		const client = this.client();
		const running = client ? await client.listActiveSessionIds().catch(() => new Set<string>()) : new Set<string>();
		if (running.size) {
			const restartAction = vscode.l10n.t("Restart Now");
			const choice = await vscode.window.showWarningMessage(
				vscode.l10n.t("Restart the engine to use the changed providers?"),
				{ modal: true, detail: vscode.l10n.t("The agent is working on a task, which will be stopped. Otherwise the change applies the next time the engine starts.") },
				restartAction,
			);
			if (choice !== restartAction) {
				return;
			}
		}
		this.log.info('Restarting the engine to apply provider changes.');
		await this.engine.restart();
	}

	private catalog(): CatalogProvider[] {
		const stored = this.store.list();
		const keyed = new Set(stored.map(provider => provider.id));
		const customNames = new Set(stored.filter(provider => provider.kind === 'custom').map(provider => provider.name));
		return [
			...popularKeyProviders().map(item => ({ ...item, kind: 'key' as const, connected: keyed.has(item.id) })),
			...gatewayPresets().map(preset => ({ id: preset.name, name: preset.label, kind: 'custom' as const, description: preset.detail, connected: customNames.has(preset.name) })),
		];
	}

	private entries(): ProviderEntry[] {
		const models = this.chat.availableModels;
		const count = (id: string) => models.filter(m => m.providerID === id).length;
		const entries: ProviderEntry[] = this.store.list().map(provider => ({
			id: provider.id,
			name: provider.name,
			kind: provider.kind,
			detail: provider.kind === 'key' ? provider.keyHint : provider.baseUrl,
			modelCount: count(provider.id),
			removable: true,
		}));
		const listed = new Set(entries.map(e => e.id));
		const ollama = this.store.ollama;
		if (ollama.detected) {
			listed.add(ollamaProviderId);
			entries.push({ id: ollamaProviderId, name: vscode.l10n.t("Ollama (local)"), kind: 'ollama', detail: this.store.ollamaUrl, modelCount: count(ollamaProviderId), removable: false });
		}
		if (!listed.has(freeProviderId) && models.some(m => m.free)) {
			listed.add(freeProviderId);
			entries.push({ id: freeProviderId, name: vscode.l10n.t("Free Models"), kind: 'free', detail: vscode.l10n.t("No key needed"), modelCount: models.filter(m => m.free).length, removable: false });
		}
		// Providers connected through environment variables set outside AIS IDE.
		for (const model of models) {
			if (!listed.has(model.providerID)) {
				listed.add(model.providerID);
				entries.push({ id: model.providerID, name: model.providerName, kind: 'key', detail: vscode.l10n.t("Key set outside AIS IDE"), modelCount: count(model.providerID), removable: false });
			}
		}
		return entries;
	}

	private client(): EngineClient | undefined {
		const connection = this.engine.state.kind === 'ready' ? this.engine.connection : undefined;
		if (!connection) {
			void vscode.window.showWarningMessage(vscode.l10n.t("The AIS Agent engine is not running."));
			return undefined;
		}
		return new EngineClient(connection, workspaceDirectory());
	}

	private showError(error: unknown): void {
		const message = errorMessage(error);
		this.log.error(message);
		void vscode.window.showErrorMessage(vscode.l10n.t("AIS Agent: {0}", message));
	}
}

/**
 * Waits until the test conversation finishes. Returns an error message, or undefined on success.
 */
async function waitForAnswer(client: EngineClient, sessionId: string): Promise<string | undefined> {
	const deadline = Date.now() + testTimeoutMs;
	while (Date.now() < deadline) {
		await new Promise(resolve => setTimeout(resolve, testPollIntervalMs));
		const messages = await client.listMessages(sessionId);
		const idle = messages.find((m): m is Extract<EngineMessage, { type: 'idle' }> => m.type === 'idle');
		if (idle) {
			if (idle.outcome === 'succeeded') {
				return undefined;
			}
			const assistantError = messages.map(m => m.type === 'assistant' ? m.error : undefined).find(e => !!e);
			const error = idle.error ?? assistantError;
			return error?.message ?? error?.type ?? vscode.l10n.t("The provider did not answer.");
		}
	}
	return vscode.l10n.t("No answer within {0} seconds.", testTimeoutMs / 1000);
}

function rank(id: string): number {
	const index = featuredIntegrations.indexOf(id);
	return index >= 0 ? index : featuredIntegrations.length;
}

function isHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:';
	} catch {
		return false;
	}
}

function splitList(value: string): string[] {
	return value.split(',').map(item => item.trim()).filter(item => !!item);
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
