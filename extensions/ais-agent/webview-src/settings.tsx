/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { useMemo, useState } from 'react';
import type { CatalogProvider, EngineState, ModelOption, ModelRef, PanelMessage, PanelStrings, ProviderEntry, ProviderKind, ProviderTestState, SettingsTab } from '../src/protocol';
import { ScreenHeader } from './history';
import { sameModel, showFreeBadge } from './pickers';
import { format, Icon, icons } from './ui';

type Post = (message: PanelMessage) => void;

interface SettingsViewProps {
	readonly tab: SettingsTab;
	readonly onTabChange: (tab: SettingsTab) => void;
	readonly models: readonly ModelOption[];
	readonly selectedModel: ModelRef | undefined;
	readonly providers: readonly ProviderEntry[];
	readonly catalog: readonly CatalogProvider[];
	readonly ollamaDetected: boolean;
	readonly freeModels: boolean;
	readonly tests: ReadonlyMap<string, ProviderTestState>;
	readonly engineState: EngineState;
	readonly strings: PanelStrings;
	readonly post: Post;
	readonly onBack: () => void;
}

/**
 * Settings: the available models, the connected providers, and general options.
 */
export function SettingsView(props: SettingsViewProps) {
	const { tab, onTabChange, strings, onBack } = props;
	const tabs: readonly { readonly id: SettingsTab; readonly label: string }[] = [
		{ id: 'models', label: strings.tabModels },
		{ id: 'providers', label: strings.tabProviders },
		{ id: 'general', label: strings.tabGeneral },
	];
	return (
		<section className="screen" aria-label={strings.settingsTitle}>
			<ScreenHeader title={strings.settingsTitle} backLabel={strings.back} onBack={onBack} />
			<div className="tabs" role="tablist">
				{tabs.map(item => (
					<button key={item.id} type="button" role="tab" aria-selected={item.id === tab} className={`tab${item.id === tab ? ' selected' : ''}`} onClick={() => onTabChange(item.id)}>
						{item.label}
					</button>
				))}
			</div>
			<div className="screen-body" role="tabpanel">
				{tab === 'models' && <ModelsTab {...props} />}
				{tab === 'providers' && <ProvidersTab {...props} />}
				{tab === 'general' && <GeneralTab {...props} />}
			</div>
		</section>
	);
}

function ModelsTab({ models, selectedModel, engineState, strings, post }: SettingsViewProps) {
	const [query, setQuery] = useState('');
	const ready = engineState.kind === 'ready';
	const groups = useMemo(() => {
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		const map = new Map<string, ModelOption[]>();
		for (const model of models) {
			const haystack = `${model.name} ${model.id} ${model.providerName}`.toLowerCase();
			if (words.every(word => haystack.includes(word))) {
				map.set(model.providerName, [...(map.get(model.providerName) ?? []), model]);
			}
		}
		return [...map];
	}, [models, query]);

	return (
		<>
			<div className="section-intro">
				<p>{strings.modelsHint}</p>
				<button type="button" disabled={!ready} onClick={() => post({ type: 'addModel' })}>
					<Icon size={14}>{icons.plus}</Icon>{strings.addModel}
				</button>
			</div>
			<div className="search-box">
				<Icon size={14}>{icons.search}</Icon>
				<input value={query} placeholder={strings.searchModels} aria-label={strings.searchModels} onChange={event => setQuery(event.target.value)} />
			</div>
			{!models.length && <p className="screen-empty">{ready ? strings.noModelsFound : strings.modelsLoading}</p>}
			{!!models.length && !groups.length && <p className="screen-empty">{strings.noModelsFound}</p>}
			{groups.map(([providerName, items]) => (
				<details key={providerName} className="model-group" open={groups.length <= 3 || !!query}>
					<summary>
						<Icon size={12}>{icons.chevronDown}</Icon>
						<span className="model-group-name">{providerName}</span>
						<span className="count">{items.length}</span>
					</summary>
					<table className="model-table">
						<thead>
							<tr><th>{strings.columnModel}</th><th className="model-actions-column" aria-label={strings.useModel} /></tr>
						</thead>
						<tbody>
							{items.map(model => {
								const inUse = !!selectedModel && sameModel(model, selectedModel);
								return (
									<tr key={`${model.providerID}/${model.id}`} className={inUse ? 'in-use' : undefined}>
										<td>
											<span className="model-cell">
												<span className="model-name" title={model.id}>{model.name}</span>
												{showFreeBadge(model) && <span className="badge">{strings.kindFree}</span>}
											</span>
										</td>
										<td className="model-actions-column">
											{inUse
												? <span className="in-use-label"><Icon size={12}>{icons.check}</Icon>{strings.inUse}</span>
												: <button type="button" className="secondary small" disabled={!ready} onClick={() => post({ type: 'selectModel', model: { providerID: model.providerID, id: model.id } })}>{strings.useModel}</button>}
										</td>
									</tr>
								);
							})}
						</tbody>
					</table>
				</details>
			))}
		</>
	);
}

function ProvidersTab({ providers, catalog, ollamaDetected, tests, engineState, strings, post }: SettingsViewProps) {
	const ready = engineState.kind === 'ready';
	const keyServices = catalog.filter(item => item.kind === 'key');
	const gateways = catalog.filter(item => item.kind === 'custom');
	return (
		<>
			<div className="section-intro">
				<p>{strings.providersHint}</p>
				<div className="button-row">
					<button type="button" disabled={!ready} onClick={() => post({ type: 'addProvider' })}><Icon size={14}>{icons.key}</Icon>{strings.addProvider}</button>
					<button type="button" className="secondary" onClick={() => post({ type: 'addCustomProvider' })}><Icon size={14}>{icons.server}</Icon>{strings.addCustomProvider}</button>
				</div>
			</div>

			<h3 className="section-label">{strings.connectedProviders}</h3>
			<ul className="provider-list">
				{providers.map(provider => (
					<ProviderRow key={provider.id} provider={provider} test={tests.get(provider.id)} enabled={ready} strings={strings} post={post} />
				))}
			</ul>
			{!ollamaDetected && <p className="note">{strings.ollamaNotFound} <button type="button" className="link-button" disabled={!ready} onClick={() => post({ type: 'refreshProviders' })}>{strings.refreshProviders}</button></p>}

			<h3 className="section-label">{strings.popularProviders}</h3>
			<CatalogGrid items={keyServices} enabled={ready} strings={strings} onConnect={item => post({ type: 'addProvider', id: item.id })} />

			<h3 className="section-label">{strings.gatewaysAndLocal}</h3>
			<CatalogGrid items={gateways} enabled strings={strings} onConnect={item => post({ type: 'addCustomProvider', preset: item.id })} />
		</>
	);
}

interface CatalogGridProps {
	readonly items: readonly CatalogProvider[];
	readonly enabled: boolean;
	readonly strings: PanelStrings;
	readonly onConnect: (item: CatalogProvider) => void;
}

function CatalogGrid({ items, enabled, strings, onConnect }: CatalogGridProps) {
	return (
		<ul className="catalog">
			{items.map(item => (
				<li key={item.id} className="catalog-item">
					<span className="provider-avatar" aria-hidden="true">{item.name.charAt(0)}</span>
					<span className="catalog-text">
						<span className="catalog-name">{item.name}</span>
						<span className="catalog-description">{item.description}</span>
					</span>
					{item.connected
						? <span className="connected-label"><Icon size={12}>{icons.check}</Icon>{strings.connected}</span>
						: <button type="button" className="secondary small" disabled={!enabled} onClick={() => onConnect(item)}>{strings.connect}</button>}
				</li>
			))}
		</ul>
	);
}

interface ProviderRowProps {
	readonly provider: ProviderEntry;
	readonly test: ProviderTestState | undefined;
	readonly enabled: boolean;
	readonly strings: PanelStrings;
	readonly post: Post;
}

function ProviderRow({ provider, test, enabled, strings, post }: ProviderRowProps) {
	const testing = test?.status === 'testing';
	return (
		<li className="provider">
			<div className="provider-main">
				<span className="provider-avatar" aria-hidden="true">{provider.name.charAt(0)}</span>
				<span className="provider-text">
					<span className="provider-name">{provider.name}</span>
					<span className="provider-detail">
						{provider.detail && <span>{provider.detail}</span>}
						<span>{format(strings.modelCount, String(provider.modelCount))}</span>
					</span>
				</span>
				<span className={`badge badge-${provider.kind}`}>{kindLabel(provider.kind, strings)}</span>
			</div>
			{test && <TestResult test={test} strings={strings} />}
			<div className="provider-actions">
				<button type="button" className="secondary small" disabled={!enabled || testing || !provider.modelCount} onClick={() => post({ type: 'testProvider', id: provider.id })}>
					{testing ? strings.testing : strings.testProvider}
				</button>
				{provider.removable && <button type="button" className="secondary small" onClick={() => post({ type: 'removeProvider', id: provider.id })}>{strings.removeProvider}</button>}
			</div>
		</li>
	);
}

function TestResult({ test, strings }: { readonly test: ProviderTestState; readonly strings: PanelStrings }) {
	switch (test.status) {
		case 'testing':
			return null;
		case 'ok':
			return <div className="provider-test provider-test-ok" role="status">{format(strings.testOk, test.model)}</div>;
		case 'failed':
			return <div className="provider-test provider-test-failed" role="status">{format(strings.testFailed, test.message)}</div>;
	}
}

function GeneralTab({ freeModels, engineState, strings, post }: SettingsViewProps) {
	return (
		<ul className="setting-list">
			<li className="setting">
				<label className="setting-text" htmlFor="free-models">
					<span className="setting-name">{strings.freeModelsSetting}</span>
					<span className="setting-hint">{strings.freeModelsSettingHint}</span>
				</label>
				<input id="free-models" type="checkbox" className="toggle" checked={freeModels} onChange={event => post({ type: 'setFreeModels', enabled: event.target.checked })} />
			</li>
			<SettingAction name={strings.editProjectRules} hint={strings.projectRulesHint} action={strings.open} onClick={() => post({ type: 'editProjectRules' })} />
			<SettingAction name={strings.allowedActions} hint={strings.allowedActionsHint} action={strings.manage} onClick={() => post({ type: 'manageAllowedActions' })} />
			<SettingAction name={strings.moreSettings} hint={strings.moreSettingsHint} action={strings.open} onClick={() => post({ type: 'openExtensionSettings' })} />
			<li className="setting">
				<span className="setting-text">
					<span className="setting-name">{strings.engineTitle}</span>
					<span className="setting-hint">{engineLabel(engineState, strings)}</span>
				</span>
				<span className="button-row">
					<button type="button" className="secondary small" onClick={() => post({ type: 'showLog' })}>{strings.showLog}</button>
					<button type="button" className="secondary small" onClick={() => post({ type: 'restartEngine' })}>{strings.restart}</button>
				</span>
			</li>
		</ul>
	);
}

function SettingAction({ name, hint, action, onClick }: { readonly name: string; readonly hint: string; readonly action: string; readonly onClick: () => void }) {
	return (
		<li className="setting">
			<span className="setting-text">
				<span className="setting-name">{name}</span>
				<span className="setting-hint">{hint}</span>
			</span>
			<button type="button" className="secondary small" onClick={onClick}>{action}</button>
		</li>
	);
}

function engineLabel(state: EngineState, strings: PanelStrings): string {
	switch (state.kind) {
		case 'ready': return `${strings.statusReady} · ${format(strings.engineVersion, state.version)}`;
		case 'starting': return strings.statusStarting;
		case 'stopped': return strings.statusStopped;
		case 'missing': return strings.statusMissing;
		case 'error': return `${strings.statusError}: ${state.message}`;
	}
}

function kindLabel(kind: ProviderKind, strings: PanelStrings): string {
	switch (kind) {
		case 'key': return strings.kindKey;
		case 'custom': return strings.kindCustom;
		case 'ollama': return strings.kindOllama;
		case 'free': return strings.kindFree;
	}
}
