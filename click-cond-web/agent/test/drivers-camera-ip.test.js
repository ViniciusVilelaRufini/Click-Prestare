'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { lerEventos, escutarUmaVez, foto } = require('../src/drivers/camera-ip');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(600)]);
const dahua = (code, action, dados, index = 0) => `--myboundary\r\nContent-Type: text/plain\r\n\r\nCode=${code};action=${action};index=${index}${dados ? `;data=${JSON.stringify(dados, null, 2)}` : ''}\r\n\r\n`;
const hik = (tipo, extra = '', canal = 1) =>
  `--boundary\r\nContent-Type: application/xml\r\n\r\n<EventNotificationAlert version="2.0"><channelID>${canal}</channelID><eventType>${tipo}</eventType><eventState>active</eventState>${extra}</EventNotificationAlert>\r\n`;
const HUMANO = '<DetectionRegionList><targetType>human</targetType></DetectionRegionList>';

test('Dahua: pessoa entra e sai; carro, outro canal e outros eventos não contam', () => {
  const s = [
    'Heartbeat\r\n',
    dahua('VideoMotion', 'Start'),
    dahua('SmartMotionHuman', 'Start', { Id: [1] }),
    dahua('CrossRegionDetection', 'Start', { Object: { ObjectType: 'Vehicle' } }),
    dahua('CrossRegionDetection', 'Start', { Name: 'a } "b', Object: { ObjectType: 'Human' } }),
    dahua('SmartMotionHuman', 'Start', null, 1),
    dahua('SmartMotionHuman', 'Stop', { Id: [1] }),
    dahua('CrossLineDetection', 'Pulse', { Object: { ObjectType: 'Human' } }),
    dahua('CrossLineDetection', 'Pulse', { Object: { ObjectType: 'Unknown' } }),
  ].join('');
  const certo = [{ tipo: 'pessoa', ativo: true }, { tipo: 'pessoa', ativo: true }, { tipo: 'pessoa', ativo: false }, { tipo: 'cruzou' }];
  assert.deepEqual(lerEventos('dahua', s, 1).eventos, certo);
  // Chegando de qualquer jeito, aos pedaços, o resultado é o mesmo.
  for (const n of [1, 7, 64]) {
    let buf = '';
    const todos = [];
    for (let i = 0; i < s.length; i += n) {
      const r = lerEventos('dahua', buf + s.slice(i, i + n), 1);
      buf = r.resto;
      todos.push(...r.eventos);
    }
    assert.deepEqual(todos, certo, `pedaços de ${n}`);
  }
});

test('Hikvision: humano conta; movimento sem alvo, veículo e outro canal não', () => {
  const s = [hik('fielddetection', HUMANO), hik('VMD'), hik('VMD', HUMANO), hik('fielddetection', '<targetType>vehicle</targetType>'), hik('fielddetection', '', 2), hik('linedetection', HUMANO), hik('linedetection'), hik('videoloss')].join('');
  const certo = [{ tipo: 'pessoa', ativo: null }, { tipo: 'pessoa', ativo: null }, { tipo: 'cruzou' }];
  assert.deepEqual(lerEventos('hikvision', s, 1).eventos, certo);
  let buf = '';
  const todos = [];
  for (const c of s) {
    const r = lerEventos('hikvision', buf + c, 1);
    buf = r.resto;
    todos.push(...r.eventos);
  }
  assert.deepEqual(todos, certo);
});

/** Câmera de mentira com Digest: anota os cabeçalhos para provar que a senha nunca sai aberta. */
function camera(aoEventos, desafio = 'Digest realm="cam", nonce="n1", qop="auth"') {
  const vistos = [];
  const srv = http.createServer((req, res) => {
    vistos.push({ url: req.url, auth: req.headers.authorization });
    if (!/^Digest /.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'WWW-Authenticate': desafio });
      return res.end();
    }
    if (/snapshot|picture/.test(req.url)) return res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG);
    res.writeHead(200);
    return aoEventos(res);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, vistos, cam: { ip: '127.0.0.1', porta: srv.address().port, canal: 2, fabricante: 'dahua', api_user: 'admin', api_password: 's3nha' } })));
}

test('escuta com Digest, entrega os eventos e termina quando a câmera fecha', async () => {
  const { srv, vistos, cam } = await camera((res) => res.end(dahua('SmartMotionHuman', 'Start', null, 1)));
  const eventos = [];
  let vivo = 0;
  await escutarUmaVez(cam, { aoEvento: (e) => eventos.push(e), aoVivo: () => vivo++ });
  assert.deepEqual(eventos, [{ tipo: 'pessoa', ativo: true }]);
  assert.ok(vivo > 0);
  assert.match(vistos[0].url, /eventManager.*SmartMotionHuman.*CrossLineDetection.*heartbeat=5/);
  assert.equal((await foto(cam)).length, JPEG.length);
  assert.match(vistos.at(-1).url, /snapshot\.cgi\?channel=2/);
  assert.ok(vistos.every((v) => !v.auth || !v.auth.includes('s3nha')));
  srv.close();
});

test('muda (sem batimento) vira queda; Basic não recebe a senha; fechar por fora encerra', async () => {
  const muda = await camera((res) => res.write('Heartbeat\r\n'));
  await assert.rejects(escutarUmaVez(muda.cam, { aoEvento() {}, aoVivo() {}, semBatimentoMs: 80 }), /sem resposta|fechada|aborted|hang up/);
  const controle = {};
  const p = escutarUmaVez(muda.cam, { aoEvento() {}, aoVivo: () => controle.fechar(), controle });
  await assert.rejects(p);
  muda.srv.closeAllConnections();
  muda.srv.close();
  const basica = await camera(() => {}, 'Basic realm="x"');
  await assert.rejects(escutarUmaVez(basica.cam, { aoEvento() {}, aoVivo() {} }), /recusou/);
  assert.equal(basica.vistos.length, 1);
  basica.srv.close();
});

test('senha errada: diz que foi recusa de acesso, e não queda', async (t) => {
  const srv = http.createServer((req, res) => { res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="cam", nonce="n1", qop="auth"' }); res.end(); });
  t.after(() => srv.close());
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const cam = { ip: '127.0.0.1', porta: srv.address().port, canal: 1, fabricante: 'dahua', api_user: 'admin', api_password: 'x' };
  await assert.rejects(escutarUmaVez(cam, { aoEvento() {}, aoVivo() {} }), (e) => e.acessoRecusado === true);
});
