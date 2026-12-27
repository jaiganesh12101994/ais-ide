/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { useEffect, useState } from 'react';
import type { AgentMode, ApprovalMode, CatalogProvider, ContextItem, EngineState, ExtensionMessage, ModelOption, ModelRef, PanelMessage, PanelStrings, PanelView, ProviderEntry, ProviderTestState, SessionSummary, SettingsTab } from '../src/protocol';
import { Composer, ConversationHeader, emptyDraft, PermissionCard, RevertBanner, Transcript, type Draft, type FileMatches } from './chat';
import { applyChatEvent, emptyConversation, type ConversationState } from './chatState';
import { HistoryView } from './history';
import { SettingsView } from './settings';

interface AppProps {
	readonly post: (message: PanelMessage) => void;
}

/**
 * Root of the AIS Agent panel. Shows the open conversation, the History screen or Settings;
 * the panel's title bar has the buttons that switch between them.
 */
export function App({ post }: AppProps) {
	const [strings, setStrings] = useState<PanelStrings | undefined>(undefined);
	const [engineState, setEngineState] = useState<EngineState>({ kind: 'stopped' });
	const [sessions, setSessions] = useState<readonly SessionSummary[]>([]);
	const [activeId, setActiveId] = useState<string | undefined>(undefined);
	const [conversation, setConversation] = useState<ConversationState>(emptyConversation);
	const [models, setModels] = useState<readonly ModelOption[]>([]);
	const [selectedModel, setSelectedModel] = useState<ModelRef | undefined>(undefined);
	const [providers, setProviders] = useState<readonly ProviderEntry[]>([]);
	const [catalog, setCatalog] = useState<readonly CatalogProvider[]>([]);
	const [ollamaDetected, setOllamaDetected] = useState(false);
	const [freeModels, setFreeModels] = useState(true);
	const [tests, setTests] = useState<ReadonlyMap<string, ProviderTestState>>(new Map());
	const [mode, setMode] = useState<AgentMode>('agent');
	const [approval, setApproval] = useState<ApprovalMode>('manual');
	const [view, setView] = useState<PanelView>('chat');
	const [settingsTab, setSettingsTab] = useState<SettingsTab>('models');
	const [draft, setDraft] = useState<Draft>(emptyDraft);
	const [fileMatches, setFileMatches] = useState<FileMatches | undefined>(undefined);
	const [focusRequest, setFocusRequest] = useState(0);

	useEffect(() => {
		const onMessage = (event: MessageEvent<ExtensionMessage>) => {
			const message = event.data;
			switch (message.type) {
				case 'init':
					setStrings(message.strings);
					setEngineState(message.state);
					break;
				case 'engineState':
					setEngineState(message.state);
					if (message.state.kind === 'starting') {
						setTests(new Map());
					}
					break;
				case 'sessions':
					setSessions(message.sessions);
					setActiveId(message.activeId);
					break;
				case 'transcript':
					setConversation({ sessionId: message.sessionId, turns: message.turns, busy: message.busy, permissions: message.permissions, revert: message.revert });
					break;
				case 'chatEvent':
					setConversation(current => current.sessionId === message.sessionId ? applyChatEvent(current, message.event) : current);
					break;
				case 'models':
					setModels(message.models);
					setSelectedModel(message.selected);
					break;
				case 'providers':
					setProviders(message.providers);
					setCatalog(message.catalog);
					setOllamaDetected(message.ollamaDetected);
					setFreeModels(message.freeModels);
					break;
				case 'mode':
					setMode(message.mode);
					setApproval(message.approval);
					break;
				case 'providerTest':
					setTests(current => new Map(current).set(message.id, message.state));
					break;
				case 'showView':
					setView(message.view);
					if (message.tab) {
						setSettingsTab(message.tab);
					}
					break;
				case 'addContext':
					setView('chat');
					setDraft(current => addToDraft(current, message.items, message.prefill));
					setFocusRequest(current => current + 1);
					break;
				case 'fileMatches':
					setFileMatches({ query: message.query, items: message.items });
					break;
			}
		};
		window.addEventListener('message', onMessage);
		post({ type: 'ready' });
		return () => window.removeEventListener('message', onMessage);
	}, [post]);

	if (!strings) {
		return null;
	}

	const ready = engineState.kind === 'ready';
	const showSettings = (tab: SettingsTab) => {
		setSettingsTab(tab);
		setView('settings');
	};

	if (view === 'history') {
		return (
			<main className="panel">
				<HistoryView sessions={sessions} activeId={activeId} strings={strings} post={post} onBack={() => setView('chat')} onOpen={() => setView('chat')} />
			</main>
		);
	}
	if (view === 'settings') {
		return (
			<main className="panel">
				{!ready && <EngineStatus state={engineState} strings={strings} post={post} />}
				<SettingsView
					tab={settingsTab}
					onTabChange={setSettingsTab}
					models={models}
					selectedModel={selectedModel}
					providers={providers}
					catalog={catalog}
					ollamaDetected={ollamaDetected}
					freeModels={freeModels}
					tests={tests}
					engineState={engineState}
					strings={strings}
					post={post}
					onBack={() => setView('chat')}
				/>
			</main>
		);
	}

	const activeSession = sessions.find(session => session.id === activeId);
	const hasTurns = conversation.turns.length > 0 || conversation.busy;
	return (
		<main className="panel">
			{activeSession && hasTurns && (
				<ConversationHeader
					session={activeSession}
					canUndo={ready && !conversation.busy && !conversation.revert && conversation.turns.some(turn => turn.kind === 'user')}
					strings={strings}
					post={post}
				/>
			)}
			{!ready && <EngineStatus state={engineState} strings={strings} post={post} />}
			<Transcript
				conversation={conversation}
				sessions={sessions}
				strings={strings}
				post={post}
				onStarter={text => {
					setDraft(current => ({ ...current, text }));
					setFocusRequest(current => current + 1);
				}}
				onShowHistory={() => setView('history')}
			/>
			{conversation.revert && <RevertBanner revert={conversation.revert} strings={strings} post={post} />}
			{conversation.permissions.map(request => <PermissionCard key={request.id} request={request} strings={strings} post={post} />)}
			<Composer
				busy={conversation.busy}
				enabled={ready}
				mode={mode}
				approval={approval}
				models={models}
				selectedModel={selectedModel}
				onManageModels={() => showSettings('models')}
				draft={draft}
				onDraftChange={setDraft}
				onAddContext={items => setDraft(current => addToDraft(current, items, undefined))}
				matches={fileMatches}
				focusRequest={focusRequest}
				strings={strings}
				post={post}
			/>
		</main>
	);
}

/**
 * Adds context to the prompt being written, skipping items already there, and appends
 * suggested prompt text.
 */
function addToDraft(draft: Draft, items: readonly ContextItem[], prefill: string | undefined): Draft {
	const context = [...draft.context];
	for (const item of items) {
		if (!context.some(existing => existing.uri === item.uri)) {
			context.push(item);
		}
	}
	const text = !prefill ? draft.text : draft.text.trim() ? `${draft.text.trimEnd()}\n${prefill}` : prefill;
	return { text, context };
}

interface EngineStatusProps {
	readonly state: EngineState;
	readonly strings: PanelStrings;
	readonly post: (message: PanelMessage) => void;
}

function EngineStatus({ state, strings, post }: EngineStatusProps) {
	const { label, detail } = describeState(state, strings);
	const canRestart = state.kind === 'error' || state.kind === 'stopped';
	return (
		<section className={`engine-status engine-status-${state.kind}`} role="status" aria-live="polite">
			<span className="engine-status-dot" aria-hidden="true" />
			<div className="engine-status-text">
				<span className="engine-status-label">{label}</span>
				{detail && <span className="engine-status-detail">{detail}</span>}
			</div>
			<div className="engine-status-actions">
				{canRestart && <button type="button" onClick={() => post({ type: 'restartEngine' })}>{strings.restart}</button>}
				<button type="button" className="secondary" onClick={() => post({ type: 'showLog' })}>{strings.showLog}</button>
			</div>
		</section>
	);
}

function describeState(state: EngineState, strings: PanelStrings): { label: string; detail?: string } {
	switch (state.kind) {
		case 'starting': return { label: strings.statusStarting };
		case 'ready': return { label: strings.statusReady, detail: strings.engineVersion.replace('{0}', state.version) };
		case 'missing': return { label: strings.statusMissing, detail: state.platform };
		case 'error': return { label: strings.statusError, detail: state.message };
		case 'stopped': return { label: strings.statusStopped };
	}
}
