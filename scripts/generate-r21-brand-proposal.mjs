import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import sharp from 'sharp';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'docs', 'brand-r21-proposal');
await mkdir(out, { recursive: true });

const colors = {
  navy: '#06162F', ink: '#0C2445', blue: '#087BEB', cyan: '#20D8F8',
  silver: '#B9C9DC', white: '#FFFFFF', mist: '#EAF2FA',
};
const defs = `<defs>
  <linearGradient id="orbit" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${colors.cyan}"/><stop offset=".52" stop-color="${colors.blue}"/><stop offset="1" stop-color="${colors.cyan}"/></linearGradient>
  <linearGradient id="metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#FFFFFF"/><stop offset=".48" stop-color="#E0E9F5"/><stop offset="1" stop-color="${colors.silver}"/></linearGradient>
</defs>`;
const symbol = (variant = 'dark') => {
  const face = variant === 'light' ? colors.ink : 'url(#metal)';
  return `<g fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M151 78C234 40 294 69 301 137C306 180 288 216 263 238" stroke="url(#orbit)" stroke-width="17"/>
    <path d="M108 117C54 151 26 192 45 225C70 268 172 278 242 258C259 253 274 244 287 233" stroke="url(#orbit)" stroke-width="17"/>
    <path d="M73 92H189L177 120H137L103 223L69 212L105 120H61Z" fill="${face}" stroke="${variant === 'light' ? colors.ink : colors.silver}" stroke-width="2"/>
    <path d="M186 92H221C254 92 274 108 267 137C262 157 248 167 226 170L255 220H216L188 170H169L153 220H121L164 92H186ZM190 119L181 145H214C227 145 235 139 237 131C239 123 232 119 219 119Z" fill="${face}" fill-rule="evenodd" stroke="${variant === 'light' ? colors.ink : colors.silver}" stroke-width="2"/>
    <path d="M148 242L155 219M174 245L183 211M201 240L212 204" stroke="${colors.cyan}" stroke-width="7"/>
  </g>`;
};
const svg = (width, height, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">${defs}${body}</svg>`;

const assets = new Map();
for (const variant of ['dark', 'light']) {
  assets.set(`tr-symbol-${variant}.svg`, svg(320, 320, symbol(variant)));
  const word = variant === 'light' ? colors.ink : colors.white;
  const sub = variant === 'light' ? '#365878' : colors.silver;
  const mark = `<g transform="translate(0 -17) scale(.86)">${symbol(variant)}</g>`;
  const control = `${mark}<text x="285" y="136" fill="${word}" font-family="Segoe UI,Arial,sans-serif" font-size="75" font-weight="800" letter-spacing="-3">TR <tspan fill="${colors.cyan}">CONTROL</tspan></text>
    <path d="M286 159H872" stroke="${colors.blue}" stroke-width="3"/>
    <text x="288" y="192" fill="${sub}" font-family="Segoe UI,Arial,sans-serif" font-size="23" font-weight="600" letter-spacing="6">SUPREME PROFESSIONAL EDITION</text>
    <text x="288" y="230" fill="${sub}" font-family="Segoe UI,Arial,sans-serif" font-size="21">Seu comércio não pode parar.</text>`;
  assets.set(`tr-control-${variant}.svg`, svg(1000, 280, control));
  const design = `${mark}<text x="285" y="146" fill="${word}" font-family="Segoe UI,Arial,sans-serif" font-size="90" font-style="italic" font-weight="800" letter-spacing="-4">TR <tspan fill="${colors.cyan}">DESIGN</tspan></text>
    <path d="M287 168H835" stroke="${colors.blue}" stroke-width="3"/>
    <text x="289" y="204" fill="${sub}" font-family="Segoe UI,Arial,sans-serif" font-size="24" font-weight="600" letter-spacing="6">GTR DESIGN SUPREMO</text>`;
  assets.set(`tr-design-${variant}.svg`, svg(1000, 280, design));
}

const appIcon = svg(512, 512, `<rect width="512" height="512" rx="112" fill="${colors.navy}"/>
  <path d="M56 397H456" stroke="${colors.blue}" stroke-width="4" opacity=".45"/>
  <g transform="translate(0 2) scale(1.6)">${symbol('dark')}</g>`);
assets.set('tr-control-app-icon.svg', appIcon);
const designIcon = svg(512, 512, `<rect width="512" height="512" rx="112" fill="${colors.ink}"/>
  <path d="M35 119L312 0H460L35 197Z" fill="${colors.blue}" opacity=".22"/>
  <path d="M48 408H464" stroke="${colors.cyan}" stroke-width="5"/>
  <g transform="translate(0 2) scale(1.6)">${symbol('dark')}</g>`);
assets.set('tr-design-app-icon.svg', designIcon);
const installerHeader = svg(493, 58, `<rect width="493" height="58" fill="${colors.navy}"/>
  <path d="M0 57H493" stroke="${colors.cyan}" stroke-width="2"/>
  <g transform="translate(4 -3) scale(.18)">${symbol('dark')}</g>
  <text x="68" y="31" fill="white" font-family="Segoe UI,Arial,sans-serif" font-size="23" font-weight="800">TR <tspan fill="${colors.cyan}">CONTROL</tspan></text>
  <text x="69" y="47" fill="${colors.silver}" font-family="Segoe UI,Arial,sans-serif" font-size="9" letter-spacing="2">SUPREME PROFESSIONAL EDITION</text>`);
assets.set('installer-header.svg', installerHeader);
const installerSide = svg(164, 314, `<rect width="164" height="314" fill="${colors.navy}"/>
  <path d="M-10 92L172 0M-18 282L180 156" stroke="${colors.blue}" stroke-width="34" opacity=".2"/>
  <path d="M-8 126L172 32" stroke="${colors.cyan}" stroke-width="3" opacity=".8"/>
  <g transform="translate(0 35) scale(.51)">${symbol('dark')}</g>
  <text x="16" y="225" fill="white" font-family="Segoe UI,Arial,sans-serif" font-size="22" font-weight="800">TR CONTROL</text>
  <text x="17" y="246" fill="${colors.cyan}" font-family="Segoe UI,Arial,sans-serif" font-size="9" letter-spacing="1.3">GTR DESIGN SUPREMO</text>
  <path d="M16 265H148" stroke="${colors.blue}"/>
  <text x="17" y="284" fill="${colors.silver}" font-family="Segoe UI,Arial,sans-serif" font-size="11">Seu comércio</text>
  <text x="17" y="299" fill="${colors.silver}" font-family="Segoe UI,Arial,sans-serif" font-size="11">não pode parar.</text>`);
assets.set('installer-sidebar.svg', installerSide);

for (const [name, content] of assets) await writeFile(path.join(out, name), content, 'utf8');
for (const [name, content] of assets) {
  if (name.endsWith('-app-icon.svg')) continue;
  await sharp(Buffer.from(content)).png().toFile(path.join(out, name.replace('.svg', '.png')));
}
await sharp(Buffer.from(appIcon)).png().toFile(path.join(out, 'tr-control-app-icon.png'));
await sharp(Buffer.from(designIcon)).png().toFile(path.join(out, 'tr-design-app-icon.png'));
async function writeIco(name, source) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const images = await Promise.all(sizes.map(size => sharp(Buffer.from(source)).resize(size, size).png().toBuffer()));
  let offset = 6 + sizes.length * 16;
  const ico = Buffer.alloc(offset + images.reduce((sum, bytes) => sum + bytes.length, 0));
  ico.writeUInt16LE(1, 2); ico.writeUInt16LE(sizes.length, 4);
  images.forEach((bytes, index) => {
    const at = 6 + index * 16;
    ico[at] = sizes[index] === 256 ? 0 : sizes[index];
    ico[at + 1] = ico[at];
    ico.writeUInt16LE(1, at + 4);
    ico.writeUInt16LE(32, at + 6);
    ico.writeUInt32LE(bytes.length, at + 8);
    ico.writeUInt32LE(offset, at + 12);
    bytes.copy(ico, offset);
    offset += bytes.length;
  });
  await writeFile(path.join(out, name), ico);
}
await writeIco('tr-control-proposal.ico', appIcon);
await writeIco('tr-design-proposal.ico', designIcon);

async function writeBmp(name, source) {
  const { data, info } = await sharp(Buffer.from(source)).flatten({ background: colors.navy })
    .removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const stride = (info.width * 3 + 3) & ~3;
  const pixels = Buffer.alloc(stride * info.height);
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const from = (y * info.width + x) * 3;
    const to = ((info.height - 1 - y) * stride) + x * 3;
    pixels[to] = data[from + 2]; pixels[to + 1] = data[from + 1]; pixels[to + 2] = data[from];
  }
  const header = Buffer.alloc(54);
  header.write('BM'); header.writeUInt32LE(header.length + pixels.length, 2);
  header.writeUInt32LE(54, 10); header.writeUInt32LE(40, 14);
  header.writeInt32LE(info.width, 18); header.writeInt32LE(info.height, 22);
  header.writeUInt16LE(1, 26); header.writeUInt16LE(24, 28);
  header.writeUInt32LE(pixels.length, 34);
  await writeFile(path.join(out, name), Buffer.concat([header, pixels]));
}
await writeBmp('installer-header.bmp', installerHeader);
await writeBmp('installer-sidebar.bmp', installerSide);

const board = svg(1600, 1000, `<rect width="1600" height="1000" fill="${colors.mist}"/>
  <rect x="24" y="24" width="1552" height="452" rx="30" fill="${colors.navy}"/>
  <rect x="24" y="500" width="1552" height="476" rx="30" fill="white"/>
  <text x="65" y="72" fill="${colors.cyan}" font-family="Segoe UI,Arial,sans-serif" font-size="23" font-weight="700" letter-spacing="4">MARCA R21 APROVADA · FUNDO ESCURO</text>
  <g transform="translate(62 100) scale(1.12)">${symbol('dark')}</g>
  <text x="455" y="228" fill="white" font-family="Segoe UI,Arial,sans-serif" font-size="83" font-weight="800">TR <tspan fill="${colors.cyan}">CONTROL</tspan></text>
  <text x="456" y="274" fill="${colors.silver}" font-family="Segoe UI,Arial,sans-serif" font-size="25" letter-spacing="4">SUPREME PROFESSIONAL EDITION</text>
  <text x="456" y="331" fill="white" font-family="Segoe UI,Arial,sans-serif" font-size="33" font-style="italic" font-weight="700">TR <tspan fill="${colors.cyan}">DESIGN</tspan></text>
  <text x="456" y="372" fill="${colors.silver}" font-family="Segoe UI,Arial,sans-serif" font-size="23">Seu comércio não pode parar.</text>
  <text x="65" y="550" fill="${colors.blue}" font-family="Segoe UI,Arial,sans-serif" font-size="23" font-weight="700" letter-spacing="4">MARCA R21 APROVADA · FUNDO CLARO</text>
  <g transform="translate(62 570) scale(1.12)">${symbol('light')}</g>
  <text x="455" y="703" fill="${colors.ink}" font-family="Segoe UI,Arial,sans-serif" font-size="83" font-weight="800">TR <tspan fill="${colors.blue}">CONTROL</tspan></text>
  <text x="456" y="749" fill="#3C5E7E" font-family="Segoe UI,Arial,sans-serif" font-size="25" letter-spacing="4">SUPREME PROFESSIONAL EDITION</text>
  <text x="456" y="808" fill="${colors.ink}" font-family="Segoe UI,Arial,sans-serif" font-size="34" font-style="italic" font-weight="700">TR <tspan fill="${colors.blue}">DESIGN</tspan></text>
  <text x="456" y="853" fill="#3C5E7E" font-family="Segoe UI,Arial,sans-serif" font-size="23">Seu comércio não pode parar.</text>
  <text x="65" y="937" fill="#5F7894" font-family="Segoe UI,Arial,sans-serif" font-size="18">Símbolo TR revisado e aprovado por Tiago Reis · vetor editável · ativos para aplicação e instalador</text>`);
await writeFile(path.join(out, 'preview.svg'), board, 'utf8');
await sharp(Buffer.from(board)).png().toFile(path.join(out, 'preview.png'));
console.log(`Identidade vetorial R21 gerada em ${out}`);
