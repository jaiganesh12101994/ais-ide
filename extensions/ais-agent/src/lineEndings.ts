/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as path from 'path';
import * as vscode from 'vscode';

/*
 * On Windows the engine's undo restores files with LF line endings even when they used CRLF.
 * These helpers record which files use CRLF before an undo and convert them back afterwards.
 */

/**
 * Returns the files, of those given, that currently use CRLF line endings.
 */
export async function filesWithCrlf(files: readonly string[], root: string | undefined): Promise<Set<string>> {
	const result = new Set<string>();
	for (const file of files) {
		const text = await readText(resolve(file, root));
		if (text?.includes('\r\n')) {
			result.add(file);
		}
	}
	return result;
}

/**
 * Converts files that used CRLF before the undo, and now use only LF, back to CRLF.
 */
export async function restoreCrlf(files: readonly string[], crlf: ReadonlySet<string>, root: string | undefined): Promise<string[]> {
	const restored: string[] = [];
	for (const file of files) {
		if (!crlf.has(file)) {
			continue;
		}
		const uri = resolve(file, root);
		const text = await readText(uri);
		if (text !== undefined && text.includes('\n') && !text.includes('\r\n')) {
			await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(text.replace(/\n/g, '\r\n')));
			restored.push(file);
		}
	}
	return restored;
}

function resolve(file: string, root: string | undefined): vscode.Uri {
	return vscode.Uri.file(path.isAbsolute(file) || !root ? file : path.join(root, file));
}

async function readText(uri: vscode.Uri): Promise<string | undefined> {
	try {
		return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
	} catch {
		return undefined;
	}
}
