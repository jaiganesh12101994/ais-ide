/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

// Run from this extension's folder: node --test test/approval.test.mts

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { decide, parseRules, rulesTemplate } from '../src/approval.ts';
import type { ApprovalMode } from '../src/protocol.ts';

const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ais-approval-')));
const outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'ais-outside-')));
fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
const rules = parseRules(rulesTemplate);
const check = (mode: ApprovalMode, action: string, ...resources: string[]) => decide(mode, { action, resources, input: { command: resources.join('; ') } }, root, rules);

test('manual always asks and full always allows', () => {
	assert.equal(check('manual', 'edit', 'a.ts'), 'ask');
	assert.equal(check('full', 'shell', 'rm -rf /'), 'allow');
});

test('auto allows edits of ordinary project files', () => {
	for (const file of ['a.ts', 'src/new/b.ts', path.join(root, 'c.ts')]) {
		assert.equal(check('auto', 'edit', file), 'allow', file);
	}
});

test('auto asks for edits outside the project and of sensitive files', () => {
	for (const file of ['../x.ts', path.join(outside, 'x.ts'), 'link/x.ts', '.env', 'app/.env.local', '.git/config', '.vscode/tasks.json', 'AGENTS.md', '.github/workflows/ci.yml', 'key.pem']) {
		assert.equal(check('auto', 'edit', file), 'ask', file);
	}
	assert.equal(check('auto', 'edit', 'a.ts', '../x.ts'), 'ask');
});

test('auto allows commands that only read the project', () => {
	for (const command of ['git status --short', 'git diff --stat -- src', 'ls', 'Get-ChildItem -Recurse -File', 'Select-String -Path src/*.ts -Pattern "a|b"', 'Select-Object -First 5', 'node --version', 'Get-Content src\\app\\a.ts', `Get-Content "${path.join(root, 'a.ts')}"`, 'git status 2>&1']) {
		assert.equal(check('auto', 'shell', command), 'allow', command);
	}
});

test('auto asks for commands that may change something, run code or read elsewhere', () => {
	for (const command of [
		'npm test', 'rm a.ts', 'git push', 'git -c core.pager=x log', 'git log --output=x', 'git diff --ext-diff', 'echo hi > a.ts', 'cat a; rm b', 'cat $(rm b)', 'cat "$(rm b)"', 'echo `rm b`', 'ls & rm b',
		'cat ../secret', 'cat ~/.ssh/id_rsa', 'cat /etc/passwd', 'Get-Content C:\\Users\\x\\a.txt', 'Get-Content -Path:C:\\x', 'Get-ChildItem Env:', 'cat .env', 'cat "unclosed', 'lsof', 'ls\nrm b', 'Get-Content (rm b)', 'cd ..',
		`git log --out'put=x'`, 'git log --outp=x', 'Get-Content a.txt,C:\\x', 'Get-Content a.txt, ../x', `cat '..'/x`, 'cat .?/x', 'cat .\\./x', 'cat \\../x', 'cat C\\:/x', 'git log --o\\ut=x', `Get-Content -Path 'C:\\x'`,
	]) {
		assert.equal(check('auto', 'shell', command), 'ask', command);
	}
	assert.equal(check('auto', 'shell', 'git status', 'rm b'), 'ask');
	assert.equal(check('auto', 'external_directory', 'x'), 'ask');
	assert.equal(check('auto', 'shell'), 'ask');
	assert.equal(decide('auto', { action: 'edit', resources: ['a.ts'] }, undefined, []), 'ask');
});

test('commands started outside the project ask', () => {
	const run = (mode: ApprovalMode, input?: Record<string, unknown>) => decide(mode, { action: 'shell', resources: ['git status'], input }, root, rules);
	for (const mode of ['auto', 'custom'] as const) {
		assert.equal(run(mode, { command: 'git status', workdir: root }), 'allow');
		assert.equal(run(mode, { command: 'git status', workdir: 'src', timeout: 5, description: 'x' }), 'allow');
		for (const input of [undefined, {}, { command: 'x', workdir: outside }, { command: 'x', workdir: '..' }, { command: 'x', workdir: 'link' }, { command: 'x', workdir: 1 }, { command: 'x', other: 1 }]) {
			assert.equal(run(mode, input), 'ask', JSON.stringify(input));
		}
	}
});

test('custom follows the rules, last match first', () => {
	assert.equal(check('custom', 'edit', 'a.ts'), 'allow');
	assert.equal(check('custom', 'edit', 'app/.env'), 'ask');
	assert.equal(check('custom', 'edit', '.git\\config'), 'deny');
	assert.equal(check('custom', 'edit', 'a.ts', '.git/config'), 'deny');
	assert.equal(check('custom', 'edit', '../a.ts'), 'ask');
	assert.equal(check('custom', 'shell', 'git status -s'), 'allow');
	assert.equal(check('custom', 'shell', 'git status $(rm b)'), 'ask');
	assert.equal(check('custom', 'shell', 'npm test'), 'ask');
	assert.equal(decide('custom', { action: 'shell', resources: ['ls'] }, root, []), 'ask');
});

test('a broken rules file is refused', () => {
	for (const text of ['{', 'null', '{}', '{"rules":[{"action":"edit","match":"*","decision":"yes"}]}', '{"rules":[null]}']) {
		assert.throws(() => parseRules(text), undefined, text);
	}
});
