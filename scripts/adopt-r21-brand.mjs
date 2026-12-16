import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'docs', 'brand-r21-proposal');
const web = path.join(root, 'public', 'brand');
const terminal = path.join(root, 'terminal', 'assets');
await mkdir(web, { recursive: true });
await mkdir(terminal, { recursive: true });

for (const name of [
  'tr-control-dark.svg', 'tr-control-light.svg', 'tr-design-dark.svg', 'tr-design-light.svg',
  'tr-symbol-dark.svg', 'tr-symbol-light.svg',
  'tr-control-dark.png', 'tr-control-light.png', 'tr-design-dark.png', 'tr-design-light.png',
  'tr-symbol-dark.png', 'tr-symbol-light.png',
  'tr-control-app-icon.svg', 'tr-control-app-icon.png',
  'tr-design-app-icon.svg', 'tr-design-app-icon.png',
]) await copyFile(path.join(source, name), path.join(web, name));
await copyFile(path.join(source, 'tr-control-app-icon.png'), path.join(web, 'mark.png'));
await copyFile(path.join(source, 'tr-control-app-icon.svg'), path.join(web, 'mark.svg'));
await copyFile(path.join(source, 'tr-control-proposal.ico'), path.join(web, 'tr-control.ico'));
await copyFile(path.join(source, 'tr-design-proposal.ico'), path.join(web, 'tr-design.ico'));
await copyFile(path.join(source, 'installer-header.bmp'), path.join(terminal, 'installer-header.bmp'));
await copyFile(path.join(source, 'installer-sidebar.bmp'), path.join(terminal, 'installer-sidebar.bmp'));
console.log('Marca R21 aprovada copiada para public/brand e terminal/assets.');
