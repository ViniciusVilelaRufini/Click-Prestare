'use strict';

/**
 * "Usar como interfone" (02/12): os ajustes da bancada de 28/11 (SS 3530 fw
 * IB009) entram na configuração automática, e há cópia de segurança antes de
 * aplicar (`interfone_copia`) e "Desfazer" (`interfone_restaurar`). Contra o
 * aparelho FALSO do harness (Digest de verdade em 127.0.0.1).
 *
 * Ajustes da bancada:
 *   - SIP: LocalSIPPort 5070, RouteEnable false, DirectCall false e o proxy de
 *     saída na central (OutboundProxy/Port) — só nos campos que o aparelho mostra;
 *   - vídeo principal (Encode[0].MainFormat[0].Video): Baseline, 768 kbit/s,
 *     15 fps, GOP 30. Falha no vídeo vira aviso (a conta SIP já vale).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const dahua = require('../src/drivers/dahua-facial');
const interfone = require('../src/drivers/dahua-interfone');
const mock = require('../harness/mock-device');

const { estado } = mock;
const SENHA = 'Ab12Cd34Ef56Gh78Ij90Kl12';
const SENHA_ANTIGA = 'SenhaDoInstalador9';
const V = 'Encode[0].MainFormat[0].Video.';

let servidor;
let device;

test.before(async () => {
  interfone.configurar({ arquivoSip: null, esperaConferenciaMs: 0, margemMs: 50 });
  servidor = mock.servidorDahua(0, () => {});
  await once(servidor, 'listening');
  device = {
    id: 8001,
    nome: 'Facial falso',
    fabricante: 'intelbras',
    ip: '127.0.0.1',
    porta: servidor.address().port,
    api_user: mock.USER,
    api_password: mock.PASS,
  };
});

test.after(async () => {
  await servidor.fecharAgora();
});

let proximoId = 8100;
function aparelhoNovo() {
  mock.reiniciarInterfoneDahua();
  estado.dahua.requisicoes.length = 0;
  device = { ...device, id: proximoId++ };
  return device;
}

function cfg(extra = {}) {
  return {
    servidor: 'voz.prestarecondominios.com.br',
    porta: 5080,
    conta: 'fac12',
    senha: SENHA,
    contatos: [
      { nome: 'Bloco A · Apto 106', numero: '1106', bloco: 'A', andar: '1' },
      { nome: 'Bloco A · Apto 201', numero: '1201', bloco: 'A', andar: '2' },
    ],
    ...extra,
  };
}

const configurar = (c) => dahua.executar(device, { type: 'interfone_config', interfone: c });
const copiar = () => dahua.executar(device, { type: 'interfone_copia' });
const restaurar = (copia) => dahua.executar(device, { type: 'interfone_restaurar', copia });
const escritas = () => estado.dahua.requisicoes.filter((r) => /action=(setConfig|insert|update|remove)/.test(r));

// ---------- Ajustes da bancada na configuração automática ----------

test('configura com os ajustes da bancada: porta local 5070, sem rota de fábrica, sem chamada direta, proxy na central e vídeo leve', async () => {
  aparelhoNovo();
  const r = await configurar(cfg());
  assert.equal(r.ok, true, JSON.stringify(r));
  const sip = estado.dahua.sip;
  assert.equal(sip.SIPServer, 'voz.prestarecondominios.com.br');
  assert.equal(sip.SIPServerPort, '5080');
  assert.equal(sip.LocalSIPPort, '5070');
  assert.equal(sip.RouteEnable, 'false');
  assert.equal(sip.DirectCall, 'false');
  assert.equal(sip.OutboundProxy, 'voz.prestarecondominios.com.br');
  assert.equal(sip.OutboundProxyPort, '5080');
  assert.equal(sip['Route[0]'], 'sip:10.30.1.2:5060;lr', 'a rota em si não é mexida, só desligada');

  const enc = estado.dahua.encode;
  assert.equal(enc[`${V}Profile`], 'Baseline');
  assert.equal(enc[`${V}BitRate`], '768');
  assert.equal(enc[`${V}FPS`], '15');
  assert.equal(enc[`${V}GOP`], '30');
  assert.equal(enc['Encode[0].ExtraFormat[0].Video.BitRate'], '1024', 'o stream extra fica como está');
  assert.deepEqual(r.video, { alterado: true, campos: ['Profile', 'BitRate', 'FPS', 'GOP'] });
});

test('segunda vez: nada muda (nem conta SIP nem vídeo)', async () => {
  aparelhoNovo();
  await configurar(cfg());
  const sip = estado.dahua.gravacoesSip;
  const enc = estado.dahua.gravacoesEncode;
  const r = await configurar(cfg());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.sip.alterado, false);
  assert.deepEqual(r.video, { alterado: false, campos: [] });
  assert.equal(estado.dahua.gravacoesSip, sip);
  assert.equal(estado.dahua.gravacoesEncode, enc);
});

test('perfil lido em outra caixa ("baseline") conta como igual', async () => {
  aparelhoNovo();
  Object.assign(estado.dahua.encode, { [`${V}Profile`]: 'baseline', [`${V}BitRate`]: '768', [`${V}FPS`]: '15', [`${V}GOP`]: '30' });
  const r = await configurar(cfg());
  assert.deepEqual(r.video, { alterado: false, campos: [] });
  assert.equal(estado.dahua.gravacoesEncode, 0);
});

test('firmware só com a conta SIP básica: não manda campo que o aparelho não mostra', async () => {
  aparelhoNovo();
  estado.dahua.sipBasico = true;
  const r = await configurar(cfg());
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(estado.dahua.ultimoSetSip.includes('DirectCall'), false);
  assert.equal(estado.dahua.ultimoSetSip.includes('RouteEnable'), false);
  assert.equal(estado.dahua.ultimoSetSip.includes('OutboundProxy'), false);
  assert.equal(estado.dahua.ultimoSetSip.includes('SIP.LocalSIPPort'), true, 'LocalSIPPort é da conta básica');
});

test('firmware sem Encode ou que recusa o vídeo: conta SIP e lista gravadas, vídeo vira aviso', async () => {
  for (const falha of ['semEncode', 'encodeRecusa']) {
    aparelhoNovo();
    estado.dahua[falha] = true;
    const r = await configurar(cfg());
    assert.equal(r.ok, true, `${falha}: ${JSON.stringify(r)}`);
    assert.equal(estado.dahua.sip.UserID, 'fac12');
    assert.equal(estado.dahua.contatos.length, 2);
    assert.ok(r.avisos.some((a) => /vídeo/.test(a) && /Baseline/.test(a)), `${falha}: ${JSON.stringify(r.avisos)}`);
    assert.equal(r.video.alterado, false);
  }
});

// ---------- Cópia de segurança ----------

test('cópia: lê SIP e Encode inteiros, não escreve nada no aparelho', async () => {
  aparelhoNovo();
  Object.assign(estado.dahua.sip, { SIPServer: '10.0.0.5', UserID: '2001', AuthID: '2001', UserEnable: 'true', AuthPassword: SENHA_ANTIGA });
  const r = await copiar();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.copia.formato, 1);
  assert.match(r.copia.lido_em, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(r.copia.secoes.SIP.SIPServer, '10.0.0.5');
  assert.equal(r.copia.secoes.SIP.LocalSIPPort, '5060');
  assert.equal(r.copia.secoes.SIP.RouteEnable, 'true');
  assert.equal(r.copia.secoes.SIP['Route[0]'], 'sip:10.30.1.2:5060;lr');
  assert.equal(r.copia.secoes.SIP.AuthPassword, SENHA_ANTIGA, 'a senha antiga vai na cópia (para o Desfazer)');
  assert.equal(r.copia.secoes.Encode[`${V}Profile`], 'High');
  assert.deepEqual(escritas(), []);
});

test('cópia sem a configuração SIP: falha e nada é escrito; sem Encode: cópia só do SIP com aviso', async () => {
  aparelhoNovo();
  estado.dahua.semConfigSip = true;
  const r = await copiar();
  assert.equal(r.ok, false);
  assert.match(r.error, /cópia/);
  assert.deepEqual(escritas(), []);

  aparelhoNovo();
  estado.dahua.semEncode = true;
  const r2 = await copiar();
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(r2.copia.secoes.Encode, null);
  assert.ok(r2.avisos.some((a) => /vídeo/.test(a)));
});

test('cópia: a senha não vai para o log nem para o erro', async () => {
  aparelhoNovo();
  Object.assign(estado.dahua.sip, { AuthPassword: SENHA_ANTIGA });
  const linhas = [];
  const orig = { log: console.log, error: console.error, warn: console.warn };
  console.log = console.error = console.warn = (...a) => linhas.push(a.join(' '));
  let falha;
  try {
    await copiar();
    estado.dahua.respostaSipCrua = `table.SIP.AuthPassword=${SENHA_ANTIGA}`;
    falha = await copiar();
  } finally {
    Object.assign(console, orig);
  }
  assert.equal(falha.ok, false);
  assert.ok(!(JSON.stringify(falha) + linhas.join('\n')).includes(SENHA_ANTIGA));
});

// ---------- Desfazer ----------

test('desfazer: volta a conta SIP, os ajustes e o vídeo da cópia e tira só os contatos do Prestare', async () => {
  aparelhoNovo();
  Object.assign(estado.dahua.sip, { SIPServer: '10.0.0.5', UserID: '2001', AuthID: '2001', UserEnable: 'true', AuthPassword: SENHA_ANTIGA });
  estado.dahua.contatos.push({ RecNo: '90', VTShortNumber: '999', FirstName: 'Zelador', Notes: '', RegisterType: 'public', VTHPassword: 'x' });
  estado.dahua.proximoRecNo = 100;
  const { copia } = await copiar();
  assert.equal((await configurar(cfg({ forcar: true }))).ok, true);
  assert.equal(estado.dahua.sip.UserID, 'fac12');

  const r = await restaurar(copia);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.parcial, false);
  const sip = estado.dahua.sip;
  assert.equal(sip.SIPServer, '10.0.0.5');
  assert.equal(sip.UserID, '2001');
  assert.equal(sip.AuthPassword, SENHA_ANTIGA);
  assert.equal(sip.LocalSIPPort, '5060');
  assert.equal(sip.RouteEnable, 'true');
  assert.equal(sip.DirectCall, 'true');
  assert.equal(sip.OutboundProxy, '');
  assert.equal(estado.dahua.encode[`${V}Profile`], 'High');
  assert.equal(estado.dahua.encode[`${V}BitRate`], '2048');
  assert.deepEqual(estado.dahua.contatos.map((c) => c.VTShortNumber), ['999'], 'o manual fica');
  assert.equal(r.contatos.removidos, 2);

  // Configurar de novo depois do Desfazer grava tudo outra vez (a memória do aparelho foi esquecida).
  const de_novo = await configurar(cfg({ forcar: true }));
  assert.equal(de_novo.sip.alterado, true);
});

test('desfazer com a senha escondida na cópia: não grava "******" e avisa', async () => {
  aparelhoNovo();
  estado.dahua.mascararSenhaSip = true;
  const { copia } = await copiar();
  estado.dahua.mascararSenhaSip = false;
  await configurar(cfg());
  const r = await restaurar(copia);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(estado.dahua.sip.AuthPassword, SENHA, 'a senha não virou asteriscos');
  assert.ok(r.avisos.some((a) => /senha/.test(a)));
});

test('desfazer: cópia inválida não fala com o aparelho', async () => {
  for (const c of [undefined, null, {}, { secoes: {} }, { secoes: { SIP: 'x' } }, { secoes: { SIP: { SIPServer: 1 } } }]) {
    aparelhoNovo();
    const r = await restaurar(c);
    assert.equal(r.ok, false, JSON.stringify(c));
    assert.match(r.error, /nada foi enviado/);
    assert.deepEqual(estado.dahua.requisicoes, []);
  }
});

test('desfazer com muitos contatos: parcial e repetir termina', async () => {
  aparelhoNovo();
  const { copia } = await copiar();
  for (let i = 0; i < 45; i++) {
    estado.dahua.contatos.push({ RecNo: String(estado.dahua.proximoRecNo++), VTShortNumber: String(5000 + i), FirstName: 'x', Notes: 'prestare' });
  }
  const r = await restaurar(copia);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.parcial, true);
  assert.ok(r.restantes > 0);
  const r2 = await restaurar(copia);
  assert.equal(r2.parcial, false, JSON.stringify(r2));
  assert.equal(estado.dahua.contatos.length, 0);
});

test('desfazer: aparelho recusa a conta SIP → falha clara, sem a senha antiga no erro', async () => {
  aparelhoNovo();
  Object.assign(estado.dahua.sip, { AuthPassword: SENHA_ANTIGA });
  const { copia } = await copiar();
  estado.dahua.semConfigSip = true;
  const r = await restaurar(copia);
  assert.equal(r.ok, false);
  assert.match(r.error, /conta SIP/);
  assert.ok(!JSON.stringify(r).includes(SENHA_ANTIGA));
});

test('ajustes nunca escrevem a senha num aviso ou erro (Encode recusado)', async () => {
  aparelhoNovo();
  estado.dahua.encodeRecusa = true;
  const r = await configurar(cfg());
  assert.ok(!JSON.stringify(r).includes(SENHA));
});
