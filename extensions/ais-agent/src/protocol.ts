/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

/**
 * Messages and state shared between the AIS Agent extension and its React panel.
 * This file is compiled into both, so it must not import Node or VS Code modules.
 */

/**
 * State of the bundled agent engine.
 */
export type EngineState =
	| { readonly kind: 'stopped' }
	| { readonly kind: 'starting' }
	| { readonly kind: 'ready'; readonly version: string }
	| { readonly kind: 'missing'; readonly platform: string }
	| { readonly kind: 'error'; readonly message: string };

/**
 * A conversation in the session list.
 */
export interface SessionSummary {
	readonly id: string;
	readonly title: string;
	readonly updated: number;
}

/**
 * Identifies a model: the provider that serves it and the model's ID at that provider.
 */
export interface ModelRef {
	readonly providerID: string;
	readonly id: string;
}

/**
 * A model the user can pick.
 */
export interface ModelOption extends ModelRef {
	readonly name: string;
	readonly providerName: string;
	readonly free: boolean;
	/** The model accepts images in prompts. */
	readonly images: boolean;
}

export type ProviderKind = 'key' | 'custom' | 'ollama' | 'free';

/**
 * How the agent works in a conversation: `chat` only reads and answers, `agent` may also edit
 * files and run commands (after asking).
 */
export type AgentMode = 'chat' | 'agent';

/**
 * Who decides when the agent wants to edit a file or run a command:
 * - `manual`: the user, every time.
 * - `auto`: edits inside the project and commands that only read go ahead; the user decides the rest.
 * - `full`: everything goes ahead.
 * - `custom`: the user's rules file.
 */
export type ApprovalMode = 'manual' | 'auto' | 'full' | 'custom';

/**
 * The panel's screens.
 */
export type PanelView = 'chat' | 'history' | 'settings';

export type SettingsTab = 'models' | 'providers' | 'general';

/**
 * A provider that can be connected in one click from the Providers tab.
 */
export interface CatalogProvider {
	/** The engine's provider ID for an API-key service, or the preset name of a gateway or local server. */
	readonly id: string;
	readonly name: string;
	readonly kind: 'key' | 'custom';
	readonly description: string;
	readonly connected: boolean;
}

/**
 * A model provider shown on the Providers screen.
 */
export interface ProviderEntry {
	readonly id: string;
	readonly name: string;
	readonly kind: ProviderKind;
	/** For example the last characters of the key, or the server address. */
	readonly detail: string;
	readonly modelCount: number;
	readonly removable: boolean;
}

export type ProviderTestState =
	| { readonly status: 'testing' }
	| { readonly status: 'ok'; readonly model: string }
	| { readonly status: 'failed'; readonly message: string };

export type ToolStatus = 'running' | 'completed' | 'error';

/**
 * One step the agent took, such as reading a file or running a command.
 */
export interface ToolStep {
	readonly kind: 'tool';
	readonly id: string;
	readonly name: string;
	/** Short description: the file path, the command, or the search pattern. */
	readonly title: string;
	readonly status: ToolStatus;
	/** The tool's input, for display. */
	readonly input?: string;
	/** The tool's output, a patch for edits, or the error message. */
	readonly output?: string;
	/** The step changed files, so its diff can be opened. */
	readonly hasDiff?: boolean;
	/** A command that is still running and can be stopped. */
	readonly stoppable?: boolean;
	/** For commands: the exit code, when it is not 0. */
	readonly exitCode?: number;
}

export interface TextPart {
	readonly kind: 'text' | 'reasoning';
	readonly id: string;
	readonly text: string;
}

export type AssistantPart = TextPart | ToolStep;

/**
 * A file, a range of lines in a file, or a folder, sent to the agent with a prompt.
 */
export interface ContextItem {
	/** A `file:` URL, with `?start=N&end=M` for a range of lines, or a `data:` URL for unsaved text. */
	readonly uri: string;
	/** For example `shop/cart.py` or `shop/cart.py:4-6`. */
	readonly label: string;
	/** Added with an `@` mention: sent only while the prompt still contains `@label`. */
	readonly mentioned?: boolean;
	/** An image, which only some models can see. */
	readonly image?: boolean;
	/** A small `data:` URL of an image, for its thumbnail in the panel. */
	readonly preview?: string;
}

/**
 * One entry in a conversation.
 */
export type ChatTurn =
	| { readonly kind: 'user'; readonly id: string; readonly text: string; readonly context?: readonly ContextItem[] }
	| { readonly kind: 'assistant'; readonly id: string; readonly parts: readonly AssistantPart[] }
	| { readonly kind: 'notice'; readonly id: string; readonly text: string; readonly severity: 'info' | 'error' };

/**
 * The agent asks before it edits a file or runs a command, unless the approval mode decides.
 */
export interface PermissionRequest {
	readonly id: string;
	readonly action: string;
	readonly resources: readonly string[];
	/** What "always allow" saves for the project, for example `python -c *`. */
	readonly save: readonly string[];
	/** For edits: the files the agent wants to change. */
	readonly files: readonly ChangedFile[];
}

export interface ChangedFile {
	readonly path: string;
	readonly additions: number;
	readonly deletions: number;
}

/**
 * `session` allows matching requests for the rest of the conversation; `always` for the project.
 */
export type PermissionDecision = 'once' | 'session' | 'always' | 'reject';

/**
 * The conversation from `messageId` on has been undone, but can still be restored.
 */
export interface RevertState {
	readonly messageId: string;
	readonly files: readonly string[];
}

/**
 * A live change to the open conversation, applied by the panel as it arrives.
 */
export type ChatEvent =
	| { readonly type: 'userMessage'; readonly id: string; readonly text: string; readonly context?: readonly ContextItem[] }
	| { readonly type: 'textDelta'; readonly messageId: string; readonly partId: string; readonly kind: 'text' | 'reasoning'; readonly delta: string }
	| { readonly type: 'toolUpdate'; readonly messageId: string; readonly step: ToolStep }
	| { readonly type: 'notice'; readonly id: string; readonly text: string; readonly severity: 'info' | 'error' }
	| { readonly type: 'busy'; readonly busy: boolean }
	| { readonly type: 'permissionAsked'; readonly request: PermissionRequest }
	| { readonly type: 'permissionResolved'; readonly id: string }
	| { readonly type: 'revert'; readonly revert: RevertState | undefined };

/**
 * Localized strings for the panel. The extension localizes them and sends them to the panel,
 * because the panel cannot load VS Code's localization bundles itself.
 */
export interface PanelStrings {
	readonly title: string;
	readonly statusStarting: string;
	readonly statusReady: string;
	readonly statusStopped: string;
	readonly statusMissing: string;
	readonly statusError: string;
	readonly restart: string;
	readonly showLog: string;
	readonly newSession: string;
	readonly home: string;
	readonly renameSession: string;
	readonly deleteSession: string;
	readonly sessionList: string;
	readonly untitledSession: string;
	readonly emptyTitle: string;
	readonly emptyHint: string;
	readonly promptPlaceholder: string;
	readonly send: string;
	readonly stop: string;
	readonly working: string;
	readonly thinking: string;
	readonly permissionEdit: string;
	readonly permissionShell: string;
	readonly permissionOther: string;
	readonly allowOnce: string;
	readonly allowAlways: string;
	readonly deny: string;
	readonly toolInput: string;
	readonly toolOutput: string;
	readonly copy: string;
	readonly model: string;
	readonly modelsLoading: string;
	readonly freeSuffix: string;
	readonly providers: string;
	readonly providersTitle: string;
	readonly providersHint: string;
	readonly back: string;
	readonly addProvider: string;
	readonly addCustomProvider: string;
	readonly removeProvider: string;
	readonly testProvider: string;
	readonly testing: string;
	readonly testOk: string;
	readonly testFailed: string;
	readonly modelCount: string;
	readonly kindKey: string;
	readonly kindCustom: string;
	readonly kindOllama: string;
	readonly kindFree: string;
	readonly ollamaNotFound: string;
	readonly refreshProviders: string;
	readonly allowSession: string;
	readonly allowSessionHint: string;
	readonly allowAlwaysHint: string;
	readonly review: string;
	readonly openDiff: string;
	readonly stopCommand: string;
	readonly exitCode: string;
	readonly undoFromHere: string;
	readonly undoLast: string;
	readonly redo: string;
	readonly revertBanner: string;
	readonly revertHint: string;
	readonly addContext: string;
	readonly removeContext: string;
	readonly openContext: string;
	readonly noFilesFound: string;
	readonly engineVersion: string;
	readonly starterExplain: string;
	readonly starterFixTests: string;
	readonly starterReview: string;
	readonly startersLabel: string;
	readonly tipsTitle: string;
	readonly tipMention: string;
	readonly tipAsk: string;
	readonly tipSafety: string;
	readonly tipRules: string;
	readonly editProjectRules: string;
	readonly tipProviders: string;
	readonly modeChat: string;
	readonly modeChatHint: string;
	readonly modeAgent: string;
	readonly modeAgentHint: string;
	readonly modeLabel: string;
	readonly approvalLabel: string;
	readonly approvalManual: string;
	readonly approvalManualHint: string;
	readonly approvalAuto: string;
	readonly approvalAutoHint: string;
	readonly approvalFull: string;
	readonly approvalFullHint: string;
	readonly approvalCustom: string;
	readonly approvalCustomHint: string;
	readonly editApprovalRules: string;
	readonly selectModel: string;
	readonly searchModels: string;
	readonly noModelsFound: string;
	readonly manageModels: string;
	readonly recentTitle: string;
	readonly viewAllHistory: string;
	readonly historyTitle: string;
	readonly searchHistory: string;
	readonly noHistory: string;
	readonly noHistoryMatches: string;
	readonly today: string;
	readonly yesterday: string;
	readonly last7Days: string;
	readonly older: string;
	readonly justNow: string;
	readonly minutesAgo: string;
	readonly hoursAgo: string;
	readonly daysAgo: string;
	readonly settingsTitle: string;
	readonly tabModels: string;
	readonly tabProviders: string;
	readonly tabGeneral: string;
	readonly modelsHint: string;
	readonly addModel: string;
	readonly columnModel: string;
	readonly columnProvider: string;
	readonly useModel: string;
	readonly inUse: string;
	readonly connectedProviders: string;
	readonly popularProviders: string;
	readonly gatewaysAndLocal: string;
	readonly connect: string;
	readonly connected: string;
	readonly freeModelsSetting: string;
	readonly freeModelsSettingHint: string;
	readonly allowedActions: string;
	readonly allowedActionsHint: string;
	readonly manage: string;
	readonly moreSettings: string;
	readonly moreSettingsHint: string;
	readonly open: string;
	readonly engineTitle: string;
	readonly projectRulesHint: string;
	readonly attach: string;
	readonly attachCurrent: string;
	readonly attachCurrentHint: string;
	readonly attachFiles: string;
	readonly attachFilesHint: string;
	readonly attachImages: string;
	readonly attachImagesHint: string;
	readonly pastedImage: string;
	readonly imagesNotSupported: string;
	readonly fileTooLarge: string;
	readonly supportsImages: string;
}

/**
 * Messages sent from the extension to the panel.
 */
export type ExtensionMessage =
	| { readonly type: 'init'; readonly strings: PanelStrings; readonly state: EngineState }
	| { readonly type: 'engineState'; readonly state: EngineState }
	| { readonly type: 'sessions'; readonly sessions: readonly SessionSummary[]; readonly activeId: string | undefined }
	| { readonly type: 'transcript'; readonly sessionId: string | undefined; readonly turns: readonly ChatTurn[]; readonly busy: boolean; readonly permissions: readonly PermissionRequest[]; readonly revert: RevertState | undefined }
	| { readonly type: 'chatEvent'; readonly sessionId: string; readonly event: ChatEvent }
	| { readonly type: 'models'; readonly models: readonly ModelOption[]; readonly selected: ModelRef | undefined }
	| { readonly type: 'providers'; readonly providers: readonly ProviderEntry[]; readonly catalog: readonly CatalogProvider[]; readonly ollamaDetected: boolean; readonly freeModels: boolean }
	| { readonly type: 'mode'; readonly mode: AgentMode; readonly approval: ApprovalMode }
	| { readonly type: 'providerTest'; readonly id: string; readonly state: ProviderTestState }
	| { readonly type: 'showView'; readonly view: PanelView; readonly tab?: SettingsTab }
	| { readonly type: 'addContext'; readonly items: readonly ContextItem[]; readonly prefill?: string }
	| { readonly type: 'fileMatches'; readonly query: string; readonly items: readonly ContextItem[] };

/**
 * Messages sent from the panel to the extension.
 */
export type PanelMessage =
	| { readonly type: 'ready' }
	| { readonly type: 'restartEngine' }
	| { readonly type: 'showLog' }
	| { readonly type: 'newSession' }
	| { readonly type: 'selectSession'; readonly id: string }
	| { readonly type: 'renameSession'; readonly id?: string }
	| { readonly type: 'deleteSession'; readonly id?: string }
	| { readonly type: 'selectMode'; readonly mode: AgentMode }
	| { readonly type: 'selectApproval'; readonly approval: ApprovalMode }
	| { readonly type: 'editApprovalRules' }
	| { readonly type: 'sendPrompt'; readonly text: string; readonly context: readonly ContextItem[] }
	| { readonly type: 'stop' }
	| { readonly type: 'replyPermission'; readonly id: string; readonly decision: PermissionDecision }
	| { readonly type: 'selectModel'; readonly model: ModelRef }
	| { readonly type: 'addProvider'; readonly id?: string }
	| { readonly type: 'addCustomProvider'; readonly preset?: string }
	| { readonly type: 'addModel' }
	| { readonly type: 'setFreeModels'; readonly enabled: boolean }
	| { readonly type: 'manageAllowedActions' }
	| { readonly type: 'openExtensionSettings' }
	| { readonly type: 'removeProvider'; readonly id: string }
	| { readonly type: 'testProvider'; readonly id: string }
	| { readonly type: 'refreshProviders' }
	| { readonly type: 'openDiff'; readonly toolId: string }
	| { readonly type: 'reviewPermission'; readonly id: string; readonly path: string }
	| { readonly type: 'stopCommand'; readonly toolId: string }
	| { readonly type: 'undoFrom'; readonly messageId: string }
	| { readonly type: 'undoLast' }
	| { readonly type: 'redo' }
	| { readonly type: 'addEditorContext' }
	| { readonly type: 'attachFiles'; readonly images: boolean }
	| { readonly type: 'attachUris'; readonly uris: readonly string[] }
	| { readonly type: 'findFiles'; readonly query: string }
	| { readonly type: 'openContext'; readonly uri: string }
	| { readonly type: 'editProjectRules' };
