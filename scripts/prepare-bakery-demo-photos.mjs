import sharp from 'sharp';
import path from 'node:path';

const root = path.resolve('public/demo-products');
const sheet = path.join(root, 'bakery-contact-sheet.png');
const names = ['pao-frances', 'pao-doce', 'bolo-de-milho', 'cafe', 'leite-integral', 'refrigerante'];
const { width, height } = await sharp(sheet).metadata();
if (width !== 1536 || height !== 1024) throw new Error('A prancha da padaria deve ter 1536 × 1024 px.');

for (let index = 0; index < names.length; index++) {
  await sharp(sheet)
    .extract({ left: (index % 3) * 512, top: Math.floor(index / 3) * 512, width: 512, height: 512 })
    .resize(448, 448)
    .webp({ quality: 84, effort: 5 })
    .toFile(path.join(root, `${names[index]}.webp`));
}
console.log('Seis fotografias locais da padaria preparadas.');
