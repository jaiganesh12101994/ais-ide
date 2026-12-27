/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

/**
 * Downloads the pinned OpenCode engine listed in engine.json, checks its SHA-256 checksum and
 * unpacks it into bin/<platform>-<arch>/.
 *
 * Usage: node scripts/downloadEngine.mts [--platform win32-x64] [--archive <local file>] [--out <folder>]
 *   --platform  Target to download (default: this machine).
 *   --archive   Use an archive you already have instead of downloading. Its checksum is still checked.
 *   --out       Unpack the engine into this folder instead of bin/<platform>/. The product build uses it
 *               to put the engine for the target platform into the packaged app. The archive is always
 *               checked and unpacked again, and the developer's own bin/ folder is left alone.
 */

import { execFileSync } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';

interface EngineAsset {
	readonly file: string;
	readonly sha256: string;
	readonly binary: string;
}

interface EngineManifest {
	readonly version: string;
	readonly releaseUrl: string;
	readonly assets: Record<string, EngineAsset>;
}

const extensionRoot = path.dirname(import.meta.dirname);
const manifest = JSON.parse(fs.readFileSync(path.join(extensionRoot, 'engine.json'), 'utf8')) as EngineManifest;

function argument(name: string): string | undefined {
	const index = process.argv.indexOf(name);
	return index >= 0 ? process.argv[index + 1] : undefined;
}

function sha256(file: string): string {
	return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function download(url: string, target: string): Promise<void> {
	console.log(`Downloading ${url}`);
	const response = await fetch(url);
	if (!response.ok || !response.body) {
		throw new Error(`Download failed: ${response.status} ${response.statusText}`);
	}
	const partial = `${target}.partial`;
	await fs.promises.writeFile(partial, response.body);
	await fs.promises.rename(partial, target);
}

function extract(archive: string, targetDir: string): void {
	fs.rmSync(targetDir, { recursive: true, force: true });
	fs.mkdirSync(targetDir, { recursive: true });
	// Windows 10+ ships bsdtar as System32\tar.exe, which reads .zip files. Git Bash's GNU tar does not.
	const tar = process.platform === 'win32'
		? path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe')
		: 'tar';
	execFileSync(tar, ['-xf', archive, '-C', targetDir], { stdio: 'inherit' });
}

async function main(): Promise<void> {
	const platform = argument('--platform') ?? `${process.platform}-${process.arch}`;
	const asset = manifest.assets[platform];
	if (!asset) {
		throw new Error(`No engine is listed for ${platform}. Known targets: ${Object.keys(manifest.assets).join(', ')}`);
	}

	const out = argument('--out');
	// For a package, always unpack again from the checked archive, so a changed file is never shipped.
	await install(platform, asset, out ?? path.join(extensionRoot, 'bin', platform), !!out);
}

async function install(platform: string, asset: EngineAsset, binDir: string, force: boolean): Promise<void> {
	const versionFile = path.join(binDir, 'version.txt');
	if (!force && fs.existsSync(versionFile) && fs.readFileSync(versionFile, 'utf8').trim() === manifest.version && fs.existsSync(path.join(binDir, asset.binary))) {
		console.log(`OpenCode ${manifest.version} for ${platform} is already installed.`);
		return;
	}

	const cacheDir = path.join(extensionRoot, '.engine-cache', manifest.version);
	fs.mkdirSync(cacheDir, { recursive: true });
	const archive = argument('--archive') ?? path.join(cacheDir, asset.file);
	if (!fs.existsSync(archive)) {
		await download(manifest.releaseUrl + asset.file, archive);
	}

	const actual = sha256(archive);
	if (actual !== asset.sha256) {
		throw new Error(`Checksum mismatch for ${asset.file}: expected ${asset.sha256}, got ${actual}. The file was not installed.`);
	}
	console.log(`Checksum OK (${actual}).`);

	extract(archive, binDir);
	const binary = path.join(binDir, asset.binary);
	if (!fs.existsSync(binary)) {
		throw new Error(`Archive did not contain ${asset.binary}.`);
	}
	if (process.platform !== 'win32') {
		fs.chmodSync(binary, 0o755);
	}
	fs.writeFileSync(versionFile, manifest.version + '\n');
	console.log(`Installed OpenCode ${manifest.version} for ${platform} in ${binDir}`);
}

main().catch(error => {
	console.error(error instanceof Error ? error.message : error);
	process.exit(1);
});
