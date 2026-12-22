'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

// O processo inteiro, como roda no condomínio: pega o que só quebra na partida (variável usada antes de existir).
test('modo condomínio: o agente sobe, consulta a nuvem e passa a ler a câmera que ela manda', async (t) => {
  let conectou;
  const chegou = new Promise((ok) => (conectou = ok));
  const servidor = (cb) => new Promise((ok) => {
    const s = http.createServer(cb);
    t.after(() => { s.closeAllConnections(); s.close(); });
    s.listen(0, '127.0.0.1', () => ok(s.address().port));
  });
  const portaCamera = await servidor((req, res) => { conectou(req.url); res.writeHead(200); res.write('Heartbeat\r\n'); });
  const portaNuvem = await servidor((req, res) => {
    const poll = req.url.includes('/poll');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(poll ? { devices: [], commands: [], cameras: [{ id: 1, nome: 'C', fabricante: 'dahua', ip: '127.0.0.1', porta: portaCamera, canal: 1 }] } : {}));
  });
  let log = '';
  const agente = spawn(process.execPath, [path.join(__dirname, '../src/index.js')], {
    env: {
      ...process.env, API_URL: `http://127.0.0.1:${portaNuvem}`, AGENT_TOKEN: 'teste', DEVICE_TOKENS: '', LIVEVIEW_PORT: '8796',
      POLL_INTERVAL_MS: '300', POLL_INTERVAL_MIN_MS: '300', DESCOBERTA_DESTINOS: 'dhip@127.0.0.1:47812', DESCOBERTA_HOSTS_VARREDURA: '127.0.0.1:1',
    },
  });
  t.after(() => agente.kill());
  agente.stdout.on('data', (d) => (log += d));
  agente.stderr.on('data', (d) => (log += d));
  let prazo;
  const url = await Promise.race([chegou, new Promise((ok) => { prazo = setTimeout(ok, 10000); })]);
  clearTimeout(prazo);
  assert.match(String(url), /eventManager/, log);
  assert.doesNotMatch(log, /morreu/);
});
