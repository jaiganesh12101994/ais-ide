/*---------------------------------------------------------------------------------------------
 *  Copyright (c) AIS IDE. All rights reserved.
 *  Licensed under the MIT License.
 *--------------------------------------------------------------------------------------------*/

/**
 * Makes the AIS IDE app icons from the SVGs in this folder: the Windows .ico, tiles and setup
 * wizard images, the macOS .icns, the Linux icon and the web server icons.
 *
 * Usage, from the repository root: node resources/branding/generateIcons.mts
 * It draws the SVGs with the Chromium that Playwright installs (`npx playwright install chromium`).
 */

import fs from 'fs';
import path from 'path';
import { chromium, type Page } from 'playwright';

const brandingDir = import.meta.dirname;
const resourcesDir = path.dirname(brandingDir);
const logo = fs.readFileSync(path.join(brandingDir, 'ais-ide-logo.svg'), 'utf8');
/** The letter A and its star, used up to this many pixels because the full logo is too fine to read. */
const smallLogo = fs.readFileSync(path.join(brandingDir, 'ais-ide-logo-small.svg'), 'utf8');
const smallLogoMaxSize = 48;

interface Placement {
	readonly width: number;
	readonly height: number;
	readonly x: number;
	readonly y: number;
	readonly size: number;
	readonly background?: string;
}

/**
 * Draws the logo into a canvas. Returns the PNG, and the raw RGBA pixels when asked.
 */
async function draw(page: Page, placement: Placement, withPixels = false): Promise<{ png: Buffer; rgba?: Buffer }> {
	const svg = (placement.size <= smallLogoMaxSize ? smallLogo : logo)
		.replace('<svg ', `<svg width="${placement.size}" height="${placement.size}" `);
	const result = await page.evaluate(async ({ svg, placement, withPixels }) => {
		const image = new Image();
		image.src = 'data:image/svg+xml;base64,' + btoa(svg);
		await image.decode();
		const canvas = document.createElement('canvas');
		canvas.width = placement.width;
		canvas.height = placement.height;
		const context = canvas.getContext('2d')!;
		if (placement.background) {
			context.fillStyle = placement.background;
			context.fillRect(0, 0, placement.width, placement.height);
		}
		context.drawImage(image, placement.x, placement.y, placement.size, placement.size);
		let rgba: string | undefined;
		if (withPixels) {
			const data = context.getImageData(0, 0, placement.width, placement.height).data;
			let binary = '';
			for (let i = 0; i < data.length; i += 0x8000) {
				binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
			}
			rgba = btoa(binary);
		}
		return { png: canvas.toDataURL('image/png').split(',')[1], rgba };
	}, { svg, placement, withPixels });
	return { png: Buffer.from(result.png, 'base64'), rgba: result.rgba ? Buffer.from(result.rgba, 'base64') : undefined };
}

/** A square icon, with the logo filling all but the given share of each side. */
async function icon(page: Page, size: number, padding = 0): Promise<Buffer> {
	const inset = Math.round(size * padding);
	return (await draw(page, { width: size, height: size, x: inset, y: inset, size: size - 2 * inset })).png;
}

/** An .ico file holding PNG images. */
function ico(images: readonly { size: number; png: Buffer }[]): Buffer {
	const header = Buffer.alloc(6 + 16 * images.length);
	header.writeUInt16LE(0, 0);
	header.writeUInt16LE(1, 2);
	header.writeUInt16LE(images.length, 4);
	let offset = header.length;
	images.forEach((image, index) => {
		const entry = 6 + 16 * index;
		header.writeUInt8(image.size >= 256 ? 0 : image.size, entry);
		header.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1);
		header.writeUInt16LE(1, entry + 4);
		header.writeUInt16LE(32, entry + 6);
		header.writeUInt32LE(image.png.length, entry + 8);
		header.writeUInt32LE(offset, entry + 12);
		offset += image.png.length;
	});
	return Buffer.concat([header, ...images.map(image => image.png)]);
}

/** An .icns file holding PNG images, keyed by their icon type. */
function icns(images: readonly { type: string; png: Buffer }[]): Buffer {
	const chunks = images.map(image => {
		const head = Buffer.alloc(8);
		head.write(image.type, 0, 'ascii');
		head.writeUInt32BE(image.png.length + 8, 4);
		return Buffer.concat([head, image.png]);
	});
	const head = Buffer.alloc(8);
	head.write('icns', 0, 'ascii');
	head.writeUInt32BE(8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0), 4);
	return Buffer.concat([head, ...chunks]);
}

/** A 24-bit .bmp file, as the Windows setup wizard expects. */
function bmp(width: number, height: number, rgba: Buffer): Buffer {
	const rowSize = Math.ceil(width * 3 / 4) * 4;
	const header = Buffer.alloc(54);
	header.write('BM', 0, 'ascii');
	header.writeUInt32LE(54 + rowSize * height, 2);
	header.writeUInt32LE(54, 10);
	header.writeUInt32LE(40, 14);
	header.writeInt32LE(width, 18);
	header.writeInt32LE(height, 22);
	header.writeUInt16LE(1, 26);
	header.writeUInt16LE(24, 28);
	header.writeUInt32LE(rowSize * height, 34);
	header.writeInt32LE(2835, 38);
	header.writeInt32LE(2835, 42);
	const pixels = Buffer.alloc(rowSize * height);
	for (let y = 0; y < height; y++) {
		const row = (height - 1 - y) * rowSize;
		for (let x = 0; x < width; x++) {
			const source = (y * width + x) * 4;
			pixels[row + x * 3] = rgba[source + 2];
			pixels[row + x * 3 + 1] = rgba[source + 1];
			pixels[row + x * 3 + 2] = rgba[source];
		}
	}
	return Buffer.concat([header, pixels]);
}

function write(relativePath: string, contents: Buffer): void {
	fs.writeFileSync(path.join(resourcesDir, relativePath), contents);
	console.log(`Wrote resources/${relativePath.replace(/\\/g, '/')} (${contents.length} bytes)`);
}

async function main(): Promise<void> {
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();

		const windowsSizes = [16, 24, 32, 48, 64, 128, 256];
		write('win32/code.ico', ico(await Promise.all(windowsSizes.map(async size => ({ size, png: await icon(page, size) })))));
		const faviconSizes = [16, 24, 32, 48, 64];
		write('server/favicon.ico', ico(await Promise.all(faviconSizes.map(async size => ({ size, png: await icon(page, size) })))));

		// Start menu tiles sit on the manifest's background colour, with the name below.
		write('win32/code_70x70.png', await icon(page, 70, 0.15));
		write('win32/code_150x150.png', await icon(page, 150, 0.2));

		write('linux/code.png', await icon(page, 1024));
		write('server/code-192.png', await icon(page, 192));
		write('server/code-512.png', await icon(page, 512));

		// macOS icons leave a margin around the artwork: 824 of 1024 pixels.
		const macPadding = 100 / 1024;
		const macTypes: [string, number][] = [
			['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic10', 1024],
			['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512],
		];
		write('darwin/code.icns', icns(await Promise.all(macTypes.map(async ([type, size]) => ({ type, png: await icon(page, size, macPadding) })))));

		// Setup wizard images, one per display scale, on a white background.
		const bigSizes: [number, number, number][] = [[100, 164, 314], [125, 192, 386], [150, 246, 459], [175, 273, 556], [200, 328, 604], [225, 355, 700], [250, 410, 797]];
		for (const [scale, width, height] of bigSizes) {
			const size = Math.round(width * 0.55);
			const { rgba } = await draw(page, { width, height, size, x: Math.round((width - size) / 2), y: Math.round(height * 0.48 - size / 2), background: '#FFFFFF' }, true);
			write(`win32/inno-big-${scale}.bmp`, bmp(width, height, rgba!));
		}
		const smallSizes: [number, number, number][] = [[100, 55, 55], [125, 64, 68], [150, 83, 80], [175, 92, 97], [200, 110, 106], [225, 119, 123], [250, 138, 140]];
		for (const [scale, width, height] of smallSizes) {
			const size = Math.round(Math.min(width, height) * 0.82);
			const { rgba } = await draw(page, { width, height, size, x: Math.round((width - size) / 2), y: Math.round((height - size) / 2), background: '#FFFFFF' }, true);
			write(`win32/inno-small-${scale}.bmp`, bmp(width, height, rgba!));
		}
	} finally {
		await browser.close();
	}
}

main().catch(error => {
	console.error(error);
	process.exit(1);
});
