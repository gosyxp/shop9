import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = new URL('../public/brand/mark.png', import.meta.url);
for (const size of [192, 512]) {
  await sharp(fileURLToPath(source)).resize(size, size).png().toFile(fileURLToPath(new URL(`../public/icon-${size}.png`, import.meta.url)));
}
console.log('Ícones do favicon e da PWA atualizados a partir de public/brand/mark.png.');
