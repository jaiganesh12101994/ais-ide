/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import type { EngineConnection } from './engineManager';

/**
 * The only module that knows OpenCode's HTTP API. Everything else uses these types and calls,
 * so an engine upgrade only needs changes here.
 */

export interface EngineError {
	readonly type?: string;
	readonly message?: string;
}

export interface EngineModelRef {
	readonly providerID: string;
	readonly id: string;
}

export interface EngineSession {
	readonly id: string;
	readonly parentID?: string;
	readonly title?: string;
	readonly model?: EngineModelRef;
	/** The engine agent that answers, such as `build` or the read-only `plan`. */
	readonly agent?: string;
	/** Set while a revert is staged: the conversation from `messageID` on is undone but can be restored. */
	readonly revert?: EngineRevert;
	readonly time: { readonly created: number; readonly updated?: number };
}

/**
 * A file change, as a unified diff patch.
 */
export interface EngineFileDiff {
	readonly file: string;
	readonly patch: string;
	readonly status?: 'added' | 'deleted' | 'modified';
	readonly additions?: number;
	readonly deletions?: number;
}

export interface EngineRevert {
	readonly messageID: string;
	readonly files?: readonly EngineFileDiff[];
}

export interface EngineShellOutput {
	readonly output: string;
	readonly cursor: number;
}

export interface EngineSavedPermission {
	readonly id: string;
	readonly projectID: string;
	readonly action: string;
	readonly resource: string;
}

export interface EngineModel extends EngineModelRef {
	readonly name: string;
	readonly type?: string;
	readonly enabled?: boolean;
	readonly status?: string;
	readonly cost?: readonly { readonly input?: number; readonly output?: number }[];
	/** What the model accepts and produces, such as `text` and `image`. */
	readonly capabilities?: { readonly input?: readonly string[] };
}

export interface EngineProvider {
	readonly id: string;
	readonly name: string;
}

export interface EngineIntegration {
	readonly id: string;
	readonly name: string;
	readonly methods: readonly { readonly type: string; readonly names?: readonly string[] }[];
}

export interface EngineToolContent {
	readonly type: string;
	readonly text?: string;
}

export interface EngineFileChange {
	readonly file: string;
	readonly patch?: string;
	readonly additions?: number;
	readonly deletions?: number;
}

/**
 * Tool metadata: file patches for edits; the shell ID and exit code for commands.
 */
export interface EngineToolMetadata {
	readonly files?: readonly EngineFileChange[];
	readonly shellID?: string;
	readonly exit?: number | null;
}

export interface EngineToolState {
	readonly status: 'streaming' | 'running' | 'completed' | 'error';
	readonly input?: Record<string, unknown>;
	readonly content?: readonly EngineToolContent[];
	readonly metadata?: EngineToolMetadata;
	readonly error?: EngineError;
}

export type EngineAssistantContent =
	| { readonly type: 'text'; readonly text: string }
	| { readonly type: 'reasoning'; readonly text: string }
	| { readonly type: 'tool'; readonly id: string; readonly name: string; readonly state: EngineToolState };

/**
 * The conversation entries AIS Agent shows. The engine stores other kinds too (model switches,
 * compaction and so on); callers ignore any `type` not listed here.
 */
export type EngineMessage =
	| { readonly type: 'user'; readonly id: string; readonly text: string; readonly files?: readonly EngineStoredFile[]; readonly time: { readonly created: number } }
	| { readonly type: 'assistant'; readonly id: string; readonly content: readonly EngineAssistantContent[]; readonly error?: EngineError; readonly time: { readonly created: number } }
	| { readonly type: 'idle'; readonly id: string; readonly outcome: 'succeeded' | 'failed' | 'interrupted'; readonly error?: EngineError; readonly time: { readonly created: number } }
	| { readonly type: 'model-switched'; readonly id: string; readonly model: EngineModelRef; readonly time: { readonly created: number } };

/**
 * A file sent with a prompt. `uri` is a `file:` URL, with `?start=N&end=M` for a range of lines.
 */
export interface EnginePromptFile {
	readonly uri: string;
	readonly name: string;
	/** Where the file is mentioned in the prompt text, as `@path`. */
	readonly mention?: { readonly start: number; readonly end: number; readonly text: string };
}

/**
 * A file stored with a user message. Its content is left out here.
 */
export interface EngineStoredFile {
	readonly name?: string;
	readonly source?: { readonly type: string; readonly uri?: string };
}

export interface EnginePermission {
	readonly id: string;
	readonly sessionID: string;
	readonly action: string;
	readonly resources?: readonly string[];
	/** The patterns "always allow" saves, for example `python -c *`. */
	readonly save?: readonly string[];
	/** For edits: the change the agent wants to make. */
	readonly metadata?: { readonly files?: readonly EngineFileChange[] };
	/** The tool call that needs the permission. */
	readonly source?: { readonly id?: string };
}

/**
 * The fields AIS Agent reads from live events. Which ones are present depends on the event type.
 */
export interface EngineEventData {
	readonly sessionID?: string;
	readonly assistantMessageID?: string;
	readonly id?: string;
	readonly name?: string;
	readonly title?: string;
	readonly inboxID?: string;
	readonly item?: { readonly type?: string; readonly payload?: { readonly text?: string; readonly files?: readonly EngineStoredFile[] } };
	readonly error?: EngineError;
	readonly ordinal?: number;
	readonly delta?: string;
	readonly input?: Record<string, unknown>;
	readonly content?: readonly EngineToolContent[];
	readonly metadata?: EngineToolMetadata;
	readonly action?: string;
	readonly save?: readonly string[];
	readonly revert?: EngineRevert;
	readonly resources?: readonly string[];
	readonly source?: { readonly id?: string };
	readonly requestID?: string;
	readonly reply?: string;
	readonly model?: EngineModelRef;
	readonly previous?: EngineModelRef;
}

/**
 * One event from the engine's live event stream.
 */
export interface EngineEvent {
	readonly type: string;
	readonly data?: EngineEventData;
}

/**
 * The folder conversations run in: the first workspace folder, if it is on disk.
 */
/** The engine's own hosted service, which offers free models without a key. */
export const freeProviderId = 'opencode';

export function workspaceDirectory(): string | undefined {
	const folder = vscode.workspace.workspaceFolders?.[0];
	return folder?.uri.scheme === 'file' ? folder.uri.fsPath : undefined;
}

const reconnectDelayMs = 1_000;
/** The engine returns at most 200 messages per request. */
const messagePageSize = 200;
const maxMessagePages = 25;

export class EngineClient {

	constructor(
		private readonly connection: EngineConnection,
		private readonly directory: string | undefined,
	) { }

	async listSessions(): Promise<EngineSession[]> {
		const query = new URLSearchParams({ limit: '100' });
		if (this.directory) {
			query.set('directory', this.directory);
		}
		const result = await this.request<{ data: EngineSession[] }>('GET', `/api/session?${query}`);
		return result.data.filter(session => !session.parentID);
	}

	async createSession(model?: EngineModelRef, agent?: string): Promise<EngineSession> {
		const body = {
			...(this.directory ? { location: { directory: this.directory } } : {}),
			...(model ? { model: { providerID: model.providerID, id: model.id } } : {}),
			...(agent ? { agent } : {}),
		};
		const result = await this.request<{ data: EngineSession }>('POST', '/api/session', body);
		return result.data;
	}

	async setSessionAgent(sessionId: string, agent: string): Promise<void> {
		await this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/agent`, { agent });
	}

	async setSessionModel(sessionId: string, model: EngineModelRef): Promise<void> {
		await this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/model`, { model: { providerID: model.providerID, id: model.id } });
	}

	/**
	 * Chat models of the providers that are connected. The engine fills this list in the
	 * background after start-up and announces changes with `model.updated` events.
	 */
	async listModels(): Promise<EngineModel[]> {
		const result = await this.request<{ data: EngineModel[] }>('GET', `/api/model?${this.locationQuery()}`);
		return result.data.filter(model => model.enabled !== false && model.status !== 'deprecated');
	}

	async defaultModel(): Promise<EngineModelRef | undefined> {
		const result = await this.request<{ data: EngineModel | null }>('GET', `/api/model/default?${this.locationQuery()}`);
		return result.data ?? undefined;
	}

	async listProviders(): Promise<EngineProvider[]> {
		const result = await this.request<{ data: EngineProvider[] }>('GET', `/api/provider?${this.locationQuery()}`);
		return result.data;
	}

	/**
	 * Every provider the engine knows how to connect, with the environment variables it reads keys from.
	 */
	async listIntegrations(): Promise<EngineIntegration[]> {
		const result = await this.request<{ data: EngineIntegration[] }>('GET', `/api/integration?${this.locationQuery()}`);
		return result.data;
	}

	async renameSession(sessionId: string, title: string): Promise<void> {
		await this.request('PATCH', `/api/session/${encodeURIComponent(sessionId)}`, { title });
	}

	async deleteSession(sessionId: string): Promise<void> {
		await this.request('DELETE', `/api/session/${encodeURIComponent(sessionId)}`);
	}

	/**
	 * Returns the conversation in the order it happened.
	 */
	async listMessages(sessionId: string): Promise<EngineMessage[]> {
		const messages: EngineMessage[] = [];
		let cursor: string | null | undefined;
		for (let page = 0; page < maxMessagePages; page++) {
			const query = new URLSearchParams({ limit: String(messagePageSize) });
			if (cursor) {
				query.set('cursor', cursor);
			}
			const result = await this.request<{ data: EngineMessage[]; cursor?: { next?: string | null } }>('GET', `/api/session/${encodeURIComponent(sessionId)}/message?${query}`);
			messages.push(...result.data);
			cursor = result.cursor?.next;
			if (!cursor || !result.data.length) {
				break;
			}
		}
		return messages.sort((a, b) => a.time.created - b.time.created);
	}

	async listActiveSessionIds(): Promise<Set<string>> {
		const result = await this.request<{ data?: Record<string, object> }>('GET', '/api/session/active');
		return new Set(Object.keys(result.data ?? {}));
	}

	async listPermissions(sessionId: string): Promise<EnginePermission[]> {
		const result = await this.request<{ data?: EnginePermission[] }>('GET', `/api/session/${encodeURIComponent(sessionId)}/permission`);
		return result.data ?? [];
	}

	async sendPrompt(sessionId: string, text: string, files: readonly EnginePromptFile[] = []): Promise<{ id: string }> {
		const body = files.length ? { text, files } : { text };
		const result = await this.request<{ data: { id: string } }>('POST', `/api/session/${encodeURIComponent(sessionId)}/prompt`, body);
		return result.data;
	}

	/**
	 * Fuzzy search for files in the workspace, by path. Returns paths relative to the workspace.
	 */
	async findFiles(query: string, limit: number): Promise<string[]> {
		const params = new URLSearchParams(this.locationQuery());
		params.set('query', query);
		params.set('type', 'file');
		params.set('limit', String(limit));
		const result = await this.request<{ data?: readonly { path: string; type: string }[] }>('GET', `/api/fs/find?${params}`);
		return (result.data ?? []).map(entry => entry.path);
	}

	async interrupt(sessionId: string): Promise<void> {
		await this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/interrupt`);
	}

	async getSession(sessionId: string): Promise<EngineSession> {
		const result = await this.request<{ data: EngineSession }>('GET', `/api/session/${encodeURIComponent(sessionId)}`);
		return result.data;
	}

	/**
	 * Full-file patches of the files changed from the turn of `from` through the turn of `to`.
	 */
	async diffTurns(sessionId: string, from: string, to: string): Promise<EngineFileDiff[]> {
		const query = new URLSearchParams({ from, to });
		const result = await this.request<{ data?: EngineFileDiff[] }>('GET', `/api/session/${encodeURIComponent(sessionId)}/diff?${query}`);
		return result.data ?? [];
	}

	/**
	 * Undoes the conversation from `messageId` on, including its file changes. The undo stays
	 * reversible until it is committed.
	 */
	async stageRevert(sessionId: string, messageId: string): Promise<EngineRevert> {
		const result = await this.request<{ data: EngineRevert }>('POST', `/api/session/${encodeURIComponent(sessionId)}/revert/stage`, { messageID: messageId, files: true });
		return result.data;
	}

	/** Brings back what a staged revert undid. */
	async clearRevert(sessionId: string): Promise<void> {
		await this.request('DELETE', `/api/session/${encodeURIComponent(sessionId)}/revert`);
	}

	/** Makes a staged revert final: the undone messages are deleted. */
	async commitRevert(sessionId: string): Promise<void> {
		await this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/revert/commit`);
	}

	/**
	 * Output of a running command written after `cursor`.
	 */
	async shellOutput(shellId: string, cursor: number): Promise<EngineShellOutput> {
		const query = new URLSearchParams(this.locationQuery());
		query.set('cursor', String(cursor));
		const result = await this.request<{ data: EngineShellOutput }>('GET', `/api/shell/${encodeURIComponent(shellId)}/output?${query}`);
		return result.data;
	}

	/** Ends a running command. */
	async stopShell(shellId: string): Promise<void> {
		await this.request('DELETE', `/api/shell/${encodeURIComponent(shellId)}?${this.locationQuery()}`);
	}

	/** The engine's ID for the project of the workspace folder. */
	async projectId(): Promise<string | undefined> {
		type LocationInfo = { readonly project?: { readonly id?: string } };
		const result = await this.request<LocationInfo & { data?: LocationInfo }>('GET', `/api/location?${this.locationQuery()}`);
		return (result.data ?? result).project?.id;
	}

	/** Actions the user chose to always allow in a project. */
	async listSavedPermissions(projectId: string): Promise<EngineSavedPermission[]> {
		const result = await this.request<{ data?: EngineSavedPermission[] }>('GET', `/api/permission/saved?${new URLSearchParams({ projectID: projectId })}`);
		return result.data ?? [];
	}

	async removeSavedPermission(id: string): Promise<void> {
		await this.request('DELETE', `/api/permission/saved/${encodeURIComponent(id)}`);
	}

	async replyPermission(sessionId: string, requestId: string, decision: 'once' | 'always' | 'reject'): Promise<void> {
		await this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(requestId)}/reply`, { decision });
	}

	/**
	 * Follows the engine's event stream until the token is cancelled, reconnecting if it drops.
	 * `onConnected` runs after every (re)connect, so callers can reload state they may have missed.
	 */
	async streamEvents(onEvent: (event: EngineEvent) => void, onConnected: () => void, token: vscode.CancellationToken): Promise<void> {
		while (!token.isCancellationRequested) {
			const abort = new AbortController();
			const subscription = token.onCancellationRequested(() => abort.abort());
			try {
				const response = await fetch(`${this.connection.baseUrl}/api/event`, {
					headers: { authorization: this.connection.authorization, accept: 'text/event-stream' },
					signal: abort.signal,
				});
				if (!response.ok || !response.body) {
					throw new Error(`Event stream failed with status ${response.status}.`);
				}
				onConnected();
				await readServerSentEvents(response.body, onEvent);
			} catch {
				// Dropped or refused: retry below unless cancelled.
			} finally {
				subscription.dispose();
			}
			if (!token.isCancellationRequested) {
				await new Promise(resolve => setTimeout(resolve, reconnectDelayMs));
			}
		}
	}

	private locationQuery(): string {
		return this.directory ? new URLSearchParams({ 'location[directory]': this.directory }).toString() : '';
	}

	private async request<T = void>(method: string, path: string, body?: object): Promise<T> {
		const response = await fetch(this.connection.baseUrl + path, {
			method,
			headers: {
				authorization: this.connection.authorization,
				'content-type': 'application/json',
			},
			body: body ? JSON.stringify(body) : undefined,
		});
		const text = await response.text();
		if (!response.ok) {
			throw new Error(`${method} ${path.split('?')[0]} failed with status ${response.status}: ${text.slice(0, 300)}`);
		}
		return (text ? JSON.parse(text) : undefined) as T;
	}
}

async function readServerSentEvents(body: ReadableStream<Uint8Array>, onEvent: (event: EngineEvent) => void): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	for (; ;) {
		const { value, done } = await reader.read();
		if (done) {
			return;
		}
		buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
		let boundary: number;
		while ((boundary = buffer.indexOf('\n\n')) >= 0) {
			const block = buffer.slice(0, boundary);
			buffer = buffer.slice(boundary + 2);
			const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
			if (!data) {
				continue;
			}
			try {
				const event = JSON.parse(data) as EngineEvent;
				if (typeof event?.type === 'string') {
					onEvent(event);
				}
			} catch {
				// Not JSON (keep-alive or comment): ignore.
			}
		}
	}
}
