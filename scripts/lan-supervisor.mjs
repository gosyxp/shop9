import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { validateConfig, startGateway } from './lan-gateway.mjs';

const [serverFile, configFile] = process.argv.slice(2);
if (![serverFile, configFile].every(value => typeof value === 'string' && isAbsolute(value))) {
  throw new Error('Informe caminhos absolutos do server.js e lan.json.');
}
const config = validateConfig(JSON.parse(readFileSync(configFile, 'utf8')));
if (config.testOnly) throw new Error('Configuração de teste não pode iniciar um serviço Windows.');
const gatewayToken = randomBytes(32).toString('base64url');
const gateway = await startGateway({ ...config, gatewayToken });
const server = spawn(process.execPath, [serverFile], {
  cwd: process.cwd(), env: { ...process.env, TR_CONTROL_LOCAL_HTTPS: '1',
    TR_CONTROL_GATEWAY_TOKEN: gatewayToken, TR_CONTROL_GATEWAY_HOST: new URL(config.origin).host },
  stdio: 'inherit', windowsHide: true
});

let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  gateway.close();
  if (!server.killed) server.kill();
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('error', error => { console.error(`Servidor local não iniciou: ${error.message}`); stop(); process.exitCode = 1; });
server.on('exit', (code, signal) => {
  gateway.close();
  process.exitCode = code ?? (signal ? 1 : 0);
});
console.log(`Gateway LAN ativo em ${config.origin}; Next.js permanece em 127.0.0.1:${config.upstreamPort}.`);
