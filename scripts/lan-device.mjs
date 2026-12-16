import { createHash, randomBytes } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function readRegistry(file) {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    if (!Array.isArray(value.devices)) throw new Error('Cadastro inválido.');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return { version: 1, devices: [] };
    throw error;
  }
}

async function writeRegistry(file, value) {
  await mkdir(dirname(file), { recursive: true });
  try { await copyFile(file, `${file}.bak-${Date.now()}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  await rename(temporary, file);
}

export async function registerDevice(registryFile, { stationId, name, branchId }, pairFile) {
  if (!isAbsolute(registryFile) || !isAbsolute(pairFile) || registryFile === pairFile) throw new Error('Use caminhos absolutos distintos.');
  if (!uuid.test(stationId) || !uuid.test(branchId)) throw new Error('IDs de estação/filial inválidos.');
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 -]{1,31}$/.test(name)) throw new Error('Nome de estação inválido.');
  const registry = await readRegistry(registryFile);
  if (registry.devices.some(item => item.id === stationId)) throw new Error('Estação já cadastrada; revogue antes de substituir.');
  const key = randomBytes(32).toString('base64url');
  const pair = { stationId, branchId, stationName: name, key };
  await writeFile(pairFile, `${JSON.stringify(pair, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  registry.devices.push({ id: stationId, name, branchId,
    keyHash: createHash('sha256').update(key).digest('hex'), active: true,
    createdUtc: new Date().toISOString(), revokedUtc: null });
  await writeRegistry(registryFile, registry);
  return { stationId, name, branchId, pairFile };
}

export async function revokeDevice(registryFile, stationId) {
  if (!isAbsolute(registryFile) || !uuid.test(stationId)) throw new Error('Cadastro ou estação inválidos.');
  const registry = await readRegistry(registryFile);
  const device = registry.devices.find(item => item.id === stationId);
  if (!device || !device.active) throw new Error('Estação ativa não encontrada.');
  device.active = false;
  device.revokedUtc = new Date().toISOString();
  await writeRegistry(registryFile, registry);
  return { stationId, active: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, registryFile, stationId, name, branchId, pairFile] = process.argv.slice(2);
  if (action === 'register') {
    registerDevice(registryFile, { stationId, name, branchId }, pairFile)
      .then(result => console.log(`Estação ${result.stationId} cadastrada; chave gravada somente em ${result.pairFile}.`));
  } else if (action === 'revoke') {
    revokeDevice(registryFile, stationId).then(() => console.log(`Estação ${stationId} revogada.`));
  } else if (action === 'list') {
    readRegistry(registryFile).then(value => console.log(JSON.stringify(value.devices.map(item => ({
      id: item.id, name: item.name, branchId: item.branchId, active: item.active
    })), null, 2)));
  } else throw new Error('Use register, revoke ou list.');
}
