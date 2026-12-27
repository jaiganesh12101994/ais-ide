/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';

/**
 * A provider connected with an API key, using one of the engine's built-in integrations.
 */
interface KeyProvider {
	readonly kind: 'key';
	readonly id: string;
	readonly name: string;
	/** The environment variable the engine reads the key from, such as ANTHROPIC_API_KEY. */
	readonly envName: string;
	readonly keyHint: string;
}

/**
 * An OpenAI-compatible service the user added by address, such as DeepSeek, Groq or LM Studio.
 */
interface CustomProvider {
	readonly kind: 'custom';
	readonly id: string;
	readonly name: string;
	readonly baseUrl: string;
	readonly models: readonly string[];
	readonly keyHint: string;
}

export type StoredProvider = KeyProvider | CustomProvider;

/**
 * What the engine needs at start-up: environment variables holding the keys, and the
 * definitions of custom and local providers.
 */
export interface EngineProviderSettings {
	readonly env: Record<string, string>;
	readonly providers: Record<string, object>;
	readonly disableFreeModels: boolean;
}

export interface OllamaStatus {
	readonly detected: boolean;
	readonly models: readonly string[];
}

const providersKey = 'aisAgent.providers';
const secretPrefix = 'aisAgent.providerKey.';
export const ollamaProviderId = 'ais-ollama';
const ollamaTimeoutMs = 1_500;

/**
 * Keeps the user's providers. API keys live only in VS Code's encrypted secret storage; the
 * rest (names, addresses, which variable to use) is kept in the extension's global state.
 */
export class ProviderStore implements vscode.Disposable {

	private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
	readonly onDidChange = this.onDidChangeEmitter.event;
	private lastOllama: OllamaStatus = { detected: false, models: [] };

	constructor(
		private readonly globalState: vscode.Memento,
		private readonly secrets: vscode.SecretStorage,
	) { }

	get ollama(): OllamaStatus {
		return this.lastOllama;
	}

	get ollamaUrl(): string {
		return ollamaUrl();
	}

	/**
	 * Checks whether Ollama is running and which models it has.
	 */
	async detectOllama(): Promise<OllamaStatus> {
		this.lastOllama = vscode.workspace.getConfiguration('aisAgent').get<boolean>('ollama.enabled', true)
			? await detectOllama(ollamaUrl())
			: { detected: false, models: [] };
		return this.lastOllama;
	}

	list(): readonly StoredProvider[] {
		return this.globalState.get<StoredProvider[]>(providersKey) ?? [];
	}

	async addKeyProvider(id: string, name: string, envName: string, key: string): Promise<void> {
		await this.secrets.store(secretPrefix + id, key);
		await this.save([...this.list().filter(p => p.id !== id), { kind: 'key', id, name, envName, keyHint: hint(key) }]);
	}

	async addCustomProvider(name: string, baseUrl: string, models: readonly string[], key: string | undefined): Promise<void> {
		const id = uniqueCustomId(name, this.list());
		if (key) {
			await this.secrets.store(secretPrefix + id, key);
		}
		await this.save([...this.list(), { kind: 'custom', id, name, baseUrl, models, keyHint: key ? hint(key) : '' }]);
	}

	/**
	 * Adds model IDs to a provider added by address. Models it already offers are skipped.
	 */
	async addModels(id: string, models: readonly string[]): Promise<void> {
		await this.save(this.list().map(provider => provider.kind === 'custom' && provider.id === id
			? { ...provider, models: [...provider.models, ...models.filter(model => !provider.models.includes(model))] }
			: provider));
	}

	async remove(id: string): Promise<void> {
		await this.secrets.delete(secretPrefix + id);
		await this.save(this.list().filter(p => p.id !== id));
	}

	/**
	 * Builds the engine's provider settings, reading keys from secret storage and checking
	 * whether Ollama is running.
	 */
	async engineSettings(): Promise<EngineProviderSettings> {
		const env: Record<string, string> = {};
		const providers: Record<string, object> = {};

		for (const provider of this.list()) {
			const key = await this.secrets.get(secretPrefix + provider.id);
			if (provider.kind === 'key') {
				if (key) {
					env[provider.envName] = key;
				}
			} else {
				const envName = customEnvName(provider.id);
				if (key) {
					env[envName] = key;
				}
				providers[provider.id] = openAiCompatible(provider.name, provider.baseUrl, envName, provider.models);
			}
		}

		const configuration = vscode.workspace.getConfiguration('aisAgent');
		await this.detectOllama();
		if (this.lastOllama.detected && this.lastOllama.models.length) {
			const envName = customEnvName(ollamaProviderId);
			// Ollama ignores the key, but OpenAI-compatible clients require one.
			env[envName] = 'ollama';
			providers[ollamaProviderId] = openAiCompatible(vscode.l10n.t("Ollama (local)"), `${ollamaUrl()}/v1`, envName, this.lastOllama.models);
		}

		return { env, providers, disableFreeModels: !configuration.get<boolean>('freeModels', true) };
	}

	dispose(): void {
		this.onDidChangeEmitter.dispose();
	}

	private async save(providers: StoredProvider[]): Promise<void> {
		await this.globalState.update(providersKey, providers);
		this.onDidChangeEmitter.fire();
	}
}

function openAiCompatible(name: string, baseUrl: string, envName: string, models: readonly string[]): object {
	return {
		name,
		package: '@ai-sdk/openai-compatible',
		env: [envName],
		settings: { baseURL: baseUrl },
		models: Object.fromEntries(models.map(model => [model, { name: model }])),
	};
}

function ollamaUrl(): string {
	return vscode.workspace.getConfiguration('aisAgent').get<string>('ollama.url', 'http://127.0.0.1:11434').replace(/\/+$/, '');
}

/**
 * Asks a local Ollama server which models it has. Returns quickly when Ollama is not running.
 */
async function detectOllama(baseUrl: string): Promise<OllamaStatus> {
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), ollamaTimeoutMs);
	try {
		const response = await fetch(`${baseUrl}/api/tags`, { signal: abort.signal });
		if (!response.ok) {
			return { detected: false, models: [] };
		}
		const result = await response.json() as { models?: readonly { name?: string }[] };
		const models = (result.models ?? []).map(model => model.name).filter((name): name is string => !!name);
		return { detected: true, models };
	} catch {
		return { detected: false, models: [] };
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Lists the models of an OpenAI-compatible service, if it supports `GET /models`.
 */
export async function fetchOpenAiModels(baseUrl: string, key: string | undefined): Promise<string[]> {
	const abort = new AbortController();
	const timer = setTimeout(() => abort.abort(), 10_000);
	try {
		const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/models`, {
			headers: key ? { authorization: `Bearer ${key}` } : {},
			signal: abort.signal,
		});
		if (!response.ok) {
			return [];
		}
		const result = await response.json() as { data?: readonly { id?: string }[] };
		return (result.data ?? []).map(model => model.id).filter((id): id is string => !!id).sort();
	} catch {
		return [];
	} finally {
		clearTimeout(timer);
	}
}

function customEnvName(id: string): string {
	return `AIS_PROVIDER_KEY_${id.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
}

function uniqueCustomId(name: string, existing: readonly StoredProvider[]): string {
	const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'provider';
	let id = `ais-custom-${slug}`;
	for (let n = 2; existing.some(p => p.id === id); n++) {
		id = `ais-custom-${slug}-${n}`;
	}
	return id;
}

/**
 * The last four characters of a key, so the user can tell keys apart without seeing them.
 */
function hint(key: string): string {
	return key.length > 8 ? `…${key.slice(-4)}` : '…';
}
