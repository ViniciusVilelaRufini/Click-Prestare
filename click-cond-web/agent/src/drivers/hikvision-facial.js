'use strict';

/**
 * agent/src/drivers/hikvision-facial.js — Driver Hikvision (linha de acesso
 * facial: ISAPI, Digest auth).
 *
 * Expõe o contrato de driver da spec (todos opcionais exceto `id`):
 *   id, testar(device), executar(device, cmd),
 *   escutar(device, aoEvento, opcoes?), buscarDesde(device, marca).
 * (`acertarRelogio` não existe para esta marca — não há CGI de hora no
 * ISAPI usado hoje; o campo fica ausente e quem orquestra já lida com isso
 * via optional chaining.)
 *
 * `escutar`'s `opcoes.aoConectar` (extensão do contrato — ver comentário
 * completo em dahua-facial.js): chamada a cada conexão bem-sucedida do
 * stream alertStream (primeiro byte recebido), inclusive a primeira.
 *
 * O log genérico "assinando eventos de acesso (<driver.id>)" já é emitido
 * por quem orquestra (index.js) ANTES de chamar `escutar` — por isso, ao
 * contrário do código original (que logava de novo aqui dentro), este
 * driver não repete a mensagem.
 */

const http = require('http');
const { buildDigestHeader } = require('../lib/digest');
const { hikIsoComOffset } = require('../lib/dahua-formato');
const { buildMultipart } = require('../lib/multipart');
const {
  lanRequest: lanRequestComTimeout,
  okFrom,
  sleep,
} = require('../lib/http');
const { agoraDaNuvem } = require('../core/nuvem');
const { NOSSO_EXTERNAL_ID, removerUsuariosPorLoop } = require('./comum/fantasmas');
const { criarAvisoDeQueda } = require('./comum/queda');
const { idDoCadastro } = require('./comum/cadastro');
const { prazoParaAbrir } = require('../core/despacho');
const suporte = require('./comum/suporte-aparelho');

// lib/http.js não conhece o timeout da LAN — é config injetada por quem monta
// o agente (index.js lê LAN_TIMEOUT_MS do .env e chama configurar() cedo no
// boot). Mesmo padrão do driver Dahua/Intelbras.
let lanTimeoutMs = 8000;
function configurar({ lanTimeoutMs: t } = {}) {
  if (t) lanTimeoutMs = t;
}
function lanRequest(device, method, pathname, opts) {
  return lanRequestComTimeout(device, method, pathname, opts, lanTimeoutMs);
}

// ---------- Contrato: testar ----------

async function testar(device) {
  // ISAPI: deviceInfo prova rede + credencial (Digest tratado em request()).
  const res = await lanRequest(device, 'GET', '/ISAPI/System/deviceInfo');
  return { ok: res.status >= 200 && res.status < 300, statusCode: res.status };
}

// ---------- Contrato: executar ----------

async function executar(device, cmd) {
  switch (cmd.type) {
    case 'ping':
      return testar(device);
    case 'open_door':
      return abrirPorta(device, cmd);
    case 'enroll':
    case 'update':
      return hikvisionEnroll(device, cmd);
    case 'remove':
      return removerUsuario(device, cmd);
    case 'snapshot':
      return capturarSnapshot(device);
    case 'modo_verificacao':
      // O modo de verificação é por USUÁRIO nesta marca (já vai no cadastro):
      // não há ajuste de terminal para fazer nem para ler.
      return { ok: true, porUsuario: true, aceitaSenhaCartao: true };
    case 'list_users':
      return listarUsuarios(device);
    case 'remove_users':
      return removerUsuarios(device, cmd);
    // Suporte remoto (aba Suporte do CRM): informações, acertar relógio, reiniciar.
    case 'info':
      return infoDoAparelho(device);
    case 'relogio_acertar':
      return acertarRelogioPeloSuporte(device);
    case 'reiniciar':
      return reiniciarAparelho(device);
    default:
      return { ok: false, error: `comando desconhecido: ${cmd.type}` };
  }
}

// ---------- Suporte remoto: info, relogio_acertar, reiniciar ----------
//
// ISAPI: GET /ISAPI/System/deviceInfo e /ISAPI/System/time, PUT /ISAPI/System/time
// e PUT /ISAPI/System/reboot — validado só na documentação (falta bancada).
// Campo ausente → null, nunca erro.

/** Hora do aparelho (`<localTime>` do /System/time) como Date, ou null. */
async function lerHoraDoAparelho(device) {
  try {
    const r = await lanRequest(device, 'GET', '/ISAPI/System/time');
    if (!suporte.ok2xx(r)) return null;
    const t = suporte.tagXml(r.raw, 'localTime');
    const d = t ? new Date(t) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  } catch {
    return null;
  }
}

async function infoDoAparelho(device) {
  return suporte.comFalha('info do aparelho', async () => {
    const res = await lanRequest(device, 'GET', '/ISAPI/System/deviceInfo');
    if (!suporte.ok2xx(res)) return suporte.falhaDe(res, 'info do aparelho');
    return suporte.montarInfo({
      modelo: suporte.tagXml(res.raw, 'model'),
      firmware: suporte.tagXml(res.raw, 'firmwareVersion'),
      numero_serie: suporte.tagXml(res.raw, 'serialNumber'),
      horaAparelho: await lerHoraDoAparelho(device),
    });
  });
}

async function acertarRelogioPeloSuporte(device) {
  return suporte.comFalha('acertar relógio', async () => {
    const antes = suporte.desvioContraNuvem(await lerHoraDoAparelho(device));
    const agora = agoraDaNuvem();
    // validado só na documentação: timeMode manual + localTime com offset de Brasília.
    const res = await lanRequest(device, 'PUT', '/ISAPI/System/time', {
      xml: `<Time><timeMode>manual</timeMode><localTime>${hikIsoComOffset(agora)}</localTime></Time>`,
    });
    if (!suporte.ok2xx(res)) return suporte.falhaDe(res, 'o aparelho recusou acertar o relógio');
    return suporte.resultadoRelogio(agora, antes);
  });
}

async function reiniciarAparelho(device) {
  return suporte.comFalha('reiniciar', async () => {
    // validado só na documentação.
    const res = await lanRequest(device, 'PUT', '/ISAPI/System/reboot');
    if (!suporte.ok2xx(res)) return suporte.falhaDe(res, 'o aparelho recusou reiniciar');
    return suporte.resultadoReiniciar();
  });
}

/**
 * VALIDADO (ISAPI). Requer Digest auth — tratado automaticamente em request().
 * Não aciona se o prazo do comando já acabou, e a chamada não espera além
 * dele (ver `prazoParaAbrir` em core/despacho.js).
 */
async function abrirPorta(device, cmd) {
  const { expirado, timeout } = prazoParaAbrir(cmd, lanTimeoutMs);
  if (expirado) return expirado;
  const res = await lanRequest(
    device,
    'PUT',
    '/ISAPI/AccessControl/RemoteControl/door/1',
    { xml: '<RemoteControlDoor><cmd>open</cmd></RemoteControlDoor>', timeout },
  );
  return okFrom(res);
}

/** ISAPI entrega o quadro direto, sem controle de iluminação (o terminal já
 *  expõe o canal 101 como stream principal). */
async function capturarSnapshot(device) {
  const res = await lanRequest(
    device,
    'GET',
    '/ISAPI/Streaming/channels/101/picture',
  );
  if (
    !(res.status >= 200 && res.status < 300) ||
    !res.buffer ||
    res.buffer.length < 100
  ) {
    return {
      ok: false,
      statusCode: res.status,
      error: 'o aparelho não retornou imagem',
    };
  }
  return { ok: true, imageBase64: res.buffer.toString('base64') };
}

/** PIN de visitante (6 dígitos) nunca vai para log/erro por inteiro: sobram os 2 últimos. */
function mascararPin(texto) {
  return String(texto == null ? '' : texto).replace(/(?<!\d)[1-9]\d{5}(?!\d)/g, (m) => `****${m.slice(-2)}`);
}

function jsonDe(res) {
  if (res && res.data && typeof res.data === 'object') return res.data;
  try {
    return JSON.parse((res && res.raw) || '');
  } catch {
    return null;
  }
}

/** Resposta de gravação do ISAPI: HTTP ruim, texto de erro ou statusCode != 1. */
function gravacaoFalhou(res) {
  if (!(res.status >= 200 && res.status < 300)) return true;
  if (/error|fail/i.test(String(res.raw || ''))) return true;
  const j = jsonDe(res);
  return !!(j && typeof j.statusCode === 'number' && j.statusCode !== 1);
}

/** O employeeNo já existe no aparelho? `null` quando a busca não respondeu. */
async function usuarioExiste(device, employeeNo) {
  const res = await lanRequest(device, 'POST', '/ISAPI/AccessControl/UserInfo/Search?format=json', {
    json: {
      UserInfoSearchCond: {
        searchID: 'click-conflito',
        searchResultPosition: 0,
        maxResults: 1,
        EmployeeNoList: [{ employeeNo }],
      },
    },
  });
  if (!(res.status >= 200 && res.status < 300)) return null;
  const busca = (jsonDe(res) || {}).UserInfoSearch || {};
  const lista = Array.isArray(busca.UserInfo) ? busca.UserInfo : [];
  return lista.some((u) => String(u.employeeNo) === employeeNo);
}

const CONFLITO = { ok: false, conflito: true, error: 'id ja existe no aparelho' };

/** Quantos cartões o employeeNo tem no aparelho; `null` se a busca não respondeu. */
async function contarCartoes(device, employeeNo) {
  const res = await lanRequest(device, 'POST', '/ISAPI/AccessControl/CardInfo/Search?format=json', {
    json: {
      CardInfoSearchCond: {
        searchID: 'click-cartao',
        searchResultPosition: 0,
        maxResults: 10,
        EmployeeNoList: [{ employeeNo }],
      },
    },
  });
  if (!(res.status >= 200 && res.status < 300)) return null;
  const j = jsonDe(res);
  if (!j) return null;
  // Formato desconhecido (sem CardInfoSearch) = falha, nunca "0 cartões".
  const busca = j.CardInfoSearch;
  if (!busca || typeof busca !== 'object') return null;
  const lista = Array.isArray(busca.CardInfo) ? busca.CardInfo : [];
  return Math.max(Number(busca.numOfMatches) || 0, lista.length);
}

/** Garante que o employeeNo só tenha o cartão pedido (ou nenhum). Fail-closed:
 *  confere por Search se há cartão antigo, apaga e confere de novo; se ele não
 *  saiu NÃO grava o novo (o cartão do visitante anterior abriria com a
 *  validade do novo). Sem depender do texto de erro do firmware. */
async function gravarCartao(device, employeeNo, cartao) {
  const falha = (msg) => ({ ok: false, error: mascararPin(msg) });
  let antes;
  try {
    antes = await contarCartoes(device, employeeNo);
  } catch (err) {
    return falha(`não foi possível conferir cartões no aparelho: ${(err && err.message) || err}`);
  }
  if (antes === null) {
    if (cartao) return falha('não foi possível conferir cartões no aparelho — nada foi gravado');
    // C2: sem cartão pedido, a consulta que não responde não derruba o PIN. Cartão
    // antigo deste employeeNo (nosso) sai por employeeNo, melhor esforço.
    await lanRequest(device, 'PUT', '/ISAPI/AccessControl/CardInfo/Delete?format=json', {
      json: { CardInfoDelCond: { EmployeeNoList: [{ employeeNo }] } },
    }).catch(() => undefined);
    return { ok: true };
  }
  if (antes > 0) {
    try {
      await lanRequest(device, 'PUT', '/ISAPI/AccessControl/CardInfo/Delete?format=json', {
        json: { CardInfoDelCond: { EmployeeNoList: [{ employeeNo }] } },
      });
      antes = await contarCartoes(device, employeeNo);
    } catch (err) {
      return falha(`cartão antigo não removido: ${(err && err.message) || err}`);
    }
    if (antes !== 0) return falha('cartão antigo não removido do aparelho');
  }
  if (!cartao) return { ok: true };
  const body = { CardInfo: { employeeNo, cardNo: String(cartao), cardType: 'normalCard' } };
  let c = await lanRequest(device, 'POST', '/ISAPI/AccessControl/CardInfo/Record?format=json', { json: body });
  if (gravacaoFalhou(c)) {
    c = await lanRequest(device, 'PUT', '/ISAPI/AccessControl/CardInfo/Modify?format=json', { json: body });
  }
  if (gravacaoFalhou(c)) {
    // C2: os antigos já saíram (conferido acima); só o cartão NOVO foi recusado.
    // Usuário, senha e rosto ficam — o QR deste portão fica de fora.
    return { ok: true, cartao: 'nao_gravado' };
  }
  return { ok: true, cartao: 'gravado' };
}

/** ISAPI: cria/atualiza o usuário e sobe o rosto. employeeNo = externalId. */
async function hikvisionEnroll(device, cmd) {
  // Sem identificador, `String(undefined)` cadastrava o employeeNo "undefined".
  const employeeNo = idDoCadastro(cmd);
  if (!employeeNo) {
    return { ok: false, error: 'cadastro sem externalId/faceId — comando recusado, nada foi enviado ao aparelho' };
  }
  const cred = cmd.credencial && typeof cmd.credencial === 'object' ? cmd.credencial : null;
  // ID novo (PIN): nunca sobrescreve um usuário que já esteja no aparelho.
  if (cred && cred.nova === true) {
    const existe = await usuarioExiste(device, employeeNo);
    if (existe === true) return { ...CONFLITO };
    if (existe === null) return { ok: false, error: 'não foi possível conferir o ID no aparelho — nada foi gravado' };
  }
  const nome = cmd.nome || employeeNo;
  // Hikvision quer ISO 8601 local; default permanente. Converte "YYYY-MM-DD HH:MM:SS" -> "YYYY-MM-DDTHH:MM:SS".
  const toIso = (s, fb) => (s ? s.replace(' ', 'T') : fb);
  const beginTime = toIso(cmd.validFrom, '2000-01-01T00:00:00');
  const endTime = toIso(cmd.validTo, '2037-12-31T23:59:59');

  const usuario = {
    employeeNo,
    name: nome,
    userType: 'normal',
    Valid: { enable: true, beginTime, endTime, timeType: 'local' },
    doorRight: '1',
    RightPlan: [{ doorNo: 1, planTemplateNo: '1' }],
  };
  if (cred && cred.senha) {
    usuario.password = String(cred.senha);
    usuario.userVerifyMode = 'cardOrfaceOrPw';
    // userTimes > 0 limita; 0/ausente = sem limite (campo omitido). O mesmo userTimes do rosto vale para a senha.
    if (typeof cmd.userTimes === 'number' && cmd.userTimes > 0) {
      usuario.maxOpenDoorTime = cmd.userTimes;
    }
  }
  const userBody = { UserInfo: [usuario] };
  // Cria; se já existir, o aparelho devolve erro → cai para Modify
  // (exceto cadastro novo: aí o erro é conflito, nunca sobrescreve).
  let u;
  try {
    u = await lanRequest(
      device,
      'POST',
      '/ISAPI/AccessControl/UserInfo/Record?format=json',
      { json: userBody },
    );
  } catch (err) {
    // I1: o ID estava confirmado livre (nova=true) e a resposta do próprio Record se
    // perdeu — o aparelho pode ter gravado. O employeeNo só pode ser o nosso: sai
    // (melhor esforço) e a falha volta sem conflito, para o reenvio não achar "alheio".
    if (!(cred && cred.nova === true)) throw err;
    await removerUsuario(device, { faceId: employeeNo }).catch(() => undefined);
    return { ok: false, error: mascararPin(`falha ao gravar o usuário: ${(err && err.message) || err}`).slice(0, 160) };
  }
  const recusou = gravacaoFalhou(u);
  if (recusou && cred && cred.nova === true) {
    if (/exist|already|duplicate/i.test(String(u.raw || ''))) return { ...CONFLITO };
    return { ok: false, statusCode: u.status, error: `usuário: ${mascararPin(String(u.raw || '').slice(0, 120))}` };
  }
  if (recusou) {
    u = await lanRequest(
      device,
      'PUT',
      '/ISAPI/AccessControl/UserInfo/Modify?format=json',
      { json: userBody },
    );
  }
  if (!(u.status >= 200 && u.status < 300)) {
    return { ok: false, statusCode: u.status, error: `usuário: ${mascararPin(String(u.raw || '').slice(0, 120))}` };
  }

  // Record aceito NESTA chamada = o ID estava livre = usuário é nosso. Se um
  // passo seguinte falhar, ele não pode ficar no aparelho com a senha ativa
  // (e a nova tentativa acharia o ID e daria conflito com o nosso próprio).
  const criadoAgora = !recusou && !!cred;
  let r;
  try {
    r = await completarCadastro(device, cmd, employeeNo, cred);
  } catch (err) {
    r = { ok: false, error: mascararPin(`cadastro interrompido: ${(err && err.message) || err}`) };
  }
  if (!r.ok && criadoAgora) {
    await removerUsuario(device, { faceId: employeeNo }).catch(() => undefined);
    // O usuário saiu do aparelho: o chamador não pode guardar vínculo com ele.
    const { faceId: _apagado, ...semVinculo } = r;
    return semVinculo;
  }
  return r;
}

/** Passos depois do usuário gravado: cartão e rosto. */
async function completarCadastro(device, cmd, employeeNo, cred) {
  let cartao;
  if (cred) {
    const c = await gravarCartao(device, employeeNo, cred.cartao);
    if (!c.ok) return c;
    cartao = c.cartao;
  }

  if (cmd.fotoBase64) {
    const jpeg = Buffer.from(cmd.fotoBase64, 'base64');
    const mp = buildMultipart([
      { name: 'FaceDataRecord', json: { faceLibType: 'blackFD', FDID: '1', FPID: employeeNo } },
      { name: 'img', jpeg, filename: 'face.jpg' },
    ]);
    const f = await lanRequest(
      device,
      'POST',
      '/ISAPI/Intelligent/FDLib/FaceDataRecord?format=json',
      { binary: mp.body, headers: { 'Content-Type': mp.contentType } },
    );
    if (!(f.status >= 200 && f.status < 300) || /error|fail/i.test(String(f.raw || ''))) {
      return { ok: false, statusCode: f.status, error: `rosto recusado: ${mascararPin(String(f.raw || '').slice(0, 120))}`, faceId: employeeNo };
    }
  }
  return cartao ? { ok: true, faceId: employeeNo, cartao } : { ok: true, faceId: employeeNo };
}

async function removerUsuario(device, cmd) {
  const employeeNo = String(cmd.faceId);
  // Remove o rosto da FDLib.
  await lanRequest(
    device,
    'PUT',
    '/ISAPI/Intelligent/FDLib/FDSetUp?format=json&FDID=1&faceLibType=blackFD',
    { json: { FPID: [{ value: employeeNo }] } },
  ).catch(() => undefined);
  // Remove o cartão explicitamente (não depende de UserInfo/Delete levá-lo).
  await lanRequest(
    device,
    'PUT',
    '/ISAPI/AccessControl/CardInfo/Delete?format=json',
    { json: { CardInfoDelCond: { EmployeeNoList: [{ employeeNo }] } } },
  ).catch(() => undefined);
  // Remove o usuário.
  const res = await lanRequest(
    device,
    'PUT',
    '/ISAPI/AccessControl/UserInfo/Delete?format=json',
    { json: { UserInfoDelCond: { EmployeeNoList: [{ employeeNo }] } } },
  );
  return okFrom(res);
}

/** ISAPI pagina por searchResultPosition; o employeeNo é o nosso external_id
 *  (= face_id gravado no enrollment). */
async function listarUsuarios(device) {
  const ids = [];
  const PAGE = 50;
  let pos = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const resp = await lanRequest(
      device,
      'POST',
      '/ISAPI/AccessControl/UserInfo/Search?format=json',
      {
        json: {
          UserInfoSearchCond: {
            searchID: 'click-list-users',
            searchResultPosition: pos,
            maxResults: PAGE,
          },
        },
      },
    );
    if (!(resp.status >= 200 && resp.status < 300)) {
      return { ok: false, error: `Falha ao listar usuários (HTTP ${resp.status})` };
    }
    const search = (resp.data && resp.data.UserInfoSearch) || {};
    const list = search.UserInfo || [];
    for (const u of list) {
      if (u.employeeNo && NOSSO_EXTERNAL_ID.test(String(u.employeeNo))) {
        ids.push(String(u.employeeNo));
      }
    }
    // Pagina sobre TODOS os usuários (inclusive os que filtramos), senão a
    // varredura pararia cedo e deixaria fantasmas nas páginas seguintes.
    pos += list.length;
    // "MORE" indica que ainda há páginas; qualquer outro status encerra.
    if (list.length === 0 || search.responseStatusStrg !== 'MORE') break;
  }
  return { ok: true, userIds: ids };
}

/** Sem lote equivalente ao RPC2 da Dahua: cai para remoção individual (ver
 *  `removerUsuariosPorLoop` em comum/fantasmas.js). */
async function removerUsuarios(device, cmd) {
  return removerUsuariosPorLoop(cmd, (faceId) => removerUsuario(device, { faceId }));
}

// ---------- Contrato: escutar (alertStream de eventos de acesso) ----------

/**
 * Abre o stream e mantém reconectando enquanto ninguém chamar `parar()`. O
 * aparelho pode fechar a conexão periodicamente — não é erro; por isso o
 * loop reabre sempre (com uma pausa curta) até ser parado.
 */
function escutar(device, aoEvento, opcoes = {}) {
  const aoConectarDeQuemChama = opcoes.aoConectar;
  let parado = false;
  // Aparelho fora do ar = uma tentativa a cada 5 s: loga a queda UMA vez e a
  // recuperação UMA vez (ver comum/queda.js), não a mesma linha para sempre.
  const aviso = criarAvisoDeQueda();
  const aoConectar = () => {
    aviso.voltou(`[agente] ${device.nome}: stream Hikvision restabelecido`);
    if (aoConectarDeQuemChama) aoConectarDeQuemChama();
  };
  // Conexão em curso, para `parar()` poder encerrá-la.
  const controle = { req: null };
  (async () => {
    while (!parado) {
      try {
        await hikvisionAlertOnce(device, aoEvento, aoConectar, controle);
      } catch (err) {
        if (!parado) {
          aviso.caiu(
            `[agente] ${device.nome}: stream Hikvision caiu (${err.message || err}); ` +
              `tentando reabrir a cada 5s (novo aviso só quando voltar)`,
          );
        }
      }
      if (parado) break;
      await sleep(5000);
    }
  })();
  return () => {
    parado = true;
    // Encerra a conexão em curso: sem isso o stream antigo seguia aberto até
    // o APARELHO fechar — ao recriar o ouvinte (IP/senha trocados no portal)
    // ficavam dois streams no mesmo terminal por um tempo.
    try {
      controle.req?.destroy();
    } catch {
      /* já tinha fechado */
    }
  };
}

/** Abre UMA conexão alertStream (Digest) e processa enquanto o aparelho mantém.
 *  `aoConectar`, se passado, é chamado uma única vez no primeiro byte.
 *  `controle.req` aponta para a requisição em curso. */
function hikvisionAlertOnce(device, aoEvento, aoConectar, controle = {}) {
  return new Promise((resolve, reject) => {
    const user = device.api_user || 'admin';
    const pass = device.api_password || 'admin';
    const path = '/ISAPI/Event/notification/alertStream';
    const challenge = http.request(
      { host: device.ip, port: device.porta, path, method: 'GET' },
      (cres) => {
        cres.resume();
        if (cres.statusCode !== 401) return reject(new Error(`desafio inesperado: HTTP ${cres.statusCode}`));
        const wa = cres.headers['www-authenticate'] || '';
        if (!/digest/i.test(wa)) return reject(new Error('aparelho não pediu Digest'));
        const auth = buildDigestHeader(user, pass, 'GET', path, wa);
        const stream = http.request(
          { host: device.ip, port: device.porta, path, method: 'GET', headers: { Authorization: auth } },
          (sres) => {
            if (sres.statusCode !== 200) { sres.resume(); return reject(new Error(`alertStream HTTP ${sres.statusCode}`)); }
            let buf = '';
            let aoConectarDisparado = false;
            sres.setEncoding('utf8');
            sres.on('data', (chunk) => {
              if (!aoConectarDisparado && aoConectar) {
                aoConectarDisparado = true;
                aoConectar();
              }
              buf += chunk;
              buf = consumeHikvisionEvents(buf, aoEvento);
              if (buf.length > 1_000_000) buf = buf.slice(-100_000);
            });
            sres.on('end', resolve);
            sres.on('error', reject);
            // Fechou sem `end` nem `error` (ex.: `parar()` destruiu a
            // requisição): sem isto a Promise nunca resolvia. Depois de
            // `end`/`error` este reject não tem efeito.
            sres.on('close', () => reject(new Error('conexão do stream fechada')));
          },
        );
        controle.req = stream;
        stream.on('error', reject);
        stream.setTimeout(0);
        stream.end();
      },
    );
    controle.req = challenge;
    challenge.on('error', reject);
    challenge.setTimeout(lanTimeoutMs, () => challenge.destroy(new Error('timeout no desafio')));
    challenge.end();
  });
}

/**
 * Extrai eventos AccessControllerEvent completos do buffer e os normaliza para o
 * formato que `aoEvento` espera ({ UserID, Similarity }). Hikvision usa
 * employeeNoString (= nosso external_id) e currentVerifyMode/faceRect.
 *
 * Emite assim que o evento está COMPLETO, sem esperar o boundary que fecha a
 * parte — esse boundary só chega junto com o evento SEGUINTE, então quem
 * esperasse por ele só encaminharia o acesso quando a próxima pessoa passasse
 * (e ainda o carimbaria com a hora errada). Mesmo cuidado em
 * dahua-facial.js/consumeDahuaEvents.
 */
function consumeHikvisionEvents(buf, onData) {
  let restante = buf;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const fim = fimDoEventoHikvision(restante);
    if (fim < 0) break;
    const bloco = restante.slice(0, fim);
    restante = restante.slice(fim);
    const dados = parseEventoHikvision(bloco);
    // Tratamos "tem employeeNo" como reconhecido. Sem employeeNo = ignora.
    if (dados) onData(dados);
  }
  return restante;
}

/**
 * Índice onde termina o PRIMEIRO evento completo do buffer, ou -1 se ainda não
 * chegou inteiro. Aceita as duas formas do corpo: XML (fecha em
 * `</EventNotificationAlert>`) e JSON (fecha ao balancear as chaves).
 */
function fimDoEventoHikvision(buf) {
  const TAG_FIM = '</EventNotificationAlert>';
  const iXml = buf.indexOf(TAG_FIM);
  const iJson = buf.indexOf('{');
  if (iXml >= 0 && (iJson < 0 || iXml < iJson)) return iXml + TAG_FIM.length;
  if (iJson < 0) return -1;
  return fimDoObjetoJson(buf, iJson);
}

/** Fim do objeto JSON iniciado em `inicio` (respeita chaves dentro de string). */
function fimDoObjetoJson(buf, inicio) {
  let profundidade = 0;
  let emString = false;
  let escapado = false;
  for (let i = inicio; i < buf.length; i++) {
    const c = buf[i];
    if (emString) {
      if (escapado) escapado = false;
      else if (c === '\\') escapado = true;
      else if (c === '"') emString = false;
      continue;
    }
    if (c === '"') emString = true;
    else if (c === '{') profundidade++;
    else if (c === '}' && --profundidade === 0) return i + 1;
  }
  return -1;
}

/**
 * Como a pessoa passou, pelo MINOR do evento de controle de acesso (major 5 =
 * MAJOR_EVENT; no stream o minor chega como `subEventType`, no AcsEvent como
 * `minor`). O `currentVerifyMode` NÃO serve: é o modo configurado (o driver
 * grava 'cardOrfaceOrPw'), igual para rosto, senha e cartão.
 *
 * Fonte dos códigos: HCNetSDK.h/HCNetSDK.java do demo oficial do SDK de acesso
 * da Hikvision (tabela "Access control event minor types", MAJOR_EVENT 0x5),
 * reproduzida em https://blog.terrynow.com/2021/07/18/java-hikvision-face-recognition-entrance-guard-sdk-based-on-user-example/ :
 *   0x01 MINOR_LEGAL_CARD_PASS                 cartão válido      → 'cartao'
 *   0x4b MINOR_FACE_VERIFY_PASS                rosto              → 'face'
 *   0x4d MINOR_EMPLOYEENO_AND_FACE_VERIFY_PASS ID + rosto         → 'face'
 *   0x65 MINOR_EMPLOYEENO_AND_PW_PASS          ID + senha (PIN)   → 'senha'
 * Os compostos (cartão + senha 0x02, rosto + senha 0x39...) e qualquer outro
 * ficam sem `metodo` — nunca 'face' por palpite (a nuvem trata a ausência
 * como hoje). Conferir na bancada com o terminal real.
 */
const METODO_POR_MINOR = Object.freeze({ 1: 'cartao', 75: 'face', 77: 'face', 101: 'senha' });

function metodoDoMinor(major, minor) {
  if (major != null && major !== '' && Number(major) !== 5) return undefined;
  if (minor == null || minor === '') return undefined;
  return METODO_POR_MINOR[Number(minor)];
}

/** `{ metodo }` só quando o minor é reconhecido. */
function comMetodo(major, minor) {
  const metodo = metodoDoMinor(major, minor);
  return metodo ? { metodo } : {};
}

/** Bloco cru da stream → { UserID, Similarity, metodo }, ou null se não der acesso. */
function parseEventoHikvision(bloco) {
  if (!bloco.includes('AccessControllerEvent')) return null;
  const iJson = bloco.indexOf('{');
  if (iJson >= 0) {
    try {
      const ev = JSON.parse(bloco.slice(iJson)).AccessControllerEvent || {};
      const emp = ev.employeeNoString ?? ev.employeeNo;
      if (!emp) return null;
      return {
        UserID: String(emp),
        Similarity: ev.similarity ?? 90,
        ...comMetodo(ev.majorEventType ?? ev.major, ev.subEventType ?? ev.minor),
      };
    } catch {
      return null; // parcial/inválido
    }
  }
  const tag = (nome) => {
    const m = bloco.match(new RegExp(`<${nome}>([^<]*)</${nome}>`, 'i'));
    return m ? m[1].trim() : '';
  };
  const emp = tag('employeeNoString') || tag('employeeNo');
  if (!emp) return null;
  const similaridade = Number(tag('similarity'));
  return {
    UserID: emp,
    Similarity: Number.isFinite(similaridade) && similaridade > 0 ? similaridade : 90,
    ...comMetodo(tag('majorEventType') || tag('major'), tag('subEventType') || tag('minor')),
  };
}

// ---------- Contrato: buscarDesde (replay do log interno) ----------
//
// Diferente de posição/paginação, o ISAPI EXIGE uma janela de tempo
// (startTime/endTime) em AcsEvent — sem ela devolve os eventos MAIS ANTIGOS
// do aparelho, que num terminal em uso já estão muito abaixo da marca
// d'água (nunca chegaria evento). HIK_REPLAY_WINDOW_MS cobre uma queda longa
// de internet sem trazer o histórico inteiro do aparelho.
const HIK_REPLAY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Não fala com a nuvem: só lê o log de acesso (AcsEvent) e devolve os
 * eventos válidos desde `marca` (serialNo), mais a nova marca-d'água
 * candidata (maior serialNo lido). Quem chama decide até onde persistir a
 * marca — mesmo contrato do driver Dahua/Intelbras (ver comentário em
 * dahua-facial.js `buscarDesde`).
 *
 * `marca === undefined` (device nunca visto): devolve `eventos: []` — a
 * primeira leitura só ESTABELECE a marca d'água.
 *
 * `logVazio: true` distingue "aparelho sem NENHUM registro na janela" de "há
 * registros, mas nenhum novo além de `marca`".
 */
async function buscarDesde(device, marca) {
  const agora = agoraDaNuvem();
  const desde = new Date(agora.getTime() - HIK_REPLAY_WINDOW_MS);
  const res = await lanRequest(
    device,
    'POST',
    '/ISAPI/AccessControl/AcsEvent?format=json',
    {
      json: {
        AcsEventCond: {
          searchID: 'agent-offline-sync',
          searchResultPosition: 0,
          maxResults: 50,
          major: 0,
          minor: 0,
          startTime: hikIsoComOffset(desde),
          endTime: hikIsoComOffset(agora),
        },
      },
    },
  );
  const infoList = res.data && res.data.AcsEvent && res.data.AcsEvent.InfoList;
  if (!Array.isArray(infoList) || infoList.length === 0) {
    return { eventos: [], novaMarca: marca, logVazio: true };
  }

  infoList.sort((a, b) => (a.serialNo || 0) - (b.serialNo || 0));
  const maxSerial = Math.max(...infoList.map((l) => l.serialNo || 0));
  if (marca === undefined || maxSerial <= marca) {
    return { eventos: [], novaMarca: maxSerial };
  }

  const eventos = infoList
    .filter((l) => (l.serialNo || 0) > marca && l.employeeNoString)
    .map((l) => ({
      UserID: l.employeeNoString,
      Similarity: 100,
      ...comMetodo(l.major, l.minor),
      timestamp: l.time,
      _marca: l.serialNo || 0,
    }));
  return { eventos, novaMarca: maxSerial };
}

/** Terminal Hikvision: só PIN (sem par ID+senha) e não lê QR. */
const capacidades = { senha: 'so_pin', qr: false };

module.exports = {
  id: 'hikvision-facial',
  capacidades,
  consumeHikvisionEvents,
  configurar,
  testar,
  executar,
  escutar,
  buscarDesde,
};
