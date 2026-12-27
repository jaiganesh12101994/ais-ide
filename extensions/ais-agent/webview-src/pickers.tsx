/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { AgentMode, ApprovalMode, ModelOption, ModelRef, PanelMessage, PanelStrings } from '../src/protocol';
import { Icon, icons, useDismiss } from './ui';

type Post = (message: PanelMessage) => void;

interface ModePickerProps {
	readonly mode: AgentMode;
	readonly enabled: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
}

/**
 * Switches between Chat (answers only) and Agent (may change files and run commands).
 */
export function ModePicker({ mode, enabled, strings, post }: ModePickerProps) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setOpen(false), []);
	useDismiss(root, open, close);
	const modes: readonly { readonly id: AgentMode; readonly label: string; readonly hint: string }[] = [
		{ id: 'chat', label: strings.modeChat, hint: strings.modeChatHint },
		{ id: 'agent', label: strings.modeAgent, hint: strings.modeAgentHint },
	];
	const current = modes.find(item => item.id === mode) ?? modes[1];
	return (
		<div className="picker picker-mode" ref={root}>
			<button type="button" className="picker-trigger" aria-haspopup="listbox" aria-expanded={open} title={`${current.label}: ${current.hint}`} aria-label={`${strings.modeLabel}: ${current.label}`} disabled={!enabled} onClick={() => setOpen(!open)}>
				<Icon size={14}>{mode === 'chat' ? icons.chat : icons.agent}</Icon>
				<span className="picker-label">{current.label}</span>
				<Icon size={12}>{icons.chevronDown}</Icon>
			</button>
			{open && (
				<div className="popup popup-modes" role="listbox" aria-label={strings.modeLabel}>
					<div className="popup-heading">{strings.modeLabel}</div>
					{modes.map(item => (
						<button
							key={item.id}
							type="button"
							role="option"
							aria-selected={item.id === mode}
							className={`popup-option${item.id === mode ? ' selected' : ''}`}
							onClick={() => {
								setOpen(false);
								if (item.id !== mode) {
									post({ type: 'selectMode', mode: item.id });
								}
							}}
						>
							<span className="popup-option-icon"><Icon size={14}>{item.id === 'chat' ? icons.chat : icons.agent}</Icon></span>
							<span className="popup-option-text">
								<span className="popup-option-label">{item.label}</span>
								<span className="popup-option-hint">{item.hint}</span>
							</span>
							{item.id === mode && <span className="popup-option-check"><Icon size={14}>{icons.check}</Icon></span>}
						</button>
					))}
				</div>
			)}
		</div>
	);
}

interface ApprovalPickerProps {
	readonly approval: ApprovalMode;
	readonly enabled: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
}

/**
 * Chooses which of the agent's actions need the user's approval.
 */
export function ApprovalPicker({ approval, enabled, strings, post }: ApprovalPickerProps) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setOpen(false), []);
	useDismiss(root, open, close);
	const options: readonly { readonly id: ApprovalMode; readonly icon: ReactNode; readonly label: string; readonly hint: string }[] = [
		{ id: 'manual', icon: icons.shield, label: strings.approvalManual, hint: strings.approvalManualHint },
		{ id: 'auto', icon: icons.shieldCheck, label: strings.approvalAuto, hint: strings.approvalAutoHint },
		{ id: 'full', icon: icons.shieldWarning, label: strings.approvalFull, hint: strings.approvalFullHint },
		{ id: 'custom', icon: icons.sliders, label: strings.approvalCustom, hint: strings.approvalCustomHint },
	];
	const current = options.find(item => item.id === approval) ?? options[0];
	const title = `${current.label}: ${current.hint}`;
	return (
		<div className="picker picker-approval" ref={root}>
			<button type="button" className={`picker-trigger${approval === 'full' ? ' warning' : ''}`} aria-haspopup="listbox" aria-expanded={open} title={title} aria-label={title} disabled={!enabled} onClick={() => setOpen(!open)}>
				<Icon size={14}>{current.icon}</Icon>
				<Icon size={12}>{icons.chevronDown}</Icon>
			</button>
			{open && (
				<div className="popup" role="listbox" aria-label={strings.approvalLabel}>
					<div className="popup-heading">{strings.approvalLabel}</div>
					{options.map(item => (
						<button
							key={item.id}
							type="button"
							role="option"
							aria-selected={item.id === approval}
							className={`popup-option${item.id === approval ? ' selected' : ''}${item.id === 'full' ? ' warning' : ''}`}
							onClick={() => {
								setOpen(false);
								if (item.id !== approval) {
									post({ type: 'selectApproval', approval: item.id });
								}
							}}
						>
							<span className="popup-option-icon"><Icon size={14}>{item.icon}</Icon></span>
							<span className="popup-option-text">
								<span className="popup-option-label">{item.label}</span>
								<span className="popup-option-hint">{item.hint}</span>
							</span>
							{item.id === approval && <span className="popup-option-check"><Icon size={14}>{icons.check}</Icon></span>}
						</button>
					))}
					{approval === 'custom' && (
						<button type="button" className="popup-footer" onClick={() => { setOpen(false); post({ type: 'editApprovalRules' }); }}>
							<Icon size={14}>{icons.rename}</Icon>
							{strings.editApprovalRules}
						</button>
					)}
				</div>
			)}
		</div>
	);
}

interface AttachPickerProps {
	readonly enabled: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
}

/**
 * Adds context to the prompt: the open file or selection, files and folders, or images.
 */
export function AttachPicker({ enabled, strings, post }: AttachPickerProps) {
	const [open, setOpen] = useState(false);
	const root = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setOpen(false), []);
	useDismiss(root, open, close);
	const options: readonly { readonly icon: ReactNode; readonly label: string; readonly hint: string; readonly message: PanelMessage }[] = [
		{ icon: icons.file, label: strings.attachCurrent, hint: strings.attachCurrentHint, message: { type: 'addEditorContext' } },
		{ icon: icons.files, label: strings.attachFiles, hint: strings.attachFilesHint, message: { type: 'attachFiles', images: false } },
		{ icon: icons.image, label: strings.attachImages, hint: strings.attachImagesHint, message: { type: 'attachFiles', images: true } },
	];
	return (
		<div className="picker" ref={root}>
			<button type="button" className="icon-button" title={strings.attach} aria-label={strings.attach} aria-haspopup="menu" aria-expanded={open} disabled={!enabled} onClick={() => setOpen(!open)}>
				<Icon>{icons.attach}</Icon>
			</button>
			{open && (
				<div className="popup" role="menu" aria-label={strings.attach}>
					<div className="popup-heading">{strings.attach}</div>
					{options.map(option => (
						<button
							key={option.label}
							type="button"
							role="menuitem"
							className="popup-option"
							onClick={() => {
								setOpen(false);
								post(option.message);
							}}
						>
							<span className="popup-option-icon"><Icon size={14}>{option.icon}</Icon></span>
							<span className="popup-option-text">
								<span className="popup-option-label">{option.label}</span>
								<span className="popup-option-hint">{option.hint}</span>
							</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}

interface ModelPickerProps {
	readonly models: readonly ModelOption[];
	readonly selected: ModelRef | undefined;
	readonly enabled: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
	readonly onManage: () => void;
}

/**
 * Picks the model of the open conversation from a searchable list grouped by provider.
 * Changing it mid-conversation switches the model for the following turns.
 */
export function ModelPicker({ models, selected, enabled, strings, post, onManage }: ModelPickerProps) {
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState('');
	const [highlight, setHighlight] = useState(0);
	const root = useRef<HTMLDivElement>(null);
	const search = useRef<HTMLInputElement>(null);
	const list = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setOpen(false), []);
	useDismiss(root, open, close);

	const current = selected ? models.find(model => sameModel(model, selected)) : undefined;
	const label = current?.name ?? (models.length ? (selected?.id ?? strings.selectModel) : strings.modelsLoading);

	const matches = useMemo(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		return models.filter(model => {
			const haystack = `${model.name} ${model.id} ${model.providerName}`.toLowerCase();
			return words.every(word => haystack.includes(word));
		});
	}, [models, query]);

	useEffect(() => {
		if (open) {
			setQuery('');
			const index = current ? models.indexOf(current) : 0;
			setHighlight(Math.max(0, index));
			requestAnimationFrame(() => search.current?.focus());
		}
		// Only when the list opens, not when the models change while it is open.
	}, [open]);

	useEffect(() => {
		list.current?.querySelector('.popup-option.highlighted')?.scrollIntoView({ block: 'nearest' });
	}, [highlight, open]);

	const choose = (model: ModelOption) => {
		setOpen(false);
		if (!selected || !sameModel(model, selected)) {
			post({ type: 'selectModel', model: { providerID: model.providerID, id: model.id } });
		}
	};

	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const step = event.key === 'ArrowDown' ? 1 : -1;
			setHighlight(index => matches.length ? (index + step + matches.length) % matches.length : 0);
		} else if (event.key === 'Enter') {
			event.preventDefault();
			const model = matches[Math.min(highlight, matches.length - 1)];
			if (model) {
				choose(model);
			}
		}
	};

	let lastProvider = '';
	return (
		<div className="picker picker-model" ref={root}>
			<button type="button" className="picker-trigger" aria-haspopup="listbox" aria-expanded={open} title={current ? `${current.providerName} · ${current.name}` : strings.selectModel} disabled={!enabled || !models.length} onClick={() => setOpen(!open)}>
				<Icon size={14}>{icons.cube}</Icon>
				<span className="picker-label">{label}</span>
				<Icon size={12}>{icons.chevronDown}</Icon>
			</button>
			{open && (
				<div className="popup popup-models">
					<div className="popup-search">
						<Icon size={14}>{icons.search}</Icon>
						<input
							ref={search}
							value={query}
							placeholder={strings.searchModels}
							aria-label={strings.searchModels}
							onChange={event => {
								setQuery(event.target.value);
								setHighlight(0);
							}}
							onKeyDown={onKeyDown}
						/>
					</div>
					<div className="popup-list" role="listbox" aria-label={strings.selectModel} ref={list}>
						{!matches.length && <div className="popup-empty">{strings.noModelsFound}</div>}
						{matches.map((model, index) => {
							const heading = model.providerName !== lastProvider ? model.providerName : undefined;
							lastProvider = model.providerName;
							const isSelected = !!selected && sameModel(model, selected);
							return (
								<div key={`${model.providerID}/${model.id}`}>
									{heading && <div className="popup-heading">{heading}</div>}
									<button
										type="button"
										role="option"
										aria-selected={isSelected}
										className={`popup-option${isSelected ? ' selected' : ''}${index === highlight ? ' highlighted' : ''}`}
										onMouseEnter={() => setHighlight(index)}
										onClick={() => choose(model)}
									>
										<span className="popup-option-text">
											<span className="popup-option-label">{model.name}</span>
										</span>
										{model.images && <span className="model-capability" title={strings.supportsImages} aria-label={strings.supportsImages}><Icon size={12}>{icons.image}</Icon></span>}
										{showFreeBadge(model) && <span className="badge">{strings.kindFree}</span>}
										{isSelected && <span className="popup-option-check"><Icon size={14}>{icons.check}</Icon></span>}
									</button>
								</div>
							);
						})}
					</div>
					<button type="button" className="popup-footer" onClick={() => { setOpen(false); onManage(); }}>
						<Icon size={14}>{icons.key}</Icon>
						{strings.manageModels}
					</button>
				</div>
			)}
		</div>
	);
}

/**
 * Marks free models, unless their name already says so.
 */
export function showFreeBadge(model: ModelOption): boolean {
	return model.free && !/\bfree\b/i.test(model.name);
}

export function sameModel(a: ModelRef, b: ModelRef): boolean {
	return a.providerID === b.providerID && a.id === b.id;
}
