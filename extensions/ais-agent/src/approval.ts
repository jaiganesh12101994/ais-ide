/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import * as fs from 'fs';
import * as path from 'path';
import type { ApprovalMode } from './protocol';

export const approvalModes: readonly ApprovalMode[] = ['manual', 'auto', 'full', 'custom'];

export type ApprovalDecision = 'allow' | 'ask' | 'deny';

/** One rule of the custom rules file. When several match, the last one counts. */
export interface ApprovalRule {
	readonly action: string;
	readonly match: string;
	readonly decision: ApprovalDecision;
}

export interface ApprovalRequest {
	readonly action: string;
	/** For edits, file paths; for commands, each command of a pipeline or list. */
	readonly resources: readonly string[];
	/** For commands: what the agent passed to its shell tool, if known. */
	readonly input?: Record<string, unknown>;
}

/**
 * Decides one request. Anything that is not clearly covered is left to the user.
 */
export function decide(mode: ApprovalMode, request: ApprovalRequest, root: string | undefined, rules: readonly ApprovalRule[]): ApprovalDecision {
	switch (mode) {
		case 'full':
			return 'allow';
		case 'auto':
			return root && request.resources.length && runsInProject(request, root) && request.resources.every(resource => isSafe(request.action, resource, root)) ? 'allow' : 'ask';
		case 'custom':
			return decideByRules(request, root, rules);
		default:
			return 'ask';
	}
}

function isSafe(action: string, resource: string, root: string): boolean {
	switch (action) {
		case 'edit': return isOrdinaryProjectFile(resource, root);
		case 'shell': return isReadOnlyCommand(resource, root);
		default: return false;
	}
}

/**
 * Whether a command starts in the project's folder. Its text alone does not tell: the shell tool
 * takes the folder separately. A tool call with options unknown here counts as outside.
 */
function runsInProject(request: ApprovalRequest, root: string): boolean {
	if (request.action !== 'shell') {
		return true;
	}
	const { command, description, timeout, background, workdir, ...unknown } = request.input ?? {};
	if (typeof command !== 'string' || Object.keys(unknown).length || workdir !== undefined && typeof workdir !== 'string') {
		return false;
	}
	return !workdir || realPath(path.resolve(root, workdir)) === realPath(path.resolve(root)) || projectPath(workdir, root) !== undefined;
}

function decideByRules(request: ApprovalRequest, root: string | undefined, rules: readonly ApprovalRule[]): ApprovalDecision {
	const decisions = request.resources.map(resource => {
		const text = request.action === 'edit' ? resource.replace(/\\/g, '/') : resource;
		const rule = rules.filter(item => (item.action === request.action || item.action === '*') && wildcard(item.match).test(text)).pop();
		if (rule?.decision !== 'allow') {
			return rule?.decision ?? 'ask';
		}
		if (request.action === 'edit') {
			return root && projectPath(resource, root) !== undefined ? 'allow' : 'ask';
		}
		// `git *` must not also allow the command hidden in `git log $(other command)`, or a write to a file.
		return rule.match !== '*' && request.action === 'shell' && /[`>\n]|\$\(/.test(resource) ? 'ask' : 'allow';
	});
	return decisions.includes('deny') ? 'deny' : root && decisions.length && runsInProject(request, root) && decisions.every(decision => decision === 'allow') ? 'allow' : 'ask';
}

/**
 * Reads the text of the custom rules file. Throws when it is not valid.
 */
export function parseRules(text: string): ApprovalRule[] {
	const rules = (JSON.parse(text) as { rules?: unknown } | null)?.rules;
	if (!Array.isArray(rules)) {
		throw new Error('"rules" must be a list.');
	}
	return rules.map((rule: Partial<ApprovalRule> | null, index) => {
		if (typeof rule?.action !== 'string' || typeof rule.match !== 'string' || !['allow', 'ask', 'deny'].includes(rule.decision as string)) {
			throw new Error(`Rule ${index + 1} needs "action", "match", and a "decision" of "allow", "ask" or "deny".`);
		}
		return { action: rule.action, match: rule.match, decision: rule.decision as ApprovalDecision };
	});
}

/** What a new custom rules file contains. */
export const rulesTemplate = `${JSON.stringify({
	help: [
		'Rules for AIS Agent when approval is set to Custom. When several rules match, the last one counts.',
		'action: "edit" for file changes, "shell" for commands, or "*" for anything.',
		'match: a file path or a command. * stands for any text.',
		'decision: "allow" goes ahead, "ask" asks you, "deny" refuses.',
		'Files outside the project, and commands run from a folder outside it, always ask. Anything no rule matches asks.',
	],
	rules: [
		{ action: 'edit', match: '*', decision: 'allow' },
		{ action: 'edit', match: '*.env*', decision: 'ask' },
		{ action: 'edit', match: '.git/*', decision: 'deny' },
		{ action: 'shell', match: '*', decision: 'ask' },
		{ action: 'shell', match: 'git status *', decision: 'allow' },
		{ action: 'shell', match: 'git push *', decision: 'ask' },
	],
}, undefined, '\t')}\n`;

/**
 * The path of a file relative to the project, with forward slashes, or undefined when the file is
 * outside it. Follows links, so a link in the project cannot lead to a file elsewhere.
 */
function projectPath(file: string, root: string): string | undefined {
	const realRoot = realPath(path.resolve(root));
	const relative = path.relative(realRoot, realPath(path.resolve(root, file)));
	return relative && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative) ? relative.replace(/\\/g, '/') : undefined;
}

/** Resolves links in the part of a path that exists. */
function realPath(file: string): string {
	try {
		return fs.realpathSync.native(file);
	} catch {
		const parent = path.dirname(file);
		return parent === file ? file : path.join(realPath(parent), path.basename(file));
	}
}

/**
 * Files that hold secrets, or that make the editor, Git or the agent run something or ask less.
 */
const sensitiveFile = /(^|\/)(\.git|\.vscode|\.github|\.husky|\.opencode|\.agents|\.claude)(\/|$)|(^|\/)(\.env[^/]*|\.npmrc|\.gitconfig|\.gitmodules|AGENTS\.md|CLAUDE\.md|opencode\.jsonc?|[^/]*\.code-workspace|[^/]*\.(pem|key|pfx|p12))$/i;

function isOrdinaryProjectFile(file: string, root: string): boolean {
	const relative = projectPath(file, root);
	return relative !== undefined && !sensitiveFile.test(relative) && !sensitiveFile.test(file.replace(/\\/g, '/'));
}

/** Commands that only show information. Their arguments are checked separately. */
const readOnlyCommands = [
	/^(get-childitem|get-content|get-item|get-location|select-string|select-object|sort-object|measure-object|format-table|format-list|out-string|test-path|write-output)( |$)/i,
	/^(ls|dir|cat|type|pwd|head|tail|wc|grep|findstr|echo)( |$)/i,
	/^git (status|log|diff|show|ls-files|rev-parse|blame)( |$)/,
	/^(node|npm|pnpm|yarn|python|git|cargo|go|dotnet|tsc) (--version|-v)$/i,
];

/**
 * Whether a single command only reads, and only from the project. Unknown syntax counts as unsafe.
 */
function isReadOnlyCommand(command: string, root: string): boolean {
	const text = command.trim().replace(/ 2>&1$/, '');
	if (!readOnlyCommands.some(pattern => pattern.test(text))) {
		return false;
	}
	// Text in single quotes is literal; in double quotes, variables and commands still run.
	const parts = text.match(/'[^']*'|"[^"$`]*"|[^'"\s]+|\s+/g) ?? [];
	if (parts.join('') !== text) {
		return false;
	}
	// `--out'put'` is one word to the shell, so quotes may only surround whole words.
	if (parts.some((part, index) => /^['"]/.test(part) && [parts[index - 1], parts[index + 1]].some(next => next !== undefined && next.trim()))) {
		return false;
	}
	return parts.every(part => {
		const quoted = /^['"]/.test(part);
		const value = withoutRoot(quoted ? part.slice(1, -1) : part, root);
		if (!quoted && /[<>|&;$`(){}@%?[\]\n\r]/.test(part)) {
			return false;
		}
		// Bash drops backslashes, so `.\./x` is `../x` there. The engine may use Bash on Windows
		// too, so both readings have to be safe.
		return [value, value.replace(/\\/g, '')].every(reading => isSafeArgument(reading, root));
	});
}

function isSafeArgument(value: string, root: string): boolean {
	// Options of git that write a file or start another program. Git also accepts them shortened.
	if (/^--(ou|ext|textc)/i.test(value)) {
		return false;
	}
	const locations = value.replace(/^-[\w-]+[:=]/, '').split(',').map(item => withoutRoot(item.trim(), root));
	return locations.every(location => !/(^|[\\/])\.\.([\\/]|$)|^[~\\/]|^[a-z]+:|\.env\b|\.(pem|key|pfx|p12)$|(^|[\\/])\.(ssh|npmrc|git)([\\/]|$)/i.test(location));
}

/** Shortens a full path inside the project to a relative one. */
function withoutRoot(value: string, root: string): string {
	const normalize = (text: string) => process.platform === 'win32' ? text.replace(/\//g, '\\').toLowerCase() : text;
	const start = normalize(root).replace(/[\\/]$/, '');
	const text = normalize(value);
	return text === start ? '.' : text.startsWith(start + path.sep) ? `.${value.slice(start.length)}` : value;
}

/**
 * Turns a permission pattern such as `python -c *` into a regular expression. As in the engine, a
 * trailing ` *` also matches nothing, so `ls *` matches `ls` as well as `ls -la`.
 */
export function wildcard(pattern: string): RegExp {
	const optionalTail = pattern.endsWith(' *');
	const body = optionalTail ? pattern.slice(0, -2) : pattern;
	const regex = body.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
	return new RegExp(`^${regex}${optionalTail ? '( .*)?' : ''}$`, 's');
}
