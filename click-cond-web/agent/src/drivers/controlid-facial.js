'use strict';

/**
 * agent/src/drivers/controlid-facial.js — Driver Control iD (linha de
 * acesso via .fcgi com sessão).
 *
 * Expõe o contrato de driver da spec (todos opcionais exceto `id`):
 *   id, testar(device), executar(device, cmd),
 *   escutar(device, aoEvento, opcoes?), buscarDesde(device, marca).
 * (`acertarRelogio` não existe para esta marca — sem CGI de hora usado hoje;
 * o campo fica ausente e quem orquestra já lida com isso via optional
 * chaining.)
 *
 * Diferente de Dahua/Hikvision, o aparelho NÃO expõe stream de eventos: o
 * caminho nativo é ele fazer PUSH para a nuvem (Monitor/object_changes), que
 * exige internet configurada no terminal — nem sempre presente na
 * instalação. Por isso `escutar` faz POLLING no access_logs, reusando a
 * MESMA marca d'água (deviceBaselines) usada pelo replay offline
 * (`buscarDesde`): nenhum acesso é enviado duas vezes por essa via, e se o
 * push nativo já tiver entregue o evento, a dedup da nuvem descarta.
 *
 * `escutar`'s `opcoes.aoConectar` (extensão do contrato — ver comentário
 * completo em dahua-facial.js): sem stream persistente, não existe
 * "conexão" no sentido Dahua/Hikvision. Aqui chamamos `aoConectar` no
 * primeiro POLL bem-sucedido que vem DEPOIS de um poll que falhou — é o
 * equivalente de "reconectou" para quem só faz requisições avulsas contra o
 * aparelho.
 */

const {
  lanRequest: lanRequestComTimeout,
  okFrom,
  sleep,
} = require('../lib/http');
const { deviceBaselines, setBaseline } = require('../core/estado');
const { prazoParaAbrir } = require('../core/despacho');
const suporte = require('./comum/suporte-aparelho');
const { formatarHoraSP } = require('../lib/relogio-sp');
const { agoraDaNuvem } = require('../core/nuvem');
const { NOSSO_EXTERNAL_ID, removerUsuariosPorLoop } = require('./comum/fantasmas');
const { criarAvisoDeQueda } = require('./comum/queda');
const { idDoCadastro } = require('./comum/cadastro');
const { mascararTexto } = require('../lib/mascara-credencial');

// lib/http.js não conhece o timeout da LAN — é config injetada por quem monta
// o agente (index.js lê LAN_TIMEOUT_MS do .env e chama configurar() cedo no
// boot). Mesmo padrão dos demais drivers.
let lanTimeoutMs = 8000;
function configurar({ lanTimeoutMs: t } = {}) {
  if (t) lanTimeoutMs = t;
}
function lanRequest(device, method, pathname, opts) {
  return lanRequestComTimeout(device, method, pathname, opts, lanTimeoutMs);
}

// ---------- Login ----------

async function controlIdLogin(device) {
  const res = await lanRequest(device, 'POST', '/login.fcgi', {
    json: {
      login: device.api_user || 'admin',
      password: device.api_password || 'admin',
    },
  });
  const session = res.data && res.data.session;
  if (!session) {
    const e = new Error('Control iD: login não retornou session');
    e.statusCode = res.status;
    throw e;
  }
  return String(session);
}

// ---------- Contrato: testar ----------

async function testar(device) {
  await controlIdLogin(device); // login OK prova conectividade
  return { ok: true };
}

// ---------- Contrato: executar ----------

async function executar(device, cmd) {
  // Escrita nossa no aparelho: o mapa id interno -> matrícula pode ter mudado.
  if (['enroll', 'update', 'remove', 'remove_users'].includes(cmd.type)) {
    limparMatriculas(device);
    try {
      return await executarComando(device, cmd);
    } finally {
      limparMatriculas(device);
    }
  }
  return executarComando(device, cmd);
}

async function executarComando(device, cmd) {
  switch (cmd.type) {
    case 'ping':
      return testar(device);
    case 'open_door':
      return abrirPorta(device, cmd);
    case 'enroll':
    case 'update':
      return comCredencial(device, cmd);
    case 'remove':
      return removerUsuario(device, cmd);
    case 'snapshot':
      // Sem câmera acessível por este protocolo (mesmo comportamento de
      // antes, quando caía no fallback genérico de doSnapshot em index.js).
      return { ok: false, error: `Captura por câmera não suportada para ${device.fabricante}.` };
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
// POST /system_information.fcgi, /set_system_time.fcgi e /reboot.fcgi (sessão
// na query). Nomes dos campos e payloads: validado só na documentação (falta
// bancada). Campo ausente → null, nunca erro.

/** Hora do aparelho em segundos desde 1970 (número) ou texto de data → Date, ou null. */
function horaDaInformacao(v) {
  if (v === undefined || v === null || v === '') return null;
  const d = typeof v === 'number' || /^\d+$/.test(String(v)) ? new Date(Number(v) * 1000) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}

async function lerInformacaoDoSistema(device, session) {
  const res = await lanRequest(device, 'POST', `/system_information.fcgi?session=${session}`, { json: {} });
  return { res, dados: res.data && typeof res.data === 'object' ? res.data : {} };
}

async function infoDoAparelho(device) {
  return suporte.comFalha('info do aparelho', async () => {
    const session = await controlIdLogin(device);
    const { res, dados } = await lerInformacaoDoSistema(device, session);
    if (!suporte.ok2xx(res)) return suporte.falhaDe(res, 'info do aparelho');
    const rede = dados.network && typeof dados.network === 'object' ? dados.network : {};
    return suporte.montarInfo({
      modelo: dados.device_name || dados.model || dados.product,
      firmware: dados.version || dados.firmware_version || dados.firmware,
      numero_serie: dados.serial || dados.serial_number || rede.serial,
      horaAparelho: horaDaInformacao(dados.time),
    });
  });
}

async function acertarRelogioPeloSuporte(device) {
  return suporte.comFalha('acertar relógio', async () => {
    const session = await controlIdLogin(device);
    let antes = null;
    try {
      const { res, dados } = await lerInformacaoDoSistema(device, session);
      if (suporte.ok2xx(res)) antes = suporte.desvioContraNuvem(horaDaInformacao(dados.time));
    } catch {
      /* só telemetria: o acerto segue */
    }
    const agora = agoraDaNuvem();
    const [data, hora] = formatarHoraSP(agora).split(' ');
    const [year, month, day] = data.split('-').map(Number);
    const [hour, minute, second] = hora.split(':').map(Number);
    const res = await lanRequest(device, 'POST', `/set_system_time.fcgi?session=${session}`, {
      json: { day, month, year, hour, minute, second },
    });
    if (!suporte.ok2xx(res)) return suporte.falhaDe(res, 'o aparelho recusou acertar o relógio');
    return suporte.resultadoRelogio(agora, antes);
  });
}

async function reiniciarAparelho(device) {
  return suporte.comFalha('reiniciar', async () => {
    const session = await controlIdLogin(device);
    const res = await lanRequest(device, 'POST', `/reboot.fcgi?session=${session}`, { json: {} });
    if (!suporte.ok2xx(res)) return suporte.falhaDe(res, 'o aparelho recusou reiniciar');
    return suporte.resultadoReiniciar();
  });
}

/**
 * VALIDADO: usa /execute_actions.fcgi com action "door". O login pode levar
 * segundos: o prazo do comando é conferido DEPOIS dele, logo antes de acionar
 * a porta (ver `prazoParaAbrir` em core/despacho.js).
 */
async function abrirPorta(device, cmd) {
  const session = await controlIdLogin(device);
  const { expirado, timeout } = prazoParaAbrir(cmd, lanTimeoutMs);
  if (expirado) return expirado;
  const res = await lanRequest(
    device,
    'POST',
    `/execute_actions.fcgi?session=${session}`,
    { json: { actions: [{ action: 'door', parameters: 'door=1' }] }, timeout },
  );
  return okFrom(res);
}

/**
 * Validade do usuário no aparelho (A2, auditoria 11/12): campos
 * `begin_time`/`end_time` do objeto `users` (doc oficial "Lista de objetos"
 * da Access API: Unix timestamp; 0 = aquele lado não é conferido). Sem isso
 * o visitante ficava no Control iD como morador: se a remoção não chegasse,
 * o aparelho abria para sempre. Dahua grava ValidFrom/ValidTo e Hikvision
 * Valid.beginTime/endTime a partir dos mesmos campos.
 *
 * `validFrom`/`validTo` chegam como "AAAA-MM-DD HH:MM:SS" no horário de
 * Brasília (o mesmo texto que a Dahua recebe). Ausentes (morador,
 * funcionário) = 0, permanente, como o 2037 dos outros drivers. Presente mas
 * ilegível é recusa: gravar 0 tornaria permanente quem deveria expirar.
 */
function epochDeBrasilia(texto) {
  if (texto == null || texto === '') return 0;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?$/.exec(String(texto).trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}T${m[2]}${m[3] || ':00'}-03:00`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

function validadeDoComando(cmd) {
  const begin_time = epochDeBrasilia(cmd && cmd.validFrom);
  const end_time = epochDeBrasilia(cmd && cmd.validTo);
  if (begin_time === null || end_time === null) {
    return {
      erro: {
        ok: false,
        error: `Control iD: validade ilegível (validFrom=${JSON.stringify(cmd.validFrom)}, validTo=${JSON.stringify(cmd.validTo)}) — nada foi enviado ao aparelho`,
      },
    };
  }
  return { begin_time, end_time };
}

/** O comando trouxe validade? (update sem ela não mexe na que já está gravada) */
function trouxeValidade(cmd) {
  const tem = (v) => v != null && v !== '';
  return !!cmd && (tem(cmd.validFrom) || tem(cmd.validTo));
}

// ---------- Credencial (PIN/cartão do visitante) ----------

const PIN_6 = /^[1-9]\d{5}$/;

/** Enroll/update, com a credencial (senha/cartão) quando o comando traz. Os
 *  valores NUNCA vão a log nem a mensagem de erro. */
async function comCredencial(device, cmd) {
  const cred = cmd.credencial;
  // ctx.criado = id do usuário que ESTA chamada criou (prova que a matrícula
  // estava livre, logo ele é nosso).
  const ctx = { criado: null };
  const cmdCtx = { ...cmd, _ctx: ctx };
  const base = () => (cmd.type === 'update' ? controlIdUpdate(device, cmdCtx) : controlIdCreate(device, cmdCtx));
  if (!cred) return base();
  // Falha depois de criar o usuário: apaga o que criamos (sem faceId) para a
  // nova tentativa não esbarrar em conflito com o nosso próprio usuário.
  const desfazer = async (falha) => {
    if (ctx.criado === null) return falha;
    try {
      await destruirPorId(device, await controlIdLogin(device), ctx.criado);
    } catch {
      /* melhor esforço */
    }
    const { faceId, ...semId } = falha;
    return semId;
  };
  if (!PIN_6.test(String(cred.senha ?? ''))) {
    return { ok: false, error: 'Control iD: credencial com senha inválida (esperado PIN de 6 dígitos) — nada foi enviado ao aparelho' };
  }
  let cartao = null;
  if (cred.cartao != null && String(cred.cartao) !== '') {
    cartao = /^\d+$/.test(String(cred.cartao)) ? Number(cred.cartao) : NaN;
    if (!Number.isSafeInteger(cartao)) {
      return { ok: false, error: 'Control iD: credencial com cartão inválido — nada foi enviado ao aparelho' };
    }
  }
  let matriculaLivre = null;
  if (cred.nova === true) {
    // Ruling 4: ID que já existe no aparelho (cadastro manual?) nunca é tocado.
    const registration = matriculaDoComando(cmd);
    if (registration !== null) {
      const session = await controlIdLogin(device);
      if ((await idsPorMatricula(device, session, registration)).length > 0) {
        return { ok: false, conflito: true, error: 'id ja existe no aparelho' };
      }
      matriculaLivre = registration;
    }
  }
  let r;
  try {
    r = await base();
  } catch (err) {
    // I1: a matrícula estava confirmada livre e a chamada caiu (timeout/ECONNRESET) —
    // o aparelho pode ter criado o usuário. Quem tiver essa matrícula agora só pode
    // ser o nosso: sai (melhor esforço) e a falha volta SEM conflito, para o reenvio
    // com nova=true não achar um "ID alheio".
    if (matriculaLivre === null) throw err;
    try {
      const session = await controlIdLogin(device);
      const ids = ctx.criado !== null ? [ctx.criado] : await idsPorMatricula(device, session, matriculaLivre);
      for (const id of ids) await destruirPorId(device, session, id);
    } catch {
      /* melhor esforço */
    }
    return { ok: false, error: mascararTexto(`Control iD: falha ao gravar o usuário: ${(err && err.message) || err}`).slice(0, 160) };
  }
  if (!r.ok) return desfazer(r);
  if (r.faceId == null) return r;
  const userId = idInterno(r.faceId);
  if (userId === null) return r;
  const session = await controlIdLogin(device);
  const falha = await gravarCredenciais(device, session, userId, String(cred.senha), cartao);
  if (!falha) return cartao !== null ? { ...r, cartao: 'gravado' } : r;
  // C2: só o cartão NOVO foi recusado (pins e cards antigos já conferidos): usuário,
  // senha e rosto ficam — o QR deste portão fica de fora.
  if (falha.cartaoRecusado) return { ...r, cartao: 'nao_gravado' };
  return ctx.criado !== null ? desfazer(falha) : { ...falha, faceId: String(userId) };
}

/** Recria pins/cards do usuário: apaga os que ele tem e cria os do comando. */
async function gravarCredenciais(device, session, userId, senha, cartao) {
  const chamar = (caminho, json) => lanRequest(device, 'POST', `${caminho}?session=${session}`, { json });
  const passos = [
    ['destroy_objects pins', '/destroy_objects.fcgi', { object: 'pins', where: { pins: { user_id: userId } } }],
    ['destroy_objects cards', '/destroy_objects.fcgi', { object: 'cards', where: { cards: { user_id: userId } } }],
    ['create_objects pins', '/create_objects.fcgi', { object: 'pins', values: [{ value: senha, user_id: userId }] }],
  ];
  if (cartao !== null) {
    passos.push(['create_objects cards', '/create_objects.fcgi', { object: 'cards', values: [{ value: cartao, user_id: userId }] }]);
  }
  const destroys = passos.slice(0, 2);
  for (const [nome, caminho, json] of destroys) {
    const falha = recusa(nome, await chamar(caminho, json));
    if (falha) return falha;
  }
  // Fail-closed: só cria se pins e cards do usuário realmente sumiram (um card
  // antigo de visita anterior continuaria abrindo).
  for (const objeto of ['pins', 'cards']) {
    const res = await chamar('/load_objects.fcgi', { object: objeto, where: { [objeto]: { user_id: userId } } });
    const falha = recusa(`load_objects ${objeto}`, res);
    if (falha) return falha;
    const restantes = ((res.data && res.data[objeto]) || []).filter((o) => Number(o && o.user_id) === userId);
    if (restantes.length > 0) {
      return { ok: false, error: `Control iD: ${objeto} antigos do usuário continuam no aparelho — credencial nova não gravada` };
    }
  }
  for (const [nome, caminho, json] of passos.slice(2)) {
    const falha = recusa(nome, await chamar(caminho, json));
    if (falha) return nome === 'create_objects cards' ? { ...falha, cartaoRecusado: true } : falha;
  }
  return null;
}

/**
 * Cadastro de pessoa nova. Devolve o user_id INTERNO do aparelho como
 * faceId: é por ele que o webhook resolve a pessoa (o push só manda
 * user_id). VALIDADO contra a doc oficial da API Linha de Acesso.
 */
async function controlIdCreate(device, cmd) {
  // Sem identificador, `String(undefined)` criava a matrícula "undefined".
  const registration = idDoCadastro(cmd);
  if (!registration) {
    return { ok: false, error: 'cadastro sem externalId/faceId — comando recusado, nada foi enviado ao aparelho' };
  }
  const validade = validadeDoComando(cmd);
  if (validade.erro) return validade.erro;
  const session = await controlIdLogin(device);
  const created = await lanRequest(
    device,
    'POST',
    `/create_objects.fcgi?session=${session}`,
    {
      json: {
        object: 'users',
        values: [
          {
            name: cmd.nome || registration,
            registration,
            begin_time: validade.begin_time,
            end_time: validade.end_time,
          },
        ],
      },
    },
  );
  const recusaCreate = recusa('create_objects', created);
  if (recusaCreate) return recusaCreate;
  const userId = created.data && created.data.ids && created.data.ids[0];
  if (userId == null)
    return { ok: false, statusCode: created.status, error: 'Control iD: create_objects não retornou id' };
  if (cmd._ctx) cmd._ctx.criado = idInterno(userId);
  if (cmd.fotoBase64) {
    const recusaFoto = recusa('user_set_image', await enviarFoto(device, session, userId, cmd.fotoBase64));
    // O usuário JÁ existe no aparelho (sem rosto): o id volta junto.
    if (recusaFoto) return { ...recusaFoto, faceId: String(userId) };
  }
  return { ok: true, faceId: String(userId) };
}

/**
 * Matrícula (`registration`) que identifica a pessoa em QUALQUER aparelho:
 * o `externalId` que a nuvem manda junto, ou o próprio `faceId` quando ele já
 * tem o nosso formato ("morador_42" — face_id gravado por um Dahua/Hikvision
 * do mesmo condomínio). `null` = só temos o id interno (nuvem antiga).
 *
 * O face_id salvo no banco é UM só por pessoa: no Control iD é o id interno
 * do aparelho que cadastrou primeiro. Num segundo Control iD esse número é de
 * OUTRA pessoa (ou de ninguém) — usá-lo como filtro trocava nome e rosto
 * entre pessoas ou apagava a pessoa errada. A matrícula é a mesma em todos.
 */
const FORMATO_MATRICULA = /^(morador|visitante|pessoa|prestador_servico)_\d+$/;
function matriculaDoComando(cmd) {
  const ext = cmd && cmd.externalId;
  if (typeof ext === 'string' && ext.trim()) return ext.trim();
  const face = cmd && cmd.faceId;
  if (typeof face === 'string' && FORMATO_MATRICULA.test(face.trim())) return face.trim();
  return null;
}

/**
 * Ids internos, NESTE aparelho, dos usuários com a matrícula pedida. Filtra
 * de novo do lado de cá: firmware que ignore o `where` devolveria todos os
 * usuários. Lança se o aparelho recusar a leitura (não dá para decidir nada).
 */
async function idsPorMatricula(device, session, registration) {
  const resp = await lanRequest(
    device,
    'POST',
    `/load_objects.fcgi?session=${session}`,
    { json: { object: 'users', where: { users: { registration } } } },
  );
  if (!(resp.status >= 200 && resp.status < 300)) {
    const e = new Error(`Control iD: load_objects recusado pelo aparelho (HTTP ${resp.status})`);
    e.statusCode = resp.status;
    throw e;
  }
  const users = (resp.data && resp.data.users) || [];
  return users
    .filter((u) => String(u.registration ?? '') === registration)
    .map((u) => idInterno(u.id))
    .filter((id) => id !== null);
}

/**
 * Atualiza nome/foto. Com matrícula, o usuário é procurado por ela NESTE
 * aparelho; se ele não tiver a pessoa (cadastrada por outro aparelho), ela é
 * criada aqui. Sem matrícula (nuvem antiga), segue pelo id interno salvo.
 */
async function controlIdUpdate(device, cmd) {
  const registration = matriculaDoComando(cmd);
  if (registration === null) return atualizarPorId(device, cmd, idInterno(cmd.faceId));
  const session = await controlIdLogin(device);
  const ids = await idsPorMatricula(device, session, registration);
  if (ids.length === 0) return controlIdCreate(device, { ...cmd, externalId: registration });
  return atualizarPorId(device, cmd, ids[0], session);
}

async function atualizarPorId(device, cmd, userId, sessao) {
  if (userId === null) return recusaFaceId(cmd.faceId);
  // Validade nova (visita renovada/encurtada) também precisa chegar ao
  // aparelho. Sem validade no comando, a gravada fica como está: nunca vira
  // "permanente" por omissão.
  const valores = {};
  if (trouxeValidade(cmd)) {
    const validade = validadeDoComando(cmd);
    if (validade.erro) return { ...validade.erro, faceId: String(userId) };
    valores.begin_time = validade.begin_time;
    valores.end_time = validade.end_time;
  }
  if (cmd.nome) valores.name = cmd.nome;
  const session = sessao || (await controlIdLogin(device));
  if (Object.keys(valores).length > 0) {
    const modificado = await lanRequest(
      device,
      'POST',
      `/modify_objects.fcgi?session=${session}`,
      {
        json: {
          object: 'users',
          values: valores,
          where: { users: { id: userId } },
        },
      },
    );
    const recusaNome = recusa('modify_objects', modificado);
    if (recusaNome) return { ...recusaNome, faceId: String(userId) };
  }
  if (cmd.fotoBase64) {
    const recusaFoto = recusa('user_set_image', await enviarFoto(device, session, userId, cmd.fotoBase64));
    if (recusaFoto) return { ...recusaFoto, faceId: String(userId) };
  }
  return { ok: true, faceId: String(userId) };
}

/**
 * Remove a pessoa. Com matrícula, apaga NESTE aparelho os usuários dela
 * (procurados por ela); sem nenhum, não há o que remover. Sem matrícula
 * (nuvem antiga, ou a varredura de fantasmas, que já manda os ids internos
 * DESTE aparelho), segue pelo id interno.
 */
async function removerUsuario(device, cmd) {
  const registration = matriculaDoComando(cmd);
  if (registration === null) return removerPorId(device, cmd.faceId);
  const session = await controlIdLogin(device);
  const ids = await idsPorMatricula(device, session, registration);
  let ultimo = { ok: true };
  for (const userId of ids) {
    ultimo = okFrom(await destruirPorId(device, session, userId));
    if (!ultimo.ok) return ultimo;
  }
  return ultimo;
}

async function removerPorId(device, faceId) {
  const userId = idInterno(faceId);
  if (userId === null) return recusaFaceId(faceId);
  const session = await controlIdLogin(device);
  return okFrom(await destruirPorId(device, session, userId));
}

async function destruirPorId(device, session, userId) {
  // Cascata não verificada: tira pins/cards do usuário antes (melhor esforço;
  // se falhar, o users segue sendo apagado).
  for (const objeto of ['pins', 'cards']) {
    try {
      await lanRequest(device, 'POST', `/destroy_objects.fcgi?session=${session}`, {
        json: { object: objeto, where: { [objeto]: { user_id: userId } } },
      });
    } catch {
      /* melhor esforço */
    }
  }
  return lanRequest(
    device,
    'POST',
    `/destroy_objects.fcgi?session=${session}`,
    { json: { object: 'users', where: { users: { id: userId } } } },
  );
}

function enviarFoto(device, session, userId, fotoBase64) {
  return lanRequest(
    device,
    'POST',
    `/user_set_image.fcgi?session=${session}&user_id=${userId}&match=1&timestamp=${Math.floor(Date.now() / 1000)}`,
    { binary: Buffer.from(fotoBase64, 'base64') },
  );
}

/**
 * `null` se o aparelho aceitou a chamada; senão o resultado `ok:false` com o
 * motivo. Antes o driver ignorava a resposta de user_set_image /
 * modify_objects e devolvia `ok:true` cego — a nuvem marcava "sincronizado"
 * um rosto que o aparelho tinha recusado. Recusa = HTTP fora de 2xx, ou 2xx
 * com `success:false` explícito no corpo (é como o user_set_image avisa que
 * não aceitou a imagem). Só LÊ a resposta: não muda o que é enviado.
 */
function recusa(chamada, res) {
  const corpo = res && res.data && typeof res.data === 'object' ? res.data : null;
  const httpOk = res.status >= 200 && res.status < 300;
  if (httpOk && !(corpo && corpo.success === false)) return null;
  // M6: o corpo cru pode repetir o PIN/número do QR enviado — sai mascarado.
  const detalhe = mascararTexto(String((res && res.raw) || '').replace(/\s+/g, ' ').trim()).slice(0, 120);
  return {
    ok: false,
    statusCode: res.status,
    error: `Control iD: ${chamada} recusado pelo aparelho (HTTP ${res.status})${detalhe ? `: ${detalhe}` : ''}`,
  };
}

/**
 * faceId → id interno numérico do usuário, ou `null` se não for um inteiro
 * não negativo. `Number('morador_42')` é NaN, e NaN vira `null` no JSON: o
 * filtro ia para o aparelho como `where: { users: { id: null } }` — não
 * sabemos o que cada firmware faz com isso (num destroy_objects, o pior caso
 * é apagar mais do que um usuário). Na dúvida, não chama o aparelho.
 */
function idInterno(faceId) {
  if (typeof faceId !== 'string' && typeof faceId !== 'number') return null;
  const s = String(faceId).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function recusaFaceId(faceId) {
  return {
    ok: false,
    error: `Control iD: faceId inválido (${JSON.stringify(faceId) ?? String(faceId)}) — esperado o id numérico do usuário no aparelho; nada foi enviado ao aparelho`,
  };
}

/** O face_id gravado é o id INTERNO do usuário (ver controlIdCreate); quem
 *  identifica os nossos é o campo `registration`, onde gravamos o
 *  external_id no enrollment. */
async function listarUsuarios(device) {
  const session = await controlIdLogin(device);
  const resp = await lanRequest(
    device,
    'POST',
    `/load_objects.fcgi?session=${session}`,
    { json: { object: 'users' } },
  );
  if (!(resp.status >= 200 && resp.status < 300)) {
    return { ok: false, error: `Falha ao listar usuários (HTTP ${resp.status})` };
  }
  const users = (resp.data && resp.data.users) || [];
  return {
    ok: true,
    userIds: users
      .filter((u) => u.id != null && NOSSO_EXTERNAL_ID.test(String(u.registration ?? '')))
      .map((u) => String(u.id)),
  };
}

/** Sem lote equivalente ao RPC2 da Dahua: cai para remoção individual (ver
 *  `removerUsuariosPorLoop` em comum/fantasmas.js). */
async function removerUsuarios(device, cmd) {
  // Os ids vêm do list_users DESTE aparelho: remoção direta pelo id interno.
  return removerUsuariosPorLoop(cmd, (faceId) => removerPorId(device, faceId));
}

// ---------- Log de acessos (access_logs) ----------

/** Busca os 50 access_logs mais recentes (ordem desc) — usado tanto pelo
 *  poller ao vivo (`escutar`) quanto pelo replay offline (`buscarDesde`). */
async function controlIdLoadAccessLogs(device) {
  const session = await controlIdLogin(device);
  const res = await lanRequest(
    device,
    'POST',
    `/load_objects.fcgi?session=${session}`,
    { json: { object: 'access_logs', order: ['id', 'desc'], limit: 50 } },
  );
  return (res.data && res.data.access_logs) || [];
}

/**
 * Lê os access_logs mais recentes e devolve, em ordem crescente, só os que
 * passaram da marca d'água GLOBAL (deviceBaselines) — usado pelo poller ao
 * vivo (`escutar`), que mantém a própria marca d'água (mesma usada pelo
 * replay offline, `buscarDesde`). Na primeira leitura apenas estabelece a
 * baseline (não reprocessa o histórico do aparelho).
 *
 * Ordena DESC no aparelho: `asc` traz os 50 registros MAIS ANTIGOS, que num
 * terminal em uso já estão muito abaixo da baseline — nunca chegaria evento.
 */
async function controlIdFetchNewLogs(device) {
  const logs = await controlIdLoadAccessLogs(device);
  const baseline = deviceBaselines.get(device.id);
  if (!Array.isArray(logs) || logs.length === 0) {
    // Aparelho ainda sem nenhum acesso (recém-instalado ou pós-reset): fixa a
    // marca d'água em 0 AGORA. Sem isso, a baseline continuava indefinida e o
    // PRIMEIRO acesso da vida do aparelho era consumido só para inicializá-la
    // — a passagem nunca chegava à nuvem.
    if (baseline === undefined) setBaseline(device.id, 0);
    return [];
  }
  if (baseline === undefined) {
    const maxId = Math.max(...logs.map((l) => l.id).filter(Boolean));
    setBaseline(device.id, maxId);
    console.log(
      `[agente] ${device.nome}: baseline de acessos inicializada em ID ${maxId} (Control iD).`,
    );
    return [];
  }
  return logs
    .filter((l) => l.id > baseline && acessoLiberado(l))
    .sort((a, b) => a.id - b.id);
}

/** Só acesso liberado (event 7) de um usuário conhecido; negado (6) não é evento. */
function acessoLiberado(l) {
  return Number(l.event) === 7 && !!l.user_id;
}

/** Como a pessoa passou: pin_value → senha, qrcode_value → qr, card_value → cartao, senão rosto.
 *  Os valores em si (PIN, QR, cartão) não saem do driver. */
function metodoDoLog(l) {
  if (l.pin_value != null && String(l.pin_value) !== '') return 'senha';
  if (l.qrcode_value != null && String(l.qrcode_value) !== '') return 'qr';
  if (l.card_value != null && String(l.card_value) !== '' && Number(l.card_value) !== 0) return 'cartao';
  return 'face';
}

// Cache por aparelho: user_id interno -> registration (matrícula). A nuvem
// resolve senha/QR pelo ID gravado (o PIN = a matrícula), nunca pelo id
// interno (que a partir de 100000 seria confundido com um PIN).
// O id interno pode ser REUSADO (usuário apagado, reset de fábrica): por isso
// cada entrada vale 5 min, só matrícula não vazia é guardada, o mapa é limitado
// e qualquer escrita nossa no aparelho (enroll/update/remove) limpa o cache dele.
const matriculasPorAparelho = new Map();
const MATRICULA_PIN = /^[1-9]\d{5}$/;
const MATRICULA_TTL_MS = 5 * 60 * 1000;
const MATRICULA_MAX_POR_APARELHO = 5000;

function limparMatriculas(device) {
  if (device) matriculasPorAparelho.delete(device.id);
}

/**
 * `{ reg }` (string, pode ser '' = sem matrícula/usuário não achado: resolvido,
 * vale o id interno) ou `{ falhou: true }` (HTTP/rede/sessão: transitório, quem
 * chama NÃO deve emitir o evento nem avançar a marca d'água). Nunca lança nem
 * loga valores.
 */
async function matriculaDoUsuario(device, userId) {
  const chave = String(userId);
  let cache = matriculasPorAparelho.get(device.id);
  if (!cache) matriculasPorAparelho.set(device.id, (cache = new Map()));
  const hit = cache.get(chave);
  if (hit && Date.now() - hit.t < MATRICULA_TTL_MS) return { reg: hit.reg };
  if (hit) cache.delete(chave);
  try {
    const session = await controlIdLogin(device);
    const res = await lanRequest(device, 'POST', `/load_objects.fcgi?session=${session}`, {
      json: { object: 'users', where: { users: { id: Number(userId) } } },
    });
    if (!(res.status >= 200 && res.status < 300)) return { falhou: true };
    const achado = ((res.data && res.data.users) || []).find((u) => String(u && u.id) === chave);
    const reg = achado && achado.registration != null ? String(achado.registration) : '';
    if (reg) {
      if (cache.size >= MATRICULA_MAX_POR_APARELHO) cache.delete(cache.keys().next().value);
      cache.set(chave, { reg, t: Date.now() });
    }
    return { reg };
  } catch {
    return { falhou: true };
  }
}

/**
 * Evento do log com UserID = matrícula nossa (pessoa_N, PIN...); senão o id
 * interno (fluxo do rosto). `null` quando a leitura da matrícula falhou: o
 * evento não pode sair com o id errado nem ser dado por entregue (retenta).
 */
async function eventoResolvido(device, l) {
  const ev = eventoDoLog(l);
  if (!Number(l.user_id)) return ev;
  const r = await matriculaDoUsuario(device, l.user_id);
  if (r.falhou) return null;
  if (r.reg && (NOSSO_EXTERNAL_ID.test(r.reg) || MATRICULA_PIN.test(r.reg))) ev.UserID = r.reg;
  return ev;
}

function eventoDoLog(l) {
  return {
    UserID: String(l.user_id),
    Similarity: 100,
    timestamp: new Date(l.time * 1000).toISOString(),
    metodo: metodoDoLog(l),
  };
}

// ---------- Contrato: escutar (polling de acessos ao vivo) ----------

const CONTROLID_POLL_MS = 3000;

function escutar(device, aoEvento, opcoes = {}) {
  const aoConectar = opcoes.aoConectar;
  let parado = false;
  let falhouAntes = false;
  // Sem stream: informa que o monitoramento é por polling — a mensagem
  // genérica "assinando eventos de acesso (<driver>)" (emitida por quem
  // orquestra antes de chamar `escutar`) não deixa isso claro sozinha.
  console.log(`[agente] ${device.nome}: monitorando acessos (Control iD, polling)`);
  // Aparelho fora do ar = uma leitura falhando a cada 3 s: loga a queda UMA
  // vez e a recuperação UMA vez (ver comum/queda.js).
  const aviso = criarAvisoDeQueda();
  (async () => {
    while (!parado) {
      try {
        const logs = await controlIdFetchNewLogs(device);
        aviso.voltou(`[agente] ${device.nome}: leitura de acessos restabelecida (Control iD)`);
        // Poll bem-sucedido depois de uma falha: sinal equivalente ao
        // aoConectar do stream Dahua/Hikvision (ver comentário no topo).
        if (falhouAntes) {
          falhouAntes = false;
          if (aoConectar) aoConectar();
        }
        for (const log of logs) {
          const ev = await eventoResolvido(device, log);
          if (!ev) break; // matrícula não lida: tenta de novo no próximo poll, sem avançar a marca
          const ok = await aoEvento(ev);
          // Só avança a marca d'água no que a nuvem confirmou — mesmo
          // critério do replay offline; senão um acesso recusado sumiria
          // para sempre.
          if (ok) setBaseline(device.id, log.id);
          else break;
        }
      } catch (err) {
        falhouAntes = true;
        if (!parado) {
          aviso.caiu(
            `[agente] ${device.nome}: falha ao ler acessos (Control iD): ${err.message || err}; ` +
              `tentando de novo a cada ${Math.round(CONTROLID_POLL_MS / 1000)}s (novo aviso só quando voltar)`,
          );
        }
      }
      if (parado) break;
      await sleep(CONTROLID_POLL_MS);
    }
  })();
  return () => {
    parado = true;
  };
}

// ---------- Contrato: buscarDesde (replay offline) ----------
//
// Reusa controlIdLoadAccessLogs (mesma chamada do poller ao vivo), mas SEM
// tocar a marca d'água global: `marca` é parâmetro explícito e `novaMarca` é
// o maior id devolvido — quem chama (index.js `syncDeviceOfflineLogs`)
// decide até onde persistir, mesmo contrato do driver Dahua/Intelbras (ver
// `buscarDesde` em dahua-facial.js).

/**
 * `marca === undefined` (device nunca visto): devolve `eventos: []` — a
 * primeira leitura só ESTABELECE a marca d'água, sem reprocessar o
 * histórico inteiro do aparelho como se fossem acessos novos.
 *
 * `logVazio: true` distingue "aparelho sem NENHUM access_log" de "há
 * registros, mas nenhum novo além de `marca`".
 */
async function buscarDesde(device, marca) {
  const logs = await controlIdLoadAccessLogs(device);
  if (!Array.isArray(logs) || logs.length === 0) {
    return { eventos: [], novaMarca: marca, logVazio: true };
  }
  const maxId = Math.max(...logs.map((l) => l.id).filter((id) => typeof id === 'number'));
  if (marca === undefined || maxId <= marca) {
    return { eventos: [], novaMarca: maxId };
  }
  const novos = logs.filter((l) => l.id > marca && acessoLiberado(l)).sort((a, b) => a.id - b.id);
  const eventos = [];
  for (const l of novos) {
    const ev = await eventoResolvido(device, l);
    if (!ev) {
      // Matrícula não lida: a marca para ANTES deste evento (retenta no próximo ciclo).
      return { eventos, novaMarca: eventos.length ? eventos[eventos.length - 1]._marca : marca };
    }
    eventos.push({ ...ev, _marca: l.id });
  }
  return { eventos, novaMarca: maxId };
}

module.exports = {
  id: 'controlid-facial',
  // Terminal aceita PIN sozinho (teclado) e lê o QR do passe.
  capacidades: { senha: 'so_pin', qr: true },
  configurar,
  testar,
  executar,
  escutar,
  buscarDesde,
};
