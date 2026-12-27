/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { localize, localize2 } from '../../../nls.js';
import { FileAccess } from '../../../base/common/network.js';
import { Action2, MenuId, registerAction2 } from '../../../platform/actions/common/actions.js';
import { Categories } from '../../../platform/action/common/actionCommonCategories.js';
import { ICommandService } from '../../../platform/commands/common/commands.js';
import { ServicesAccessor } from '../../../platform/instantiation/common/instantiation.js';
import { ILogService } from '../../../platform/log/common/log.js';
import { IEditorService } from '../../services/editor/common/editorService.js';

/**
 * Opens the AIS IDE user manual that ships with the app, so help works offline and never
 * depends on a website.
 */
class OpenUserManualAction extends Action2 {

	static readonly ID = 'workbench.action.openUserManual';

	constructor() {
		super({
			id: OpenUserManualAction.ID,
			title: {
				...localize2('openUserManual', "User Manual"),
				mnemonicTitle: localize({ key: 'miUserManual', comment: ['&& denotes a mnemonic'] }, "&&User Manual"),
			},
			category: Categories.Help,
			f1: true,
			menu: {
				id: MenuId.MenubarHelpMenu,
				group: '1_welcome',
				order: 3
			}
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const commandService = accessor.get(ICommandService);
		const editorService = accessor.get(IEditorService);
		const logService = accessor.get(ILogService);
		const manual = FileAccess.asFileUri('vs/workbench/browser/actions/media/AIS-IDE-User-Manual.md');

		try {
			// Shown formatted by the built-in Markdown extension.
			await commandService.executeCommand('markdown.showPreview', manual);
		} catch (error) {
			// Without the Markdown extension, show the text itself.
			logService.warn(`Could not show the user manual as a preview: ${error}`);
			await editorService.openEditor({ resource: manual, options: { pinned: true } });
		}
	}
}

registerAction2(OpenUserManualAction);
