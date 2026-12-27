'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const lpr = require('../src/drivers/lpr-camera');
const { resolverOuvinte } = require('../src/drivers/registro');

const dahua = (dados, code = 'TrafficJunction') => `--b\r\n\r\nCode=${code};action=Pulse;index=0;data=${JSON.stringify(dados, null, 2)}\r\n\r\n`;
const hik = (tipo, extra) => `--b\r\n\r\n<EventNotificationAlert><channelID>1</channelID><eventType>${tipo}</eventType>${extra}</EventNotificationAlert>\r\n`;

test('Dahua/Intelbras: placa, cor, marca e tipo; sem placa e outros eventos não contam; aos pedaços dá o mesmo', () => {
  const s = [
    'Heartbeat\r\n',
    'Code=VideoMotion;action=Start;index=0\r\n',
    dahua({ TrafficCar: { PlateNumber: 'ABC1D23', VehicleColor: 'Silver', VehicleSign: 'Fiat' }, Vehicle: { Category: 'SUV' } }),
    dahua({ TrafficCar: { PlateNumber: '', VehicleColor: 'Red' } }),
    dahua({ TrafficCar: { PlateNumber: 'Unknown' } }),
    dahua({ Object: { ObjectType: 'Plate', Text: 'XYZ9876' }, TrafficCar: { VehicleColor: 'Unknown' } }),
    dahua({ PlateNumber: 'QQQ1111' }, 'SmartMotionVehicle'),
  ].join('');
  const certo = [
    { placa: 'ABC1D23', cor: 'Silver', marca: 'Fiat', tipo: 'SUV' },
    { placa: 'XYZ9876', cor: undefined, marca: undefined, tipo: undefined },
  ];
  assert.deepEqual(lpr.lerPlacas('dahua', s).eventos, certo);
  for (const n of [1, 7, 64]) {
    let buf = '';
    const todos = [];
    for (let i = 0; i < s.length; i += n) {
      const r = lpr.lerPlacas('dahua', buf + s.slice(i, i + n));
      buf = r.resto;
      todos.push(...r.eventos);
    }
    assert.deepEqual(todos, certo, `pedaços de ${n}`);
  }
});

test('Hikvision: só o evento ANPR com placa', () => {
  const s = hik('videoloss', '') + hik('ANPR', '<ANPR><licensePlate>ABC1D23</licensePlate><vehicleType>SUVMPV</vehicleType><vehicleInfo><color>white</color><vehicleLogoRecog>1036</vehicleLogoRecog></vehicleInfo></ANPR>') + hik('ANPR', '<ANPR><licensePlate>unknown</licensePlate></ANPR>');
  assert.deepEqual(lpr.lerPlacas('hikvision', s).eventos, [{ placa: 'ABC1D23', cor: 'white', marca: undefined, tipo: 'SUVMPV' }]);
});

test('corpo: placa e aparência, nunca id de pessoa', () => {
  const agora = new Date('2026-12-27T12:00:00Z');
  assert.deepEqual(lpr.corpoDaPlaca({ id: 9 }, { placa: 'ABC1D23', cor: 'Silver' }, agora), {
    deviceId: 9, placa: 'ABC1D23', event: 'recognized', timestamp: '2026-12-27T12:00:00.000Z', veiculo_cor: 'Silver',
  });
});

test('registro: LPR ganha o ouvinte de placas só nas marcas conhecidas', () => {
  for (const fabricante of ['intelbras', 'dahua', 'hikvision']) assert.equal(resolverOuvinte({ tipo: 'lpr', fabricante }), lpr);
  assert.equal(resolverOuvinte({ tipo: 'lpr', fabricante: 'control_id' }), null);
  assert.equal(resolverOuvinte({ tipo: 'lpr' }), null);
});

test('escutar: autentica, entrega a placa, avisa que conectou e para quando mandam', async () => {
  let abertas = 0;
  const srv = http.createServer((req, res) => {
    if (!/^Digest /.test(req.headers.authorization || '')) {
      res.writeHead(401, { 'WWW-Authenticate': 'Digest realm="cam", nonce="n1", qop="auth"' });
      return res.end();
    }
    abertas++;
    assert.match(req.url, /TrafficJunction/);
    res.writeHead(200);
    return res.write(dahua({ TrafficCar: { PlateNumber: 'ABC1D23' } }));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const lidas = [];
  let conectou = 0;
  const device = { id: 1, nome: 'Rua', fabricante: 'intelbras', ip: '127.0.0.1', porta: srv.address().port, api_user: 'admin', api_password: 'x' };
  const parar = lpr.escutar(device, (l) => lidas.push(l.placa), { aoConectar: () => conectou++, log: { log() {}, error() {} } });
  for (let i = 0; i < 100 && !lidas.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(lidas, ['ABC1D23']);
  assert.equal(conectou, 1);
  parar();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(abertas, 1);
  srv.closeAllConnections();
  srv.close();
});
