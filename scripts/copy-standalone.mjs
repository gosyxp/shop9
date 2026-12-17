import { cp, lstat, mkdir, realpath } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';

// Next creates versioned junctions to its own traced dependencies on Windows.
// Materialize those aliases only. Absolute junctions would break after relocation.
export async function copyTree(source, target, standalone, distDir) {
  await cp(source, target, { recursive: true, dereference: true, filter: async path => {
    const stat = await lstat(path);
    if (stat.isSymbolicLink()) {
      if (!standalone) throw new Error('Link não permitido: ' + path);
      const alias = relative(join(standalone, distDir, 'node_modules'), path).split(sep).join('/');
      const match = /^((?:@[\w.-]+\/)?[\w.-]+)-[0-9a-f]{16}$/.exec(alias);
      if (!match || await realpath(path) !== join(standalone, 'node_modules', match[1])) {
        throw new Error('Link fora do standalone: ' + path);
      }
    }
    if (/^\.env(?:\.|$)|\.(?:dpapi|dump|pfx|p12|pem)$/i.test(basename(path))) {
      throw new Error('O pacote inclui arquivo privado: ' + path);
    }
    return true;
  } });
}

export async function copyStandalone(standalone, app, distDir) {
  if (!/^\.[a-z0-9_-]+$/i.test(distDir)) throw new Error('Diretório de build inválido.');
  for (const name of ['server.js', 'package.json', distDir, 'node_modules']) {
    await copyTree(join(standalone, name), join(app, name), standalone, distDir);
  }
}

if (import.meta.main) {
  const [source, target, distDir] = process.argv.slice(2);
  const app = resolve(target);
  await mkdir(app);
  await copyStandalone(resolve(source), app, distDir);
}
