/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import type { AssistantPart, ChatEvent, ChatTurn, PermissionRequest, RevertState, TextPart } from '../src/protocol';

/**
 * The open conversation as the panel shows it.
 */
export interface ConversationState {
	readonly sessionId: string | undefined;
	readonly turns: readonly ChatTurn[];
	readonly busy: boolean;
	readonly permissions: readonly PermissionRequest[];
	readonly revert: RevertState | undefined;
}

export const emptyConversation: ConversationState = { sessionId: undefined, turns: [], busy: false, permissions: [], revert: undefined };

/**
 * Applies one live change from the extension to the open conversation.
 */
export function applyChatEvent(state: ConversationState, event: ChatEvent): ConversationState {
	switch (event.type) {
		case 'userMessage':
			if (state.turns.some(turn => turn.id === event.id)) {
				return state;
			}
			return { ...state, turns: [...state.turns, { kind: 'user', id: event.id, text: event.text, context: event.context }] };
		case 'notice': {
			// A failed step and the failed run that follows it report the same error.
			const previous = state.turns[state.turns.length - 1];
			if (previous?.kind === 'notice' && previous.text === event.text && previous.severity === event.severity) {
				return state;
			}
			return { ...state, turns: [...state.turns, { kind: 'notice', id: event.id, text: event.text, severity: event.severity }] };
		}
		case 'busy':
			return { ...state, busy: event.busy, permissions: event.busy ? state.permissions : [] };
		case 'permissionAsked':
			if (state.permissions.some(p => p.id === event.request.id)) {
				return state;
			}
			return { ...state, permissions: [...state.permissions, event.request] };
		case 'permissionResolved':
			return { ...state, permissions: state.permissions.filter(p => p.id !== event.id) };
		case 'revert':
			return { ...state, revert: event.revert };
		case 'textDelta':
			return updateAssistant(state, event.messageId, parts => {
				const index = parts.findIndex(part => part.kind === event.kind && part.id === event.partId);
				const previous = index >= 0 ? parts[index] : undefined;
				const text: TextPart = { kind: event.kind, id: event.partId, text: (previous?.kind === event.kind ? previous.text : '') + event.delta };
				return index < 0 ? [...parts, text] : replaceAt(parts, index, text);
			});
		case 'toolUpdate':
			return updateAssistant(state, event.messageId, parts => {
				const index = parts.findIndex(part => part.kind === 'tool' && part.id === event.step.id);
				return index < 0 ? [...parts, event.step] : replaceAt(parts, index, event.step);
			});
	}
}

function updateAssistant(state: ConversationState, messageId: string, update: (parts: readonly AssistantPart[]) => readonly AssistantPart[]): ConversationState {
	const index = state.turns.findIndex(turn => turn.kind === 'assistant' && turn.id === messageId);
	if (index < 0) {
		return { ...state, turns: [...state.turns, { kind: 'assistant', id: messageId, parts: update([]) }] };
	}
	const turn = state.turns[index];
	const parts = turn.kind === 'assistant' ? turn.parts : [];
	return { ...state, turns: replaceAt(state.turns, index, { kind: 'assistant', id: messageId, parts: update(parts) }) };
}

function replaceAt<T>(items: readonly T[], index: number, item: T): readonly T[] {
	const copy = [...items];
	copy[index] = item;
	return copy;
}
