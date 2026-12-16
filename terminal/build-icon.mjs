import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const source = path.resolve('public/icon-512.png');
const destination = path.resolve('terminal/assets');
await mkdir(destination, { recursive: true });
const png = await sharp(await readFile(source)).resize(256, 256).png().toBuffer();
await copyFile(path.resolve('public/brand/tr-control.ico'), path.join(destination, 'tr-control.ico'));
await writeFile(path.join(destination, 'icon.png'), png);
