/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { useEffect, useMemo, useRef, useState } from 'react';
import type { PanelMessage, PanelStrings, SessionSummary } from '../src/protocol';
import { Icon, IconButton, icons, relativeTime } from './ui';

type Post = (message: PanelMessage) => void;

interface HistoryViewProps {
	readonly sessions: readonly SessionSummary[];
	readonly activeId: string | undefined;
	readonly strings: PanelStrings;
	readonly post: Post;
	readonly onBack: () => void;
	/** Called after a conversation is opened, to return to it. */
	readonly onOpen: () => void;
}

/**
 * Every conversation in the workspace, newest first and grouped by date, with search.
 */
export function HistoryView({ sessions, activeId, strings, post, onBack, onOpen }: HistoryViewProps) {
	const [query, setQuery] = useState('');
	const search = useRef<HTMLInputElement>(null);
	useEffect(() => search.current?.focus(), []);

	const groups = useMemo(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		const matches = sessions.filter(session => words.every(word => session.title.toLowerCase().includes(word)));
		return groupByDate(matches, strings);
	}, [sessions, query, strings]);

	const open = (id: string) => {
		post({ type: 'selectSession', id });
		onOpen();
	};

	return (
		<section className="screen" aria-label={strings.historyTitle}>
			<ScreenHeader title={strings.historyTitle} backLabel={strings.back} onBack={onBack} />
			<div className="search-box">
				<Icon size={14}>{icons.search}</Icon>
				<input ref={search} value={query} placeholder={strings.searchHistory} aria-label={strings.searchHistory} onChange={event => setQuery(event.target.value)} />
			</div>
			<div className="screen-body">
				{!sessions.length && <p className="screen-empty">{strings.noHistory}</p>}
				{!!sessions.length && !groups.length && <p className="screen-empty">{strings.noHistoryMatches}</p>}
				{groups.map(group => (
					<div key={group.label} className="history-group">
						<h3 className="section-label">{group.label}</h3>
						<ul className="session-list">
							{group.sessions.map(session => (
								<SessionRow key={session.id} session={session} active={session.id === activeId} strings={strings} post={post} onOpen={() => open(session.id)} showActions />
							))}
						</ul>
					</div>
				))}
			</div>
		</section>
	);
}

interface SessionRowProps {
	readonly session: SessionSummary;
	readonly active: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
	readonly onOpen: () => void;
	readonly showActions?: boolean;
}

/**
 * One conversation: its title and when it last changed. Opens on click.
 */
export function SessionRow({ session, active, strings, post, onOpen, showActions }: SessionRowProps) {
	return (
		<li className={`session-row${active ? ' active' : ''}`}>
			<button type="button" className="session-open" onClick={onOpen} title={session.title}>
				<span className="session-title">{session.title}</span>
				<span className="session-time">{relativeTime(session.updated, strings)}</span>
			</button>
			{showActions && (
				<span className="session-actions">
					<IconButton label={strings.renameSession} onClick={() => post({ type: 'renameSession', id: session.id })}>{icons.rename}</IconButton>
					<IconButton label={strings.deleteSession} onClick={() => post({ type: 'deleteSession', id: session.id })}>{icons.trash}</IconButton>
				</span>
			)}
		</li>
	);
}

/**
 * The title row of a secondary screen, with a back button.
 */
export function ScreenHeader({ title, backLabel, onBack }: { readonly title: string; readonly backLabel: string; readonly onBack: () => void }) {
	return (
		<div className="screen-header">
			<IconButton label={backLabel} onClick={onBack}>{icons.back}</IconButton>
			<h2 className="screen-title">{title}</h2>
		</div>
	);
}

interface SessionGroup {
	readonly label: string;
	readonly sessions: readonly SessionSummary[];
}

function groupByDate(sessions: readonly SessionSummary[], strings: PanelStrings): SessionGroup[] {
	const startOfToday = new Date();
	startOfToday.setHours(0, 0, 0, 0);
	const today = startOfToday.getTime();
	const day = 24 * 60 * 60 * 1000;
	const buckets: { label: string; from: number; sessions: SessionSummary[] }[] = [
		{ label: strings.today, from: today, sessions: [] },
		{ label: strings.yesterday, from: today - day, sessions: [] },
		{ label: strings.last7Days, from: today - 7 * day, sessions: [] },
		{ label: strings.older, from: -Infinity, sessions: [] },
	];
	for (const session of sessions) {
		buckets.find(bucket => session.updated >= bucket.from)?.sessions.push(session);
	}
	return buckets.filter(bucket => bucket.sessions.length).map(({ label, sessions: items }) => ({ label, sessions: items }));
}
