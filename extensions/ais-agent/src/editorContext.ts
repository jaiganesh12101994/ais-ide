/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import * as vscode from 'vscode';
import { workspaceDirectory } from './engineClient';
import type { ContextItem } from './protocol';

/** Lines around a problem that are sent with it, before and after. */
const problemContextLines = 3;

/** Image types models commonly accept. */
export const imageExtensions = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'] as const;
const imageMimeTypes: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' };
/** Images larger than this get no thumbnail, so the panel stays responsive. */
const previewLimitBytes = 2 * 1024 * 1024;

export function isImagePath(fsPath: string): boolean {
	return Object.hasOwn(imageMimeTypes, path.extname(fsPath).slice(1).toLowerCase());
}

/**
 * The image as a `data:` URL for its thumbnail, or undefined when it is too large or unreadable.
 */
export async function imagePreview(fsPath: string): Promise<string | undefined> {
	try {
		const stat = await fs.promises.stat(fsPath);
		if (stat.size > previewLimitBytes) {
			return undefined;
		}
		const mime = imageMimeTypes[path.extname(fsPath).slice(1).toLowerCase()];
		return `data:${mime};base64,${(await fs.promises.readFile(fsPath)).toString('base64')}`;
	} catch {
		return undefined;
	}
}

/**
 * The editor's selection, or the whole file when nothing is selected.
 */
export function contextFromEditor(editor: vscode.TextEditor): ContextItem {
	const selection = editor.selection;
	if (selection.isEmpty) {
		return contextFromDocument(editor.document);
	}
	let end = selection.end.line;
	// A selection of whole lines ends at the start of the next line.
	if (end > selection.start.line && selection.end.character === 0) {
		end--;
	}
	return contextFromLines(editor.document, selection.start.line, end);
}

/**
 * A whole document. Unsaved text is sent as it is in the editor, since the engine reads files
 * from disk.
 */
export function contextFromDocument(document: vscode.TextDocument): ContextItem {
	const label = displayPath(document.uri);
	if (document.uri.scheme === 'file' && !document.isDirty) {
		return { uri: fileUrl(document.uri.fsPath), label };
	}
	return { uri: dataUrl(document.getText()), label };
}

/**
 * Lines `start` to `end` of a document, counted from 0 and both included.
 */
export function contextFromLines(document: vscode.TextDocument, start: number, end: number): ContextItem {
	const first = start + 1;
	const last = end + 1;
	const label = first === last ? `${displayPath(document.uri)}:${first}` : `${displayPath(document.uri)}:${first}-${last}`;
	if (document.uri.scheme === 'file' && !document.isDirty) {
		return { uri: `${fileUrl(document.uri.fsPath)}?start=${first}&end=${last}`, label };
	}
	const text = document.getText(new vscode.Range(start, 0, end, document.lineAt(end).text.length));
	return { uri: dataUrl(text), label };
}

/**
 * A file or folder picked in the Explorer.
 */
export function contextFromResource(uri: vscode.Uri): ContextItem | undefined {
	if (uri.scheme !== 'file') {
		return undefined;
	}
	const open = vscode.workspace.textDocuments.find(document => document.uri.toString() === uri.toString());
	return open ? contextFromDocument(open) : { uri: fileUrl(uri.fsPath), label: displayPath(uri) };
}

/**
 * A path relative to the workspace, as the engine's file search returns it.
 */
export function contextFromWorkspacePath(relativePath: string): ContextItem | undefined {
	const root = workspaceDirectory();
	return root ? { uri: fileUrl(path.join(root, relativePath)), label: relativePath.replace(/\\/g, '/') } : undefined;
}

/**
 * The lines around a problem, and a prompt that asks the agent to fix it.
 */
export function contextFromProblem(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): { item: ContextItem; prompt: string } {
	const start = Math.max(0, diagnostic.range.start.line - problemContextLines);
	const end = Math.min(document.lineCount - 1, diagnostic.range.end.line + problemContextLines);
	return {
		item: contextFromLines(document, start, end),
		prompt: vscode.l10n.t("Fix this problem in {0} on line {1}: {2}", displayPath(document.uri), diagnostic.range.start.line + 1, diagnostic.message),
	};
}

/**
 * Opens an item that was sent with a prompt: the file at its lines, the folder in the Explorer,
 * or unsaved text in a new editor.
 */
export async function openContext(uri: string): Promise<void> {
	const pastedImage = /^data:image\/(?<type>[a-z0-9.+-]+);base64,/i.exec(uri);
	if (pastedImage?.groups) {
		// A pasted image has no file: save a copy to show it in the image viewer.
		const extension = pastedImage.groups.type === 'jpeg' ? 'jpg' : pastedImage.groups.type.replace(/\W/g, '');
		const data = Buffer.from(uri.slice(pastedImage[0].length), 'base64');
		const file = path.join(os.tmpdir(), `ais-agent-image-${crypto.createHash('sha256').update(data).digest('hex').slice(0, 12)}.${extension}`);
		await fs.promises.writeFile(file, data);
		await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file));
		return;
	}
	if (uri.startsWith('data:')) {
		const comma = uri.indexOf(',');
		const content = Buffer.from(uri.slice(comma + 1), 'base64').toString('utf8');
		await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content }));
		return;
	}
	if (!uri.startsWith('file:')) {
		return;
	}
	const url = new URL(uri);
	const start = Number(url.searchParams.get('start'));
	const end = Number(url.searchParams.get('end'));
	url.search = '';
	const target = vscode.Uri.file(fileURLToPath(url));
	if ((await fs.promises.stat(target.fsPath)).isDirectory()) {
		await vscode.commands.executeCommand('revealInExplorer', target);
		return;
	}
	if (isImagePath(target.fsPath)) {
		await vscode.commands.executeCommand('vscode.open', target);
		return;
	}
	// Select the whole lines: up to the start of the line after the last one.
	const selection = start > 0 && end >= start ? new vscode.Range(start - 1, 0, end, 0) : undefined;
	await vscode.window.showTextDocument(target, { selection, preview: true });
}

/**
 * Opens the project's `AGENTS.md`, which the engine reads at the start of every conversation.
 * A missing file is opened unsaved with a starting template, so nothing is written until the
 * user saves it.
 */
export async function editProjectRules(): Promise<void> {
	const root = workspaceDirectory();
	if (!root) {
		void vscode.window.showInformationMessage(vscode.l10n.t("Open a folder to set rules for its project."));
		return;
	}
	const file = vscode.Uri.file(path.join(root, 'AGENTS.md'));
	if (await fs.promises.access(file.fsPath).then(() => true, () => false)) {
		await vscode.window.showTextDocument(file);
		return;
	}
	const document = await vscode.workspace.openTextDocument(file.with({ scheme: 'untitled' }));
	if (!document.getText()) {
		const edit = new vscode.WorkspaceEdit();
		edit.insert(document.uri, new vscode.Position(0, 0), rulesTemplate());
		await vscode.workspace.applyEdit(edit);
	}
	await vscode.window.showTextDocument(document);
}

/**
 * Offers "Ask AIS Agent to Fix" on errors and warnings.
 */
export class ProblemActionProvider implements vscode.CodeActionProvider {

	static readonly kinds = [vscode.CodeActionKind.QuickFix];

	provideCodeActions(document: vscode.TextDocument, _range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
		const diagnostic = context.diagnostics.find(item => item.severity === vscode.DiagnosticSeverity.Error || item.severity === vscode.DiagnosticSeverity.Warning);
		if (!diagnostic) {
			return [];
		}
		const action = new vscode.CodeAction(vscode.l10n.t("Ask AIS Agent to Fix"), vscode.CodeActionKind.QuickFix);
		action.diagnostics = [diagnostic];
		action.command = { command: 'aisAgent.fixProblem', title: action.title, arguments: [document.uri, diagnostic] };
		return [action];
	}
}

function rulesTemplate(): string {
	return [
		vscode.l10n.t("# Project Rules"),
		'',
		vscode.l10n.t("AIS Agent reads this file at the start of every conversation in this project. Describe how to work here, then save the file."),
		'',
		vscode.l10n.t("## Build and Test"),
		'',
		'- ',
		'',
		vscode.l10n.t("## Code Style"),
		'',
		'- ',
		'',
	].join('\n');
}

/**
 * The path shown for a file: relative to the workspace when it is inside it.
 */
function displayPath(uri: vscode.Uri): string {
	const root = workspaceDirectory();
	if (uri.scheme === 'file' && root) {
		const relative = path.relative(root, uri.fsPath);
		if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
			return relative.replace(/\\/g, '/');
		}
	}
	return path.basename(uri.path) || uri.toString();
}

function fileUrl(fsPath: string): string {
	return pathToFileURL(fsPath).href;
}

function dataUrl(text: string): string {
	return `data:text/plain;base64,${Buffer.from(text, 'utf8').toString('base64')}`;
}
