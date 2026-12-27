/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

/**
 * One `@@` block of a unified diff. Lines keep their prefix: ' ' (unchanged), '-' or '+'.
 */
interface Hunk {
	readonly oldStart: number;
	readonly newStart: number;
	readonly lines: readonly string[];
}

const hunkHeader = /^@@ -(?<oldStart>\d+)(?:,(?<oldCount>\d+))? \+(?<newStart>\d+)(?:,(?<newCount>\d+))? @@/;

/**
 * Applies a unified diff to `content`, or undoes it when `reverse` is true. Lines are split on
 * `\n` only, so `\r` stays part of each line and Windows line endings survive. Returns
 * undefined when the patch does not fit the content, for example because the file changed since.
 */
export function applyPatch(content: string, patch: string, reverse = false): string | undefined {
	const hunks = parseHunks(patch);
	if (!hunks) {
		return undefined;
	}
	const lines = content.split('\n');
	let offset = 0;
	for (const hunk of hunks) {
		const from = hunk.lines.filter(line => line[0] === ' ' || line[0] === (reverse ? '+' : '-')).map(line => line.slice(1));
		const to = hunk.lines.filter(line => line[0] === ' ' || line[0] === (reverse ? '-' : '+')).map(line => line.slice(1));
		const start = reverse ? hunk.newStart : hunk.oldStart;
		const expected = (from.length ? start - 1 : start) + offset;
		const position = findSequence(lines, from, expected);
		if (position === undefined) {
			return undefined;
		}
		lines.splice(position, from.length, ...to);
		offset += to.length - from.length;
	}
	return lines.join('\n');
}

function parseHunks(patch: string): Hunk[] | undefined {
	const hunks: Hunk[] = [];
	const lines = patch.split('\n');
	for (let i = 0; i < lines.length; i++) {
		const match = hunkHeader.exec(lines[i]);
		if (!match?.groups) {
			continue;
		}
		let oldLeft = match.groups.oldCount === undefined ? 1 : Number(match.groups.oldCount);
		let newLeft = match.groups.newCount === undefined ? 1 : Number(match.groups.newCount);
		const body: string[] = [];
		while ((oldLeft > 0 || newLeft > 0) && ++i < lines.length) {
			const line = lines[i];
			if (line.startsWith('\\')) {
				continue;
			}
			const kind = line[0] ?? ' ';
			if (kind !== ' ' && kind !== '-' && kind !== '+') {
				return undefined;
			}
			body.push(line.length ? line : ' ');
			if (kind !== '+') {
				oldLeft--;
			}
			if (kind !== '-') {
				newLeft--;
			}
		}
		hunks.push({ oldStart: Number(match.groups.oldStart), newStart: Number(match.groups.newStart), lines: body });
	}
	return hunks.length ? hunks : undefined;
}

/**
 * Finds `sequence` in `lines`, trying `expected` first and then positions ever further from it.
 */
function findSequence(lines: readonly string[], sequence: readonly string[], expected: number): number | undefined {
	const fits = (position: number) => position >= 0 && position + sequence.length <= lines.length && sequence.every((line, i) => lines[position + i] === line);
	for (let distance = 0; distance <= lines.length; distance++) {
		if (fits(expected - distance)) {
			return expected - distance;
		}
		if (distance && fits(expected + distance)) {
			return expected + distance;
		}
	}
	return undefined;
}
