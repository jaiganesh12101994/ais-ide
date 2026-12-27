/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import * as vscode from 'vscode';
import { applyPatch } from './patch';

const scheme = 'ais-agent-diff';
/** Old snapshots are dropped after this many, so the map cannot grow without bound. */
const maxDocuments = 50;

/**
 * Shows the agent's file changes in VS Code's side-by-side diff editor. One side is the real
 * file, so it stays editable; the other is a read-only snapshot built from the change's patch.
 */
export class DiffViewer implements vscode.TextDocumentContentProvider, vscode.Disposable {

	private readonly documents = new Map<string, string>();
	private readonly onDidChangeEmitter = new vscode.EventEmitter<vscode.Uri>();
	readonly onDidChange = this.onDidChangeEmitter.event;
	private readonly registration: vscode.Disposable;
	private counter = 0;

	constructor(private readonly root: () => string | undefined) {
		this.registration = vscode.workspace.registerTextDocumentContentProvider(scheme, this);
	}

	provideTextDocumentContent(uri: vscode.Uri): string {
		return this.documents.get(uri.toString()) ?? '';
	}

	/**
	 * Shows the file as it is now next to how the agent wants to change it.
	 */
	async showProposed(file: string, patch: string): Promise<void> {
		const uri = this.resolve(file);
		const current = await readText(uri);
		const proposed = applyPatch(current ?? '', patch);
		if (proposed === undefined) {
			return this.showPatch(patch);
		}
		const right = this.snapshot(uri, proposed);
		const left = current === undefined ? this.snapshot(uri, '') : uri;
		await vscode.commands.executeCommand('vscode.diff', left, right, vscode.l10n.t("{0} (Current ↔ Proposed by AIS Agent)", path.basename(uri.fsPath)), { preview: true });
	}

	/**
	 * Shows the file as it was before the agent's change next to the file now.
	 */
	async showApplied(file: string, patch: string): Promise<void> {
		const uri = this.resolve(file);
		const current = await readText(uri);
		const before = current === undefined ? undefined : applyPatch(current, patch, true);
		if (before === undefined) {
			return this.showPatch(patch);
		}
		await vscode.commands.executeCommand('vscode.diff', this.snapshot(uri, before), uri, vscode.l10n.t("{0} (Before AIS Agent ↔ Now)", path.basename(uri.fsPath)), { preview: true });
	}

	dispose(): void {
		this.registration.dispose();
		this.onDidChangeEmitter.dispose();
		this.documents.clear();
	}

	/**
	 * Used when the file has changed since, so the patch no longer fits: shows the patch itself.
	 */
	private async showPatch(patch: string): Promise<void> {
		const document = await vscode.workspace.openTextDocument({ content: patch, language: 'diff' });
		await vscode.window.showTextDocument(document, { preview: true });
	}

	private snapshot(file: vscode.Uri, content: string): vscode.Uri {
		const uri = vscode.Uri.from({ scheme, path: file.path, query: String(++this.counter) });
		this.documents.set(uri.toString(), content);
		if (this.documents.size > maxDocuments) {
			const oldest = this.documents.keys().next().value;
			if (oldest) {
				this.documents.delete(oldest);
			}
		}
		return uri;
	}

	private resolve(file: string): vscode.Uri {
		const root = this.root();
		return vscode.Uri.file(path.isAbsolute(file) || !root ? file : path.join(root, file));
	}
}

async function readText(uri: vscode.Uri): Promise<string | undefined> {
	try {
		return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
	} catch {
		return undefined;
	}
}
