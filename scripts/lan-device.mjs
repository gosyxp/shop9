import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises';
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

// mkdir is exclusive across CLI processes. Never break an existing lock based
// only on elapsed time: a delayed writer may still have the old registry in memory.
async function withRegistry(file, edit) {
  await mkdir(dirname(file), { recursive: true });
  const lock = file + '.lock';
  const deadline = Date.now() + 10000;
  while (true) {
    try { await mkdir(lock, { mode: 0o700 }); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) throw new Error('Cadastro de estações ocupado. Confira os processos administrativos e tente novamente.');
      await delay(25 + Math.floor(Math.random() * 25));
    }
  }
  try { return await edit(await readRegistry(file)); }
  finally { await rmdir(lock); }
}

async function writeRegistry(file, value) {
  try { await copyFile(file, `${file}.bak-${Date.now()}-${randomUUID()}`); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = `${file}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  try { await rename(temporary, file); }
  catch (error) { await unlink(temporary).catch(() => {}); throw error; }
}

export async function registerDevice(registryFile, { stationId, name, branchId }, pairFile) {
  if (!isAbsolute(registryFile) || !isAbsolute(pairFile) || registryFile === pairFile) throw new Error('Use caminhos absolutos distintos.');
  if (!uuid.test(stationId) || !uuid.test(branchId)) throw new Error('IDs de estação/filial inválidos.');
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 -]{1,31}$/.test(name)) throw new Error('Nome de estação inválido.');
  return withRegistry(registryFile, async registry => {
    const index = registry.devices.findIndex(item => item.id.toLowerCase() === stationId.toLowerCase());
    const old = registry.devices[index];
    if (old && (old.active !== false || !old.revokedUtc))
      throw new Error('Estação já cadastrada. Revogue antes de substituir.');
    const key = randomBytes(32).toString('base64url');
    const data = JSON.stringify({ stationId, branchId, stationName: name, key }, null, 2) + '\n';
    const device = { id: stationId, name, branchId,
      keyHash: createHash('sha256').update(key).digest('hex'), active: true,
      createdUtc: new Date().toISOString(), revokedUtc: null };
    if (old) registry.devices[index] = device;
    else registry.devices.push(device);
    await writeFile(pairFile, data, { flag: 'wx', mode: 0o600 });
    try { await writeRegistry(registryFile, registry); }
    catch (error) {
      // Do not leave a pairing file that was never committed to the registry.
      if (await readFile(pairFile, 'utf8').catch(() => null) === data)
        await unlink(pairFile).catch(() => {});
      throw error;
    }
    return { stationId, name, branchId, pairFile };
  });
}

export async function revokeDevice(registryFile, stationId) {
  if (!isAbsolute(registryFile) || !uuid.test(stationId)) throw new Error('Cadastro ou estação inválidos.');
  return withRegistry(registryFile, async registry => {
    const device = registry.devices.find(item => item.id.toLowerCase() === stationId.toLowerCase());
    if (!device || !device.active) throw new Error('Estação ativa não encontrada.');
    device.active = false;
    device.revokedUtc = new Date().toISOString();
    await writeRegistry(registryFile, registry);
    return { stationId, active: false };
  });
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
