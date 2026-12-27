/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

import { createRoot } from 'react-dom/client';
import { App } from './app';

const vscode = acquireVsCodeApi();
const container = document.getElementById('root');
if (container) {
	createRoot(container).render(<App post={message => vscode.postMessage(message)} />);
}
