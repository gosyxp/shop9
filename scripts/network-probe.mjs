import net from 'node:net';

const [httpPort, postgresPort] = process.argv.slice(2).map(Number);
if (![httpPort, postgresPort].every(port => Number.isInteger(port) && port > 0 && port < 65536)) {
  console.error('Uso: node network-probe.mjs <porta HTTP> <porta PostgreSQL>');
  process.exit(2);
}

function connect(host, port) {
  return new Promise(resolve => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = result => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(4000, () => finish('timeout'));
    socket.once('connect', () => finish('connected'));
    socket.once('error', error => finish(`error:${error.code ?? 'UNKNOWN'}`));
  });
}

const [external, externalHttp, externalIpv6, http, postgres] = await Promise.all([
  connect('1.1.1.1', 443),
  connect('1.1.1.1', 80),
  connect('2606:4700:4700::1111', 443),
  connect('127.0.0.1', httpPort),
  connect('127.0.0.1', postgresPort),
]);
console.log(JSON.stringify({ checkedUtc: new Date().toISOString(), external, externalHttp, externalIpv6, http, postgres }));
