/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import MarkdownIt from 'markdown-it';
import { useMemo, type MouseEvent } from 'react';

/**
 * Raw HTML in model output is escaped (`html: false`), and markdown-it rejects unsafe link
 * schemes such as `javascript:`, so the rendered HTML is safe to insert.
 */
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });

const defaultFence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, index, options, env, self) => {
	const language = tokens[index].info.trim().split(/\s+/)[0];
	const label = language ? `<span class="code-language">${markdown.utils.escapeHtml(language)}</span>` : '<span></span>';
	const copyLabel = markdown.utils.escapeHtml((env as { copyLabel?: string }).copyLabel ?? 'Copy');
	return `<div class="code-block"><div class="code-toolbar">${label}<button type="button" class="code-copy secondary">${copyLabel}</button></div>${defaultFence(tokens, index, options, env, self)}</div>`;
};

interface MarkdownProps {
	readonly text: string;
	readonly copyLabel: string;
}

export function Markdown({ text, copyLabel }: MarkdownProps) {
	const html = useMemo(() => markdown.render(text, { copyLabel }), [text, copyLabel]);
	return <div className="markdown" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />;
}

function onClick(event: MouseEvent<HTMLDivElement>): void {
	const target = event.target as HTMLElement;
	if (target.classList.contains('code-copy')) {
		const code = target.closest('.code-block')?.querySelector('code')?.textContent ?? '';
		void navigator.clipboard.writeText(code);
	}
}
