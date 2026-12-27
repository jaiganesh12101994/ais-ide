/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { useEffect, type ReactNode, type RefObject } from 'react';
import type { PanelStrings } from '../src/protocol';

/**
 * A 16 px line icon drawn with the current text color.
 */
export function Icon({ children, size = 16 }: { readonly children: ReactNode; readonly size?: number }) {
	return (
		<svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
	);
}

/** Paths of the icons the panel uses. */
export const icons = {
	plus: <path d="M8 3v10M3 8h10" />,
	undo: <path d="M4 6.5h6a3 3 0 010 6H7M4 6.5L6.5 4M4 6.5L6.5 9" />,
	rename: <path d="M3 13h3l7-7-3-3-7 7zM9 4l3 3" />,
	trash: <path d="M3 4h10M6 4V2.5h4V4M4.5 4l.7 9.5h5.6l.7-9.5" />,
	shield: <path d="M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z" />,
	shieldCheck: <><path d="M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z" /><path d="M5.8 8l1.6 1.6 2.8-3.2" /></>,
	shieldWarning: <><path d="M8 2l5 2v4c0 3-2 5-5 6-3-1-5-3-5-6V4z" /><path d="M8 5.2v3M8 10.3v.1" /></>,
	sliders: <><path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6" /><circle cx="10" cy="5" r="1.5" /><circle cx="6" cy="11" r="1.5" /></>,
	home: <path d="M2.5 7.5L8 3l5.5 4.5M4 6.5V13h3v-3.5h2V13h3V6.5" />,
	back: <path d="M10 3L5 8l5 5" />,
	chevronDown: <path d="M4 6l4 4 4-4" />,
	check: <path d="M3.5 8.5l3 3 6-7" />,
	search: <><circle cx="7" cy="7" r="4" /><path d="M10 10l3.5 3.5" /></>,
	attach: <path d="M10.5 4.5L5.8 9.2a1.5 1.5 0 002.1 2.1l4.6-4.6a3 3 0 00-4.2-4.2L3.7 7.1a4.5 4.5 0 006.4 6.4l3.4-3.4" />,
	send: <path d="M8 13V3M3.5 7.5L8 3l4.5 4.5" />,
	stop: <rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none" />,
	chat: <path d="M3 3.5h10v7H8l-3 2.5v-2.5H3z" />,
	agent: <><rect x="3" y="4.5" width="10" height="8" rx="2" /><path d="M8 2v2.5M6 8.5v.5M10 8.5v.5" /></>,
	history: <><path d="M2.8 8a5.2 5.2 0 101.5-3.7" /><path d="M2.5 2.5v2.3h2.3M8 5.2V8l2 1.3" /></>,
	key: <><circle cx="5.5" cy="10.5" r="2.5" /><path d="M7.3 8.7L13 3M11 5l1.5 1.5M9.5 6.5L11 8" /></>,
	server: <><rect x="2.5" y="3" width="11" height="4" rx="1" /><rect x="2.5" y="9" width="11" height="4" rx="1" /><path d="M5 5h.01M5 11h.01" /></>,
	cube: <path d="M8 2l5.5 3v6L8 14l-5.5-3V5zM2.5 5L8 8l5.5-3M8 8v6" />,
	file: <path d="M4 2h5l3 3v9H4zM9 2v3h3" />,
	files: <><path d="M5.5 4.5H4v9h6.5V12" /><path d="M6 2h4.5L13 4.5V11H6z" /></>,
	image: <><rect x="2" y="3" width="12" height="10" rx="1.5" /><circle cx="6" cy="6.5" r="1.2" /><path d="M2.5 12l3.5-3.5 2.5 2.5 2-2 3 3" /></>,
	warning: <path d="M8 2.5l6 10.5H2zM8 7v2.5M8 11.2v.1" />,
};

interface IconButtonProps {
	readonly label: string;
	readonly disabled?: boolean;
	readonly onClick: () => void;
	readonly children: ReactNode;
	readonly className?: string;
}

/**
 * A square button showing only an icon, with the label as tooltip and accessible name.
 */
export function IconButton({ label, disabled, onClick, children, className }: IconButtonProps) {
	return (
		<button type="button" className={`icon-button${className ? ` ${className}` : ''}`} title={label} aria-label={label} disabled={disabled} onClick={onClick}>
			<Icon>{children}</Icon>
		</button>
	);
}

/**
 * Closes a pop-up menu when the user clicks outside it or presses Escape.
 */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void): void {
	useEffect(() => {
		if (!open) {
			return undefined;
		}
		const onPointer = (event: MouseEvent) => {
			if (ref.current && !ref.current.contains(event.target as Node)) {
				onClose();
			}
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				event.stopPropagation();
				onClose();
			}
		};
		window.addEventListener('mousedown', onPointer);
		window.addEventListener('keydown', onKey, true);
		return () => {
			window.removeEventListener('mousedown', onPointer);
			window.removeEventListener('keydown', onKey, true);
		};
	}, [ref, open, onClose]);
}

/**
 * Fills the `{0}` placeholder of a localized string.
 */
export function format(template: string, value: string): string {
	return template.replace('{0}', value);
}

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/**
 * A short time such as "5 min ago", for conversation lists.
 */
export function relativeTime(time: number, strings: PanelStrings, now = Date.now()): string {
	const elapsed = Math.max(0, now - time);
	if (elapsed < minute) {
		return strings.justNow;
	}
	if (elapsed < hour) {
		return format(strings.minutesAgo, String(Math.floor(elapsed / minute)));
	}
	if (elapsed < day) {
		return format(strings.hoursAgo, String(Math.floor(elapsed / hour)));
	}
	if (elapsed < 7 * day) {
		return format(strings.daysAgo, String(Math.floor(elapsed / day)));
	}
	return new Date(time).toLocaleDateString();
}
