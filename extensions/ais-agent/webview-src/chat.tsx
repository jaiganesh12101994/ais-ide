/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import type { AgentMode, ApprovalMode, AssistantPart, ChatTurn, ContextItem, ModelOption, ModelRef, PanelMessage, PanelStrings, PermissionDecision, PermissionRequest, RevertState, SessionSummary, ToolStep } from '../src/protocol';
import type { ConversationState } from './chatState';
import { SessionRow } from './history';
import { Logo, WorkingMark } from './logo';
import { Markdown } from './markdown';
import { ApprovalPicker, AttachPicker, ModelPicker, ModePicker, sameModel } from './pickers';
import { format, Icon, IconButton, icons } from './ui';

type Post = (message: PanelMessage) => void;

interface ConversationHeaderProps {
	readonly session: SessionSummary;
	readonly canUndo: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
}

/**
 * The open conversation's title, with a button back to the home screen, undo, rename and delete.
 * Going home closes the conversation without changing it; it stays in Recent and History.
 */
export function ConversationHeader({ session, canUndo, strings, post }: ConversationHeaderProps) {
	return (
		<div className="conversation-header">
			<IconButton label={strings.home} onClick={() => post({ type: 'newSession' })}>{icons.home}</IconButton>
			<span className="conversation-title" title={session.title}>{session.title}</span>
			<IconButton label={strings.undoLast} disabled={!canUndo} onClick={() => post({ type: 'undoLast' })}>{icons.undo}</IconButton>
			<IconButton label={strings.renameSession} onClick={() => post({ type: 'renameSession', id: session.id })}>{icons.rename}</IconButton>
			<IconButton label={strings.deleteSession} onClick={() => post({ type: 'deleteSession', id: session.id })}>{icons.trash}</IconButton>
		</div>
	);
}

interface TranscriptProps {
	readonly conversation: ConversationState;
	/** All conversations, newest first, for the Recent list on the home screen. */
	readonly sessions: readonly SessionSummary[];
	readonly strings: PanelStrings;
	readonly post: Post;
	/** Puts a suggested prompt in the prompt box. */
	readonly onStarter: (text: string) => void;
	readonly onShowHistory: () => void;
}

/**
 * The conversation. Follows new output while the user is scrolled to the bottom.
 */
export function Transcript({ conversation, sessions, strings, post, onStarter, onShowHistory }: TranscriptProps) {
	const scroller = useRef<HTMLDivElement>(null);
	const pinned = useRef(true);

	useLayoutEffect(() => {
		const element = scroller.current;
		if (element && pinned.current) {
			element.scrollTop = element.scrollHeight;
		}
	}, [conversation]);

	useLayoutEffect(() => {
		pinned.current = true;
	}, [conversation.sessionId]);

	// A transcript that loads while the panel is hidden has no height yet, and the prompt box
	// grows when context is added: keep following the bottom when the size changes.
	const hasTurns = conversation.turns.length > 0 || conversation.busy;
	useLayoutEffect(() => {
		const element = scroller.current;
		if (!element) {
			return undefined;
		}
		const observer = new ResizeObserver(() => {
			if (pinned.current) {
				element.scrollTop = element.scrollHeight;
			}
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [hasTurns]);

	const onScroll = () => {
		const element = scroller.current;
		if (element) {
			pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
		}
	};

	if (!conversation.turns.length && !conversation.busy) {
		return <Welcome sessions={sessions} strings={strings} post={post} onStarter={onStarter} onShowHistory={onShowHistory} />;
	}

	const last = conversation.turns[conversation.turns.length - 1];
	const showWorking = conversation.busy && !conversation.permissions.length && (last?.kind !== 'assistant' || !last.parts.length);
	const revertIndex = conversation.revert ? conversation.turns.findIndex(turn => turn.id === conversation.revert?.messageId) : -1;
	const canUndo = !conversation.busy && !conversation.revert;

	return (
		<div className="transcript" ref={scroller} onScroll={onScroll} aria-live="polite">
			{conversation.turns.map((turn, index) => (
				<Turn key={turn.id} turn={turn} undone={revertIndex >= 0 && index >= revertIndex} canUndo={canUndo} busy={conversation.busy} strings={strings} post={post} />
			))}
			{showWorking && <div className="working"><WorkingMark />{strings.working}</div>}
		</div>
	);
}

interface WelcomeProps {
	readonly sessions: readonly SessionSummary[];
	readonly strings: PanelStrings;
	readonly post: Post;
	readonly onStarter: (text: string) => void;
	readonly onShowHistory: () => void;
}

/** How many conversations the home screen lists. */
const recentCount = 4;

/**
 * The home screen of a new conversation: recent conversations to continue, and prompts to start from.
 */
function Welcome({ sessions, strings, post, onStarter, onShowHistory }: WelcomeProps) {
	const starters = [strings.starterExplain, strings.starterFixTests, strings.starterReview];
	const recent = sessions.slice(0, recentCount);
	return (
		<div className="transcript home">
			<div className="home-hero">
				<Logo />
				<h2>{strings.emptyTitle}</h2>
				<p>{strings.emptyHint}</p>
			</div>
			{recent.length > 0 && (
				<div className="home-section">
					<div className="home-section-header">
						<h3 className="section-label">{strings.recentTitle}</h3>
						<button type="button" className="link-button" onClick={onShowHistory}>{strings.viewAllHistory}</button>
					</div>
					<ul className="session-list">
						{recent.map(session => <SessionRow key={session.id} session={session} active={false} strings={strings} post={post} onOpen={() => post({ type: 'selectSession', id: session.id })} />)}
					</ul>
				</div>
			)}
			<div className="home-section">
				<h3 className="section-label">{strings.startersLabel}</h3>
				<div className="starter-list">
					{starters.map(text => <button key={text} type="button" className="starter" onClick={() => onStarter(text)}>{text}</button>)}
				</div>
			</div>
			<p className="home-footer">
				{strings.tipRules} <button type="button" className="link-button" onClick={() => post({ type: 'editProjectRules' })}>{strings.editProjectRules}</button>
			</p>
		</div>
	);
}

interface TurnProps {
	readonly turn: ChatTurn;
	/** Part of a staged undo: shown dimmed. */
	readonly undone: boolean;
	readonly canUndo: boolean;
	readonly busy: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
}

function Turn({ turn, undone, canUndo, busy, strings, post }: TurnProps) {
	const undoneClass = undone ? ' turn-undone' : '';
	switch (turn.kind) {
		case 'user':
			return (
				<div className={`turn-user-row${undoneClass}`}>
					{canUndo && (
						<IconButton label={strings.undoFromHere} onClick={() => post({ type: 'undoFrom', messageId: turn.id })}>{icons.undo}</IconButton>
					)}
					<div className="turn turn-user">
						{turn.text}
						{turn.context && <ContextChips items={turn.context} strings={strings} post={post} />}
					</div>
				</div>
			);
		case 'notice':
			return <div className={`turn turn-notice notice-${turn.severity}${undoneClass}`} role={turn.severity === 'error' ? 'alert' : undefined}>{turn.text}</div>;
		case 'assistant':
			return (
				<div className={`turn turn-assistant${undoneClass}`}>
					{turn.parts.map(part => <Part key={`${part.kind}-${part.id}`} part={part} busy={busy} strings={strings} post={post} />)}
				</div>
			);
	}
}

function Part({ part, busy, strings, post }: { readonly part: AssistantPart; readonly busy: boolean; readonly strings: PanelStrings; readonly post: Post }) {
	switch (part.kind) {
		case 'text':
			return <Markdown text={part.text} copyLabel={strings.copy} />;
		case 'reasoning':
			return part.text.trim() ? (
				<details className="reasoning">
					<summary>{strings.thinking}</summary>
					<div className="reasoning-text">{part.text}</div>
				</details>
			) : null;
		case 'tool':
			return <ToolStepView step={part} busy={busy} strings={strings} post={post} />;
	}
}

/**
 * One agent step, collapsed to a single line until opened.
 */
function ToolStepView({ step, busy, strings, post }: { readonly step: ToolStep; readonly busy: boolean; readonly strings: PanelStrings; readonly post: Post }) {
	const hasDetails = !!(step.input || step.output);
	const stoppable = busy && step.stoppable;
	// A running command is opened so its output can be followed, and closed again when it ends
	// unless the user opened it.
	const [open, setOpen] = useState(!!stoppable);
	const autoOpened = useRef(!!stoppable);
	useLayoutEffect(() => {
		if (stoppable) {
			autoOpened.current = true;
			setOpen(true);
		} else if (autoOpened.current) {
			autoOpened.current = false;
			setOpen(false);
		}
	}, [stoppable]);
	return (
		<details className={`tool-step tool-${step.status}`} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
			<summary>
				<span className="tool-status" aria-hidden="true">{step.status === 'running' ? <span className="spinner" /> : step.status === 'completed' ? '✓' : '✕'}</span>
				<span className="tool-name">{step.name}</span>
				<span className="tool-title">{step.title !== step.name ? step.title : ''}</span>
				{step.exitCode !== undefined && <span className="tool-exit">{strings.exitCode.replace('{0}', String(step.exitCode))}</span>}
			</summary>
			{(step.hasDiff || stoppable) && (
				<div className="tool-actions">
					{step.hasDiff && <button type="button" className="secondary" onClick={() => post({ type: 'openDiff', toolId: step.id })}>{strings.openDiff}</button>}
					{stoppable && <button type="button" className="secondary" onClick={() => post({ type: 'stopCommand', toolId: step.id })}>{strings.stopCommand}</button>}
				</div>
			)}
			{hasDetails && (
				<div className="tool-details">
					{step.input && <><div className="tool-label">{strings.toolInput}</div><pre>{step.input}</pre></>}
					{step.output && <><div className="tool-label">{strings.toolOutput}</div><pre>{step.output}</pre></>}
				</div>
			)}
		</details>
	);
}

interface PermissionCardProps {
	readonly request: PermissionRequest;
	readonly strings: PanelStrings;
	readonly post: Post;
}

/**
 * The agent waits here until the user allows or denies the step.
 */
export function PermissionCard({ request, strings, post }: PermissionCardProps) {
	const heading = request.action === 'edit' ? strings.permissionEdit : request.action === 'shell' ? strings.permissionShell : strings.permissionOther;
	const reply = (decision: PermissionDecision) => post({ type: 'replyPermission', id: request.id, decision });
	const scope = (request.save.length ? request.save : request.resources).join(', ');
	return (
		<div className="permission-card" role="alertdialog" aria-label={heading}>
			<div className="permission-heading">{heading}</div>
			{request.files.length
				? (
					<ul className="permission-files">
						{request.files.map(file => (
							<li key={file.path}>
								<span className="permission-file">{file.path}</span>
								<span className="diff-stat"><span className="diff-added">+{file.additions}</span> <span className="diff-removed">−{file.deletions}</span></span>
								<button type="button" className="secondary" onClick={() => post({ type: 'reviewPermission', id: request.id, path: file.path })}>{strings.review}</button>
							</li>
						))}
					</ul>
				)
				: <pre className="permission-resources">{request.resources.join('\n') || request.action}</pre>}
			<div className="permission-actions">
				<button type="button" onClick={() => reply('once')}>{strings.allowOnce}</button>
				<button type="button" className="secondary" title={strings.allowSessionHint.replace('{0}', scope)} onClick={() => reply('session')}>{strings.allowSession}</button>
				<button type="button" className="secondary" title={strings.allowAlwaysHint.replace('{0}', scope)} onClick={() => reply('always')}>{strings.allowAlways}</button>
				<button type="button" className="secondary" onClick={() => reply('reject')}>{strings.deny}</button>
			</div>
		</div>
	);
}

/**
 * Shown while an undo can still be reversed.
 */
export function RevertBanner({ revert, strings, post }: { readonly revert: RevertState; readonly strings: PanelStrings; readonly post: Post }) {
	return (
		<div className="revert-banner" role="status">
			<div className="revert-text">
				<span>{strings.revertBanner.replace('{0}', String(revert.files.length))}</span>
				<span className="revert-hint">{strings.revertHint}</span>
			</div>
			<button type="button" className="secondary" onClick={() => post({ type: 'redo' })}>{strings.redo}</button>
		</div>
	);
}

/**
 * What the user is writing: the prompt and the context that goes with it.
 */
export interface Draft {
	readonly text: string;
	readonly context: readonly ContextItem[];
}

export const emptyDraft: Draft = { text: '', context: [] };

/**
 * Files the engine found for an `@` mention.
 */
export interface FileMatches {
	readonly query: string;
	readonly items: readonly ContextItem[];
}

interface ComposerProps {
	readonly busy: boolean;
	readonly enabled: boolean;
	readonly mode: AgentMode;
	readonly approval: ApprovalMode;
	readonly models: readonly ModelOption[];
	readonly selectedModel: ModelRef | undefined;
	readonly onManageModels: () => void;
	readonly draft: Draft;
	readonly onDraftChange: (draft: Draft) => void;
	/** Adds pasted or dropped files to the prompt, skipping ones already there. */
	readonly onAddContext: (items: readonly ContextItem[]) => void;
	readonly matches: FileMatches | undefined;
	/** Changes when the prompt box should take focus. */
	readonly focusRequest: number;
	readonly strings: PanelStrings;
	readonly post: Post;
}

interface Mention {
	/** Where the `@` is in the text. */
	readonly start: number;
	readonly query: string;
}

/**
 * The prompt box with its context. Enter sends, Shift+Enter adds a line, `@` mentions a file,
 * and Stop interrupts the agent.
 */
export function Composer({ busy, enabled, mode, approval, models, selectedModel, onManageModels, draft, onDraftChange, onAddContext, matches, focusRequest, strings, post }: ComposerProps) {
	const textarea = useRef<HTMLTextAreaElement>(null);
	const [problem, setProblem] = useState<string | undefined>(undefined);
	const [dragging, setDragging] = useState(false);
	const pastedCount = useRef(0);
	const model = selectedModel ? models.find(item => sameModel(item, selectedModel)) : undefined;
	const imageWarning = model && !model.images && draft.context.some(item => item.image) ? format(strings.imagesNotSupported, model.name) : undefined;

	/** Reads pasted or dropped files into the prompt. Images get a thumbnail. */
	const addFiles = async (files: readonly File[], pasted: boolean) => {
		const items: ContextItem[] = [];
		for (const file of files) {
			if (file.size > maxAttachmentBytes) {
				setProblem(format(strings.fileTooLarge, file.name || strings.pastedImage.replace('{0}', '')));
				continue;
			}
			const uri = await readAsDataUrl(file);
			const image = file.type.startsWith('image/');
			const label = pasted && image ? `${format(strings.pastedImage, String(++pastedCount.current))}.${file.type.slice(6).replace('jpeg', 'jpg')}` : file.name;
			items.push({ uri, label, image, preview: image && file.size <= maxPreviewBytes ? uri : undefined });
		}
		if (items.length) {
			onAddContext(items);
		}
	};

	const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
		const files = [...event.clipboardData.files].filter(file => file.type.startsWith('image/'));
		if (files.length) {
			event.preventDefault();
			setProblem(undefined);
			void addFiles(files, true);
		}
	};

	const onDragOver = (event: DragEvent<HTMLDivElement>) => {
		if (enabled && [...event.dataTransfer.types].some(type => type === 'Files' || type === 'text/uri-list' || type === codeUriList)) {
			event.preventDefault();
			event.dataTransfer.dropEffect = 'copy';
			setDragging(true);
		}
	};

	const onDrop = (event: DragEvent<HTMLDivElement>) => {
		setDragging(false);
		if (!enabled) {
			return;
		}
		event.preventDefault();
		setProblem(undefined);
		// Files dragged from the Explorer or an editor tab arrive as URIs; files from the system as file data.
		const uris = (event.dataTransfer.getData(codeUriList) || event.dataTransfer.getData('text/uri-list'))
			.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
		if (uris.length) {
			post({ type: 'attachUris', uris });
		} else if (event.dataTransfer.files.length) {
			void addFiles([...event.dataTransfer.files], false);
		}
	};
	const [mention, setMention] = useState<Mention | undefined>(undefined);
	const [highlight, setHighlight] = useState(0);
	const canSend = enabled && !busy && !!draft.text.trim();
	const suggestions = mention && matches?.query === mention.query ? matches.items : undefined;

	useEffect(() => {
		if (focusRequest) {
			textarea.current?.focus();
		}
	}, [focusRequest]);

	const send = () => {
		if (canSend) {
			post({ type: 'sendPrompt', text: draft.text, context: draft.context });
			onDraftChange(emptyDraft);
			setMention(undefined);
		}
	};

	/** Opens, updates or closes the file list for an `@` mention typed before the caret. */
	const trackMention = (text: string, caret: number) => {
		const match = /(?:^|\s)@(?<query>[^\s@]*)$/.exec(text.slice(0, caret));
		const query = match?.groups?.query;
		if (query === undefined) {
			setMention(undefined);
			return;
		}
		const start = caret - query.length - 1;
		if (mention?.query !== query || mention.start !== start) {
			setMention({ start, query });
			setHighlight(0);
			post({ type: 'findFiles', query });
		}
	};

	const pick = (item: ContextItem) => {
		if (!mention) {
			return;
		}
		const inserted = `@${item.label} `;
		const text = draft.text.slice(0, mention.start) + inserted + draft.text.slice(mention.start + 1 + mention.query.length);
		const context = draft.context.some(existing => existing.uri === item.uri) ? draft.context : [...draft.context, { ...item, mentioned: true }];
		onDraftChange({ text, context });
		setMention(undefined);
		const caret = mention.start + inserted.length;
		requestAnimationFrame(() => {
			textarea.current?.focus();
			textarea.current?.setSelectionRange(caret, caret);
		});
	};

	const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
		if (event.nativeEvent.isComposing) {
			return;
		}
		if (mention && (event.key === 'Escape')) {
			event.preventDefault();
			event.stopPropagation();
			setMention(undefined);
			return;
		}
		if (suggestions?.length) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault();
				const step = event.key === 'ArrowDown' ? 1 : -1;
				setHighlight(current => (current + step + suggestions.length) % suggestions.length);
				return;
			}
			if (event.key === 'Enter' || event.key === 'Tab') {
				event.preventDefault();
				pick(suggestions[Math.min(highlight, suggestions.length - 1)]);
				return;
			}
		}
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			send();
		}
	};

	const removeItem = (item: ContextItem) => onDraftChange({ ...draft, context: draft.context.filter(existing => existing !== item) });

	return (
		<div className={`composer${dragging ? ' dragging' : ''}`} onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
			{mention && suggestions && (
				<ul className="mention-list" role="listbox" aria-label={strings.addContext}>
					{suggestions.length === 0 && <li className="mention-empty">{strings.noFilesFound}</li>}
					{suggestions.map((item, index) => (
						<li
							key={item.uri}
							role="option"
							aria-selected={index === highlight}
							className={index === highlight ? 'mention-item selected' : 'mention-item'}
							onMouseDown={event => { event.preventDefault(); pick(item); }}
							onMouseEnter={() => setHighlight(index)}
						>
							{item.label}
						</li>
					))}
				</ul>
			)}
			{draft.context.length > 0 && <ContextChips items={draft.context} strings={strings} post={post} onRemove={removeItem} />}
			<textarea
				ref={textarea}
				value={draft.text}
				rows={3}
				placeholder={strings.promptPlaceholder}
				aria-label={strings.promptPlaceholder}
				disabled={!enabled}
				onChange={event => {
					onDraftChange({ ...draft, text: event.target.value });
					trackMention(event.target.value, event.target.selectionStart);
				}}
				onSelect={event => trackMention(event.currentTarget.value, event.currentTarget.selectionStart)}
				onBlur={() => setMention(undefined)}
				onKeyDown={onKeyDown}
				onPaste={onPaste}
			/>
			{(imageWarning || problem) && (
				<div className="composer-warning" role="status">
					<Icon size={14}>{icons.warning}</Icon>
					<span>{imageWarning ?? problem}</span>
				</div>
			)}
			<div className="composer-toolbar">
				<AttachPicker enabled={enabled} strings={strings} post={post} />
				{mode === 'agent' && <ApprovalPicker approval={approval} enabled={enabled} strings={strings} post={post} />}
				<ModePicker mode={mode} enabled={enabled} strings={strings} post={post} />
				<ModelPicker models={models} selected={selectedModel} enabled={enabled} strings={strings} post={post} onManage={onManageModels} />
				<span className="composer-spacer" />
				{busy
					? <button type="button" className="send-button stop" title={strings.stop} aria-label={strings.stop} onClick={() => post({ type: 'stop' })}><Icon size={14}>{icons.stop}</Icon></button>
					: <button type="button" className="send-button" title={strings.send} aria-label={strings.send} disabled={!canSend} onClick={send}><Icon size={14}>{icons.send}</Icon></button>}
			</div>
		</div>
	);
}

/** The engine accepts attachments up to 20 MB. */
const maxAttachmentBytes = 20 * 1024 * 1024;
/** Larger images get an icon instead of a thumbnail, to keep the panel light. */
const maxPreviewBytes = 2 * 1024 * 1024;
/** What VS Code puts on a drag from the Explorer or an editor tab. */
const codeUriList = 'application/vnd.code.uri-list';

function readAsDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	});
}

interface ContextChipsProps {
	readonly items: readonly ContextItem[];
	readonly strings: PanelStrings;
	readonly post: Post;
	readonly onRemove?: (item: ContextItem) => void;
}

/**
 * Files and lines sent, or about to be sent, with a prompt. Clicking one opens it.
 */
function ContextChips({ items, strings, post, onRemove }: ContextChipsProps) {
	return (
		<ul className="context-chips">
			{items.map(item => (
				<li key={item.uri} className="context-chip">
					<button type="button" className="context-open" title={strings.openContext.replace('{0}', item.label)} disabled={!item.uri} onClick={() => post({ type: 'openContext', uri: item.uri })}>
						{item.preview ? <img className="context-thumbnail" src={item.preview} alt="" /> : item.image && <Icon size={12}>{icons.image}</Icon>}
						<span className="context-label">{item.label}</span>
					</button>
					{onRemove && (
						<button type="button" className="context-remove" title={strings.removeContext.replace('{0}', item.label)} aria-label={strings.removeContext.replace('{0}', item.label)} onClick={() => onRemove(item)}>
							<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
						</button>
					)}
				</li>
			))}
		</ul>
	);
}
