/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as cp from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import * as vscode from 'vscode';
import type { EngineState } from './protocol';
import type { EngineProviderSettings } from './providerStore';

/**
 * How to reach the running engine. Only the engine manager and the engine adapter use this.
 */
export interface EngineConnection {
	readonly baseUrl: string;
	readonly authorization: string;
}

const startupTimeoutMs = 30_000;
const healthPollIntervalMs = 500;
const stopTimeoutMs = 3_000;
const maxAutoRestarts = 3;

/**
 * Settings AIS IDE always passes to the engine. Permissions must be set: without them the engine
 * edits files and runs commands without asking.
 */
const engineConfig = {
	share: 'disabled',
	update: 'disable',
	permissions: [
		{ action: 'edit', resource: '*', effect: 'ask' },
		{ action: 'shell', resource: '*', effect: 'ask' },
	],
};

/**
 * Starts, monitors and stops the bundled OpenCode engine. It runs on 127.0.0.1 only, on a free
 * port, with a new random password for every start, and keeps its files in AIS Agent's own
 * storage folder.
 */
export class EngineManager implements vscode.Disposable {

	private readonly onDidChangeStateEmitter = new vscode.EventEmitter<EngineState>();
	readonly onDidChangeState = this.onDidChangeStateEmitter.event;

	private currentState: EngineState = { kind: 'stopped' };
	private child: cp.ChildProcess | undefined;
	private currentConnection: EngineConnection | undefined;
	private startPromise: Promise<void> | undefined;
	private stopping = false;
	private autoRestarts = 0;
	private disposed = false;

	constructor(
		private readonly extensionPath: string,
		private readonly storagePath: string,
		private readonly providerSettings: () => Promise<EngineProviderSettings>,
		private readonly log: vscode.LogOutputChannel,
	) { }

	get state(): EngineState {
		return this.currentState;
	}

	get connection(): EngineConnection | undefined {
		return this.currentConnection;
	}

	/**
	 * Starts the engine unless it is already running or starting.
	 */
	ensureStarted(): Promise<void> {
		if (this.disposed) {
			return Promise.resolve();
		}
		if (this.currentState.kind === 'ready') {
			return Promise.resolve();
		}
		if (!this.startPromise) {
			this.startPromise = this.start().finally(() => {
				this.startPromise = undefined;
			});
		}
		return this.startPromise;
	}

	/**
	 * Stops the engine and starts it again. Resets the automatic restart counter.
	 */
	async restart(): Promise<void> {
		this.autoRestarts = 0;
		await this.stop();
		await this.ensureStarted();
	}

	async stop(): Promise<void> {
		const child = this.child;
		if (!child) {
			return;
		}
		this.stopping = true;
		try {
			const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
			child.kill();
			const timedOut = await Promise.race([
				exited.then(() => false),
				new Promise<boolean>(resolve => setTimeout(() => resolve(true), stopTimeoutMs)),
			]);
			if (timedOut) {
				this.log.warn('Engine did not stop in time; forcing it to stop.');
				child.kill('SIGKILL');
			}
		} finally {
			this.child = undefined;
			this.currentConnection = undefined;
			this.stopping = false;
			this.setState({ kind: 'stopped' });
		}
	}

	dispose(): void {
		this.disposed = true;
		this.child?.kill();
		this.child = undefined;
		this.onDidChangeStateEmitter.dispose();
	}

	private async start(): Promise<void> {
		const platform = `${process.platform}-${process.arch}`;
		const binaryPath = await this.findBinary(platform);
		if (!binaryPath) {
			this.log.error(`Engine program not found for ${platform}. Run "pnpm run download-engine" in extensions/ais-agent.`);
			this.setState({ kind: 'missing', platform });
			return;
		}

		this.setState({ kind: 'starting' });
		try {
			const port = await findFreePort();
			const password = crypto.randomBytes(24).toString('hex');
			const connection: EngineConnection = {
				baseUrl: `http://127.0.0.1:${port}`,
				authorization: 'Basic ' + Buffer.from(`opencode:${password}`).toString('base64'),
			};

			const child = cp.spawn(binaryPath, ['serve', '--hostname', '127.0.0.1', '--port', String(port), '--print-logs', '--log-level', 'info'], {
				cwd: await this.workingDirectory(),
				env: await this.engineEnvironment(password, await this.providerSettings()),
				stdio: ['ignore', 'pipe', 'pipe'],
				windowsHide: true,
			});
			this.child = child;
			this.pipeOutput(child);
			child.on('exit', (code, signal) => this.onExit(child, code, signal));
			child.on('error', error => this.log.error(`Engine process error: ${error.message}`));

			const version = await this.waitUntilHealthy(connection, child);
			this.currentConnection = connection;
			this.autoRestarts = 0;
			this.log.info(`Engine ${version} ready on ${connection.baseUrl}`);
			this.setState({ kind: 'ready', version });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.log.error(`Engine failed to start: ${message}`);
			this.child?.kill();
			this.child = undefined;
			this.setState({ kind: 'error', message });
		}
	}

	private async findBinary(platform: string): Promise<string | undefined> {
		const binaryName = process.platform === 'win32' ? 'opencode.exe' : 'opencode';
		const binaryPath = path.join(this.extensionPath, 'bin', platform, binaryName);
		try {
			await fs.promises.access(binaryPath);
			return binaryPath;
		} catch {
			return undefined;
		}
	}

	private async workingDirectory(): Promise<string> {
		const folder = vscode.workspace.workspaceFolders?.[0];
		if (folder?.uri.scheme === 'file') {
			return folder.uri.fsPath;
		}
		return this.engineFolder('work');
	}

	/**
	 * Environment for the engine process: AIS-owned folders, the password and the AIS settings.
	 */
	private async engineEnvironment(password: string, providers: EngineProviderSettings): Promise<NodeJS.ProcessEnv> {
		const env: NodeJS.ProcessEnv = { ...process.env };
		delete env.ELECTRON_RUN_AS_NODE;
		const tmp = await this.engineFolder('tmp');
		const config = { ...engineConfig, providers: providers.providers };
		return {
			...env,
			...providers.env,
			...(providers.disableFreeModels ? { OPENCODE_DISABLE_FREE_MODELS: '1' } : {}),
			XDG_CONFIG_HOME: await this.engineFolder('config'),
			XDG_DATA_HOME: await this.engineFolder('data'),
			XDG_CACHE_HOME: await this.engineFolder('cache'),
			XDG_STATE_HOME: await this.engineFolder('state'),
			TMP: tmp,
			TEMP: tmp,
			TMPDIR: tmp,
			OPENCODE_SERVER_PASSWORD: password,
			OPENCODE_DISABLE_AUTOUPDATE: '1',
			OPENCODE_DISABLE_CLAUDE_CODE: '1',
			OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
		};
	}

	private async engineFolder(name: string): Promise<string> {
		const folder = path.join(this.storagePath, 'engine', name);
		await fs.promises.mkdir(folder, { recursive: true });
		return folder;
	}

	private pipeOutput(child: cp.ChildProcess): void {
		const forward = (data: Buffer) => {
			for (const line of data.toString().split(/\r?\n/)) {
				if (line.trim()) {
					this.log.info(`[engine] ${line}`);
				}
			}
		};
		child.stdout?.on('data', forward);
		child.stderr?.on('data', forward);
	}

	private async waitUntilHealthy(connection: EngineConnection, child: cp.ChildProcess): Promise<string> {
		const deadline = Date.now() + startupTimeoutMs;
		while (Date.now() < deadline) {
			if (child.exitCode !== null) {
				throw new Error(`Engine exited during start-up with code ${child.exitCode}.`);
			}
			try {
				const response = await fetch(`${connection.baseUrl}/api/info`, { headers: { authorization: connection.authorization } });
				if (response.ok) {
					const info = await response.json() as { version?: string };
					return info.version ?? 'unknown';
				}
			} catch {
				// Not listening yet.
			}
			await new Promise(resolve => setTimeout(resolve, healthPollIntervalMs));
		}
		throw new Error(`Engine did not respond within ${startupTimeoutMs / 1000} seconds.`);
	}

	private onExit(child: cp.ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
		if (child !== this.child) {
			return;
		}
		this.child = undefined;
		this.currentConnection = undefined;
		if (this.stopping || this.disposed) {
			return;
		}
		const reason = signal ? `signal ${signal}` : `code ${code}`;
		this.log.error(`Engine stopped unexpectedly (${reason}).`);
		if (this.autoRestarts < maxAutoRestarts) {
			this.autoRestarts++;
			const delay = 1000 * this.autoRestarts;
			this.log.info(`Restarting engine in ${delay / 1000}s (attempt ${this.autoRestarts} of ${maxAutoRestarts}).`);
			this.setState({ kind: 'starting' });
			setTimeout(() => this.ensureStarted(), delay);
		} else {
			this.setState({ kind: 'error', message: `Engine stopped unexpectedly (${reason}).` });
		}
	}

	private setState(state: EngineState): void {
		this.currentState = state;
		if (!this.disposed) {
			this.onDidChangeStateEmitter.fire(state);
		}
	}
}

function findFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = net.createServer();
		server.unref();
		server.on('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			server.close(() => port ? resolve(port) : reject(new Error('Could not find a free port.')));
		});
	});
}
