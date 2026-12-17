'use strict';

const $ = id => document.getElementById(id);
const labels = {
  available: 'Servidor e banco disponíveis',
  database_unavailable: 'Servidor disponível; banco indisponível',
  server_unavailable: 'Servidor indisponível',
  network_unavailable: 'Rede local indisponível',
  terminal_unregistered: 'Estação ainda não pareada com o servidor',
  terminal_revoked: 'Estação não autorizada ou revogada'
};

function message(value, error = false) {
  $('message').textContent = value;
  $('message').classList.toggle('error', error);
}

function showDiagnostics(result) {
  $('diagnostics').replaceChildren();
  const local = document.createElement('p');
  local.textContent = labels[result.state] || 'Estado desconhecido';
  local.className = result.state === 'available' ? 'good' : 'error';
  $('diagnostics').append(local);
  if (result.station) {
    const station = document.createElement('p');
    station.textContent = `Estação ${result.station.stationName} · Filial ${result.station.branchId}`;
    $('diagnostics').append(station);
  }
  const external = document.createElement('p');
  external.textContent = result.external === 'connected'
    ? 'Saída TCP externa: alcançável (não necessária para venda local)'
    : 'Saída TCP externa: sem resposta (a venda local deve continuar se servidor e rede estiverem disponíveis)';
  if (result.external !== 'skipped') $('diagnostics').append(external);
  if (result.detail) {
    const detail = document.createElement('p');
    detail.textContent = result.detail;
    detail.className = 'hint';
    $('diagnostics').append(detail);
  }
}

async function save() {
  try {
    const saved = await window.terminal.saveConfig({ server: $('server').value, station: $('station').value, pairKey: $('pair-key').value });
    $('server').value = saved.server;
    $('station').value = saved.station;
    $('station-id').textContent = saved.stationId;
    $('pair-key').value = '';
    $('pair-status').textContent = saved.paired ? 'Estação pareada; chave protegida neste computador.' : 'Estação ainda sem pareamento.';
    message('Configuração salva neste computador.');
  } catch (error) { message(error.message, true); }
}

async function test() {
  message('Testando comunicação...');
  try {
    const result = await window.terminal.test($('server').value, $('check-internet').checked);
    showDiagnostics(result);
    message(result.state === 'available' ? 'Conexão local pronta.' : 'Verifique o diagnóstico acima.', result.state !== 'available');
  } catch (error) { message(error.message, true); }
}

async function open(mode) {
  try {
    await window.terminal.open(mode);
  } catch (error) { message(error.message, true); }
}

document.addEventListener('DOMContentLoaded', async () => {
  $('save').addEventListener('click', save);
  $('test').addEventListener('click', test);
  $('gestao').addEventListener('click', () => open('gestao'));
  $('pdv').addEventListener('click', () => open('pdv'));
  try {
    const config = await window.terminal.getConfig();
    if (config) {
      $('server').value = config.server;
      $('station').value = config.station;
      $('station-id').textContent = config.stationId;
      $('pair-status').textContent = config.paired ? 'Estação pareada; chave protegida neste computador.' : 'Estação ainda sem pareamento.';
    } else {
      $('server').value = 'http://127.0.0.1:3107';
    }
  } catch (error) { message(error.message, true); }
});
