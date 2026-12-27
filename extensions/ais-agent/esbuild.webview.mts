/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/
import path from 'path';
import { run } from '../esbuild-webview-common.mts';

const srcDir = path.join(import.meta.dirname, 'webview-src');
const outDir = path.join(import.meta.dirname, 'media');

run({
	entryPoints: {
		'index': path.join(srcDir, 'index.tsx'),
		'styles': path.join(srcDir, 'styles.css'),
	},
	srcDir,
	outdir: outDir,
	additionalOptions: {
		jsx: 'automatic',
		define: {
			'process.env.NODE_ENV': '"production"',
		},
	}
}, process.argv);
