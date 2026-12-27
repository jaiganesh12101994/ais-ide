/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import type * as vscode from 'vscode';
import type { EngineClient } from './engineClient';

const pollIntervalMs = 1_000;

interface Watch {
	readonly client: EngineClient;
	readonly shellId: string;
	cursor: number;
	output: string;
	timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Follows the output of the agent's running commands. The engine only reports a command's
 * output when it ends, so this reads the output file while it runs.
 */
export class CommandWatcher implements vscode.Disposable {

	private readonly watches = new Map<string, Watch>();

	/**
	 * @param onOutput Receives all output so far each time new output arrives.
	 */
	constructor(private readonly onOutput: (toolId: string, output: string) => void) { }

	watch(client: EngineClient, toolId: string, shellId: string): void {
		if (this.watches.has(toolId)) {
			return;
		}
		const watch: Watch = { client, shellId, cursor: 0, output: '', timer: undefined };
		this.watches.set(toolId, watch);
		this.schedule(toolId, watch);
	}

	/** The shell ID of a tool call whose command is running. */
	shellId(toolId: string): string | undefined {
		return this.watches.get(toolId)?.shellId;
	}

	unwatch(toolId: string): void {
		const watch = this.watches.get(toolId);
		if (watch) {
			clearTimeout(watch.timer);
			this.watches.delete(toolId);
		}
	}

	clear(): void {
		for (const toolId of [...this.watches.keys()]) {
			this.unwatch(toolId);
		}
	}

	dispose(): void {
		this.clear();
	}

	private schedule(toolId: string, watch: Watch): void {
		watch.timer = setTimeout(() => void this.poll(toolId, watch), pollIntervalMs);
	}

	private async poll(toolId: string, watch: Watch): Promise<void> {
		try {
			const result = await watch.client.shellOutput(watch.shellId, watch.cursor);
			if (this.watches.get(toolId) !== watch) {
				return;
			}
			watch.cursor = result.cursor;
			if (result.output) {
				watch.output += result.output;
				this.onOutput(toolId, watch.output);
			}
			this.schedule(toolId, watch);
		} catch {
			// The command ended and its output is gone; the tool result carries the full output.
			this.unwatch(toolId);
		}
	}
}
