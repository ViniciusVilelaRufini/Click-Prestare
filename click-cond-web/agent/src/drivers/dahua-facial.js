'use strict';

/**
 * agent/src/drivers/dahua-facial.js — Driver Dahua / Intelbras (linha SS
 * facial: SS 3530 MF FACE etc.).
 *
 * VALIDADO ao vivo num SS 3530 MF FACE W (firmware 2.000.00IB004, 2021). A
 * Intelbras é OEM da Dahua: o login é o handshake RPC2 em duas etapas
 * (challenge → hash MD5 maiúsculo → login), e a gestão de usuário/rosto usa
 * os CGIs AccessUser.cgi / AccessFace.cgi com Digest auth. O faceId que
 * guardamos é o próprio UserID (string definida por nós, ex.: "morador_42")
 * — o push de evento do aparelho devolve esse UserID, então não dependemos
 * de id interno.
 *
 * Expõe o contrato de driver da spec (todos opcionais exceto `id`):
 *   id, testar(device), executar(device, cmd),
 *   escutar(device, aoEvento, opcoes?), buscarDesde(device, marca),
 *   acertarRelogio(device).
 *
 * `escutar`'s `opcoes.aoConectar` (extensão do contrato, opcional): chamada a
 * cada conexão bem-sucedida do stream de eventos (primeiro byte recebido),
 * inclusive a primeira. Serve para quem orquestra (hoje index.js, na
 * Supervisor da tarefa 6) disparar uma ação assim que o stream (re)conecta —
 * ex.: recuperar o log offline sem esperar o próximo heartbeat. O driver só
 * avisa; a decisão de agir (e evitar disparo duplicado com o heartbeat) é de
 * quem orquestra.
 *
 * Mais duas funções extras (fora do contrato) usadas pelo preview ao vivo em
 * index.js: `setDeviceLightingMode` e `snapshotComDigest` — o servidor HTTP
 * do preview é orquestração genérica (fica em index.js), mas o protocolo por
 * trás (CGIs de iluminação, snapshot com Digest reusando o nonce) é só Dahua.
 *
 * O Set "recovery de log offline em curso" (evitar corrida entre o replay e
 * o avanço de baseline do heartbeat) NÃO mora aqui: é orquestração genérica
 * por device id, então vive em index.js (compartilhado entre drivers
 * futuros) e é passado para `advanceBaselineWhileOnline` só como um guard no
 * CALL SITE — este módulo não guarda esse estado.
 */

const http = require('http');
const { md5, buildDigestHeader, parseChallengeInto, computeDigest } = require('../lib/digest');
const { formatDahuaTime, parseDahuaINI, dahuaEpochToISO } = require('../lib/dahua-formato');
const { lerHoraSP, avaliarDesvio, registrarDesvio, textoAlertaDesvio } = require('../lib/relogio-sp');
const {
  request,
  lanRequest: lanRequestComTimeout,
  okFrom,
  okFromCgi,
  parseJson,
  sleep,
} = require('../lib/http');
const { deviceBaselines, setBaseline, lerJson, gravarJsonAtomico } = require('../core/estado');
const { agoraDaNuvem } = require('../core/nuvem');
const { criarAvisoDeQueda } = require('./comum/queda');
const { idDoCadastro } = require('./comum/cadastro');
const { ID_DE_CREDENCIAL, mascararId, mascararTexto } = require('../lib/mascara-credencial');
const interfone = require('./dahua-interfone');
const { prazoParaAbrir, restanteDoPrazo } = require('../core/despacho');
const suporte = require('./comum/suporte-aparelho');
const {
  impressaoDoCadastro,
  useTimeAGravar,
  lerUsuarioDahua,
  criarMemoriaDeCadastros,
} = require('../lib/dahua-usos');

// A10: última impressão gravada por aparelho/usuário (ver lib/dahua-usos.js).
const memoriaCadastros = criarMemoriaDeCadastros();

// lib/http.js não conhece o timeout da LAN — é config injetada por quem monta
// o agente (index.js lê LAN_TIMEOUT_MS do .env). Guardamos aqui um valor com
// default (mesmo default de index.js) e index.js chama configurar() cedo no
// boot para sobrepor. Evita o driver ler `process.env`/globais soltos de
// index.js — fica testável isolado, só recebendo a config que precisa.
let lanTimeoutMs = 8000;
// Reabertura do stream de eventos (ver `escutar`/`pausaAntesDeReabrir`).
// Configuráveis só para os testes não esperarem 5 s reais; index.js não mexe.
const PAUSA_APOS_ERRO_MS = 5000;
const DURACAO_MINIMA_STREAM_MS = 1000;
let pausaAposErroMs = PAUSA_APOS_ERRO_MS;
let duracaoMinimaStreamMs = DURACAO_MINIMA_STREAM_MS;
function configurar({ lanTimeoutMs: t, pausaAposErroMs: p, duracaoMinimaStreamMs: d } = {}) {
  if (t) lanTimeoutMs = t;
  if (Number.isFinite(p) && p > 0) pausaAposErroMs = p;
  if (Number.isFinite(d) && d >= 0) duracaoMinimaStreamMs = d;
}
function lanRequest(device, method, pathname, opts) {
  return lanRequestComTimeout(device, method, pathname, opts, lanTimeoutMs);
}

// ---------- Login RPC2 (handshake em duas etapas) ----------
// Não é chamado hoje por nenhum comando (o ping usa um GET cgi com Digest,
// que prova credencial SEM abrir sessão — ver `testar`); mantido porque é o
// caminho de autenticação "oficial" do protocolo Dahua/RPC2 e pode ser
// necessário para chamadas RPC2 futuras que exijam sessão.
async function dahuaLogin(device, timeoutMs = lanTimeoutMs) {
  const base = `http://${device.ip}:${device.porta}`;
  const user = device.api_user || 'admin';
  const pass = device.api_password || 'admin';
  const s1 = await request(`${base}/RPC2_Login`, {
    method: 'POST',
    timeout: timeoutMs,
    json: {
      method: 'global.login',
      params: { userName: user, password: '', clientType: 'Web3.0', loginType: 'Direct' },
      id: 1,
    },
  });
  const d1 = parseJson(s1);
  const p = d1.params || {};
  const session = d1.session;
  if (!p.realm || !p.random || !session) {
    const e = new Error('Dahua: aparelho não respondeu o desafio de login (RPC2)');
    e.statusCode = s1.status;
    throw e;
  }
  const ha = md5(`${user}:${p.realm}:${pass}`).toUpperCase();
  const loginHash = md5(`${user}:${p.random}:${ha}`).toUpperCase();
  // A etapa 2 pode falhar DEPOIS de o aparelho criar a sessão (timeout, login
  // negado): quem chama precisa do id para tentar encerrá-la (`err.sessao`).
  let s2;
  try {
    s2 = await request(`${base}/RPC2_Login`, {
      method: 'POST',
      timeout: timeoutMs,
      headers: { Cookie: `DWebClientSessionID=${session}` },
      json: {
        method: 'global.login',
        params: {
          userName: user,
          password: loginHash,
          clientType: 'Web3.0',
          loginType: 'Direct',
          authorityType: 'Default',
          passwordType: 'Default',
        },
        id: 2,
        session,
      },
    });
    const d2 = parseJson(s2);
    if (!d2.result) {
      const msg = (d2.error && d2.error.message) || 'login negado';
      const e = new Error(`Dahua: ${msg} (confira usuário/senha do aparelho)`);
      e.statusCode = s2.status;
      throw e;
    }
  } catch (err) {
    if (err && typeof err === 'object') err.sessao = session;
    throw err;
  }
  return session;
}

// ---------- Contrato: testar ----------

/**
 * NÃO usar login RPC2 aqui: ele cria uma sessão que não é encerrada e, com o
 * heartbeat a cada ~20s, estoura o limite do aparelho ("too many
 * connections") — derrubando o ping E os comandos. Um GET cgi com Digest
 * prova rede + credencial SEM criar sessão (stateless).
 */
async function testar(device) {
  const res = await lanRequest(device, 'GET', '/cgi-bin/magicBox.cgi?action=getDeviceType');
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
      return dahuaEnroll(device, cmd);
    case 'remove':
      return removerUsuario(device, cmd);
    case 'snapshot':
      return capturarSnapshot(device);
    case 'list_users':
      return listarUsuarios(device);
    case 'remove_users':
      return removerUsuarios(device, cmd);
    case 'modo_verificacao':
      return modoVerificacao(device, cmd);
    case 'diag_credencial':
      return diagCredencial(device, cmd);
    case 'interfone_config':
      return configurarInterfone(device, cmd.interfone, cmd);
    // "Usar como interfone": cópia de segurança antes de aplicar e "Desfazer".
    case 'interfone_copia':
      return interfone.copiarInterfone(device, contextoInterfone(cmd));
    case 'interfone_restaurar':
      return interfone.restaurarInterfone(device, cmd.copia, contextoInterfone(cmd));
    // Suporte remoto (aba Suporte do CRM): informações, acertar relógio, reiniciar.
    case 'info':
      return infoDoAparelho(device);
    case 'relogio_acertar':
      return acertarRelogioPeloSuporte(device);
    case 'reiniciar':
      return reiniciarAparelho(device);
    // Diagnóstico só leitura: 3 formas de listar os usuários do aparelho.
    case 'diag_listagem':
      return diagListagem(device);
    default:
      return { ok: false, error: `comando desconhecido: ${cmd.type}` };
  }
}

/**
 * VALIDADO ao vivo (SS 3530 MF FACE W): abre o relé via cgi com Digest. Não
 * aciona se o prazo do comando já acabou, e a chamada não espera além dele
 * (ver `prazoParaAbrir` em core/despacho.js).
 */
async function abrirPorta(device, cmd) {
  const { expirado, timeout } = prazoParaAbrir(cmd, lanTimeoutMs);
  if (expirado) return expirado;
  const res = await lanRequest(
    device,
    'GET',
    '/cgi-bin/accessControl.cgi?action=openDoor&channel=1',
    { timeout },
  );
  return okFrom(res);
}

/**
 * PIN/QR no facial: `cmd.credencial = { senha, cartao?, modo, nova?,
 * cartoesAntigos? }`. `cartoesAntigos`: números de QR de visitas anteriores
 * com este mesmo UserID (a nuvem sabe quais foram) — saem por número antes do
 * cartão novo. Devolve `null` sem credencial; `{ invalida: true }` quando veio
 * uma credencial sem senha (não grava nada — melhor falhar do que gravar meio
 * visitante).
 */
function credencialDoComando(cmd) {
  const c = cmd && cmd.credencial;
  if (c === undefined || c === null) return null;
  const senha = typeof c.senha === 'string' ? c.senha.trim() : '';
  if (!senha) return { invalida: true };
  const cartao = c.cartao === undefined || c.cartao === null ? '' : String(c.cartao).trim();
  const cartoesAntigos = Array.isArray(c.cartoesAntigos)
    ? [...new Set(c.cartoesAntigos.map((n) => (n === undefined || n === null ? '' : String(n).trim())).filter(Boolean))]
    : [];
  return { senha, cartao: cartao || null, nova: c.nova === true, cartoesAntigos };
}

/** Erro curto do aparelho para o resultado do comando, sem PIN nem número do QR. */
function erroDoAparelho(prefixo, res) {
  return `${prefixo}: ${mascararTexto(String((res && res.raw) || '').slice(0, 120))}`;
}

const ok2xx = (r) => r.status >= 200 && r.status < 300 && !/error/i.test(String(r.raw || ''));

async function dahuaEnroll(device, cmd) {
  // Sem identificador, `String(undefined)` cadastrava no aparelho um usuário
  // chamado "undefined" (e o próximo comando torto o sobrescrevia).
  const userId = idDoCadastro(cmd);
  if (!userId) {
    return { ok: false, error: 'cadastro sem externalId/faceId — comando recusado, nada foi enviado ao aparelho' };
  }
  // ID para log: com credencial, o UserID É o PIN — nunca sai inteiro no log.
  const idLog = mascararId(userId);
  const credencial = credencialDoComando(cmd);
  if (credencial && credencial.invalida) {
    return { ok: false, error: 'credencial sem senha — comando recusado, nada foi enviado ao aparelho' };
  }
  const userBody = {
    UserList: [
      {
        UserID: userId,
        UserName: cmd.nome || userId,
        // UseTime só é aplicado pelo firmware quando UserType=2 (Guest).
        // Tabela Dahua: 0=geral, 1=blocklist, 2=convidado, 3=ronda, 4=VIP.
        UserType: typeof cmd.userTimes === 'number' && cmd.userTimes > 0 ? 2 : 0,
        Authority: 2,
        Doors: [0],
        TimeSections: [255],
        // Visitante manda a janela da visita (cmd.validFrom/validTo) — o aparelho
        // NEGA sozinho após o término. Morador/sem janela: permanente. Cuidado:
        // sem NTP o relógio volta a 2000 ao perder energia; por isso o morador
        // fica em 2000 (sempre vale) e o agente mantém a hora sincronizada.
        ValidFrom: cmd.validFrom || '2000-01-01 00:00:00',
        ValidTo: cmd.validTo || '2037-12-31 23:59:59',
        UseTime: typeof cmd.userTimes === 'number' ? cmd.userTimes : -1,
      },
    ],
  };
  // PIN no facial (Dahua/Intelbras "ID + senha"): o visitante digita o ID (=
  // PIN) e a senha (= PIN). Mesmo usuário do rosto: mesma janela e mesmos usos.
  if (credencial) userBody.UserList[0].Password = credencial.senha;
  // A10/N5 (lib/dahua-usos.js): não devolver usos já gastos. Nada mudou → não
  // recria; mesma janela → grava o menor entre o pedido e o que resta no aparelho.
  // Blindagem: sem leitura confiável do aparelho (ou qualquer exceção aqui),
  // cai EXATAMENTE no comportamento antigo — recria com o limite pedido.
  const novo = userBody.UserList[0];
  let impressao = null;
  let leitura = { lido: false };
  try {
    impressao = impressaoDoCadastro(novo, cmd.fotoBase64, credencial ? credencial.cartao : null);
    leitura = await lerUsuarioDahua(lanRequest, device, userId);
  } catch (e) {
    leitura = { lido: false };
    console.log(`[agente] ${device.nome}: falha ao ler o usuário ${idLog} no aparelho (${mascararTexto((e && e.message) || e)})`);
  }

  // Regra 4 (PIN/QR): credencial NOVA cujo ID já existe no aparelho é usuário
  // de outra pessoa (o instalador cadastrou à mão com esse número) — o replace
  // abaixo o APAGARIA. Não remove nem grava nada: a nuvem marca `conflito`.
  // Exceção: este processo gravou esse usuário (memória A10, inclusive a marca
  // PARCIAL de um desfazer que falhou) — é o nosso, reenviado porque o
  // resultado anterior não chegou à nuvem: segue o replace normal.
  const credencialNova = !!(credencial && credencial.nova);
  const nossoPelaMemoria = memoriaCadastros.obter(device.id, userId) !== undefined;
  if (credencialNova && leitura.lido && leitura.usuario && !nossoPelaMemoria) {
    console.log(`[agente] ${device.nome}: ${idLog} já existe no aparelho e não é nosso — credencial não gravada (conflito)`);
    return { ok: false, conflito: true, error: 'id ja existe no aparelho' };
  }

  if (!leitura.lido) {
    console.log(`[agente] ${device.nome}: não deu para ler o usuário ${idLog} no aparelho — recria com o limite pedido (comportamento antigo)`);
  } else {
    try {
      if (leitura.usuario && memoriaCadastros.obter(device.id, userId) === impressao) {
        return { ok: true, faceId: userId, semMudanca: true };
      }
      if (leitura.usuario) {
        const pedido = novo.UseTime;
        const ajustado = useTimeAGravar(novo, leitura.usuario);
        if (typeof ajustado === 'number') novo.UseTime = ajustado;
        if (typeof pedido === 'number' && pedido >= 0 && !Number.isInteger(Number(leitura.usuario.UseTime))) {
          console.log(`[agente] ${device.nome}: UseTime restante de ${idLog} em formato inesperado (${JSON.stringify(leitura.usuario.UseTime)}) — grava o pedido`);
        }
      }
    } catch (e) {
      novo.UseTime = typeof cmd.userTimes === 'number' ? cmd.userTimes : -1;
      console.log(`[agente] ${device.nome}: falha ao conferir usos de ${idLog} (${mascararTexto((e && e.message) || e)}) — recria com o limite pedido`);
    }
  }

  // REPLACE LIMPO: remove antes (idempotente). Sem isso, re-sincronizar um rosto
  // que já existe dá "Bad Request" no insertMulti (duplicado) e o cadastro trava
  // em "pendente" para sempre (0 enviados). Remover o usuário leva o rosto junto.
  // Credencial NOVA não remove (salvo se a memória diz que é nosso): ou o ID não
  // existe (nada a remover) ou não deu para ler — aí só o insertMulti, que o
  // aparelho recusa se o ID já existir.
  if (!credencialNova || nossoPelaMemoria) {
    await lanRequest(
      device,
      'GET',
      `/cgi-bin/AccessUser.cgi?action=removeMulti&UserIDList[0]=${encodeURIComponent(userId)}`,
    ).catch(() => {});
  }

  // I1: credencial cujo ID a leitura CONFIRMOU livre — o usuário que o insert
  // criar é nosso. Marca antes do insert: se a resposta do próprio insert se
  // perder (timeout/ECONNRESET depois de o aparelho gravar), o reenvio com
  // nova=true substitui em vez de virar "conflito" (e ID alheio para sempre).
  const idConfirmadoLivre = !!credencial && leitura.lido && !leitura.usuario;
  if (idConfirmadoLivre && !nossoPelaMemoria) memoriaCadastros.gravar(device.id, userId, CADASTRO_PARCIAL);

  // Cria o usuário do zero.
  let u;
  try {
    u = await lanRequest(
      device,
      'POST',
      '/cgi-bin/AccessUser.cgi?action=insertMulti',
      { json: userBody },
    );
  } catch (e) {
    if (!idConfirmadoLivre) throw e;
    // Não se sabe se o aparelho gravou: desfaz o ID (que era livre, logo só pode ser o nosso).
    console.log(`[agente] ${device.nome}: sem resposta ao gravar ${idLog} (${mascararTexto((e && e.message) || e)}) — credencial desfeita`);
    await desfazerUsuario(device, userId);
    return {
      ok: false,
      error: `falha ao gravar o usuário: ${mascararTexto((e && e.message) || e).slice(0, 120)}`,
    };
  }
  if (!ok2xx(u)) {
    // Recusado: nada foi criado — a marca de "nosso" não pode ficar (um usuário que o
    // instalador cadastre depois com esse número seria substituído).
    if (idConfirmadoLivre && !nossoPelaMemoria) memoriaCadastros.esquecer(device.id, userId);
    return {
      ok: false,
      statusCode: u.status,
      error: erroDoAparelho('usuário', u),
    };
  }

  // Com credencial, o usuário recém-inserido JÁ abre a porta pelo PIN. Qualquer
  // falha daqui em diante desfaz o usuário (o insert deu certo, então o ID
  // estava livre ou era nosso) — senão sobra uma credencial meio gravada que
  // abre a porta e que, no reenvio com nova=true, viraria "conflito" com o
  // próprio usuário.
  const falhar = async (resultado) => {
    if (credencial) await desfazerUsuario(device, userId);
    return resultado;
  };

  try {
    // Sobe o rosto (insert do zero; fallback updateMulti por segurança). O aparelho
    // extrai a biometria e recusa imagem sem rosto nítido — aí sim é foto ruim.
    // Visitante só com credencial (sem foto/consentimento): usuário sem rosto.
    if (cmd.fotoBase64) {
      const faceBody = { FaceList: [{ UserID: userId, PhotoData: [cmd.fotoBase64] }] };
      let f = await lanRequest(
        device,
        'POST',
        '/cgi-bin/AccessFace.cgi?action=insertMulti',
        { json: faceBody },
      );
      if (!ok2xx(f)) {
        f = await lanRequest(
          device,
          'POST',
          '/cgi-bin/AccessFace.cgi?action=updateMulti',
          { json: faceBody },
        );
      }
      if (!ok2xx(f)) {
        return falhar({
          ok: false,
          statusCode: f.status,
          error: erroDoAparelho('rosto recusado', f),
          faceId: userId,
        });
      }
    }

    let cartao; // 'gravado' | 'nao_gravado' | undefined (sem cartão pedido)
    if (credencial) {
      // O usuário agora é nosso (recriado ou inserido do zero): cartão que tenha
      // sobrado com este UserID (PIN reaproveitado de uma visita antiga, firmware
      // que não apaga o cartão junto com o usuário) sai antes — senão o QR velho
      // abriria a porta como o visitante novo.
      // 1) Os que a nuvem conhece (`cartoesAntigos`) saem por número — funciona
      //    mesmo em firmware sem a consulta da tabela de cartões.
      await removerCartoesPorNumero(device, credencial.cartoesAntigos);
      // 2) Conferência pela tabela de cartões (recordFinder AccessControlCard):
      //    - cartão antigo CONFIRMADO no usuário mesmo depois de remover → um QR
      //      velho abriria a porta: desfaz o usuário (fail-closed);
      //    - conferência que não roda (firmware sem a consulta, resposta cheia
      //      ou ilegível) → fica o PIN (e o rosto), o cartão novo NÃO é gravado
      //      (`cartao: 'nao_gravado'`). O PIN é o principal; o QR fica de fora.
      const limpeza = await removerCartoesDoUsuario(device, userId);
      if (!limpeza.ok && limpeza.restante) {
        console.log(`[agente] ${device.nome}: cartão antigo de ${idLog} continua no aparelho — credencial desfeita`);
        return falhar({
          ok: false,
          error: 'cartão antigo do usuário continua no aparelho depois de remover',
          faceId: userId,
        });
      }
      if (!limpeza.ok && credencial.cartao) {
        console.log(`[agente] ${device.nome}: cartões de ${idLog} não conferidos (${limpeza.motivo}) — grava só o PIN, sem o QR`);
        cartao = 'nao_gravado';
      } else if (credencial.cartao) {
        // QR do facial: o número do QR vira cartão(ões) do mesmo usuário — em
        // hexadecimal (o que o SS 3530 lê) e como está (ver formasDoCartao).
        const formas = formasDoCartao(credencial.cartao);
        const cartaoDe = (n) => ({ CardNo: n, UserID: userId, CardType: 0, CardStatus: 0 });
        let c = await lanRequest(
          device,
          'POST',
          '/cgi-bin/AccessCard.cgi?action=insertMulti',
          { json: { CardList: formas.map(cartaoDe) } },
        );
        // Firmware que recusa a lista com as duas formas: a hexadecimal sozinha.
        if (!ok2xx(c) && formas.length > 1) {
          c = await lanRequest(
            device,
            'POST',
            '/cgi-bin/AccessCard.cgi?action=insertMulti',
            { json: { CardList: [cartaoDe(formas[0])] } },
          );
        }
        if (!ok2xx(c)) {
          // C2: a limpeza dos cartões antigos já foi confirmada; só o cartão NOVO foi
          // recusado. Usuário, senha e rosto ficam — o QR deste portão fica de fora.
          console.log(`[agente] ${device.nome}: cartão (QR) de ${idLog} recusado pelo aparelho (HTTP ${c.status}) — fica o PIN e o rosto, sem o QR`);
          cartao = 'nao_gravado';
        } else {
          cartao = 'gravado';
        }
      }
    }
    // Cartão não gravado: o usuário fica e é NOSSO — marca CADASTRO_PARCIAL (um
    // reenvio com nova=true substitui em vez de dar conflito) e nunca vira
    // "semMudanca" (o próximo sync tenta o QR de novo).
    if (cartao === 'nao_gravado') memoriaCadastros.gravar(device.id, userId, CADASTRO_PARCIAL);
    else if (impressao) memoriaCadastros.gravar(device.id, userId, impressao);
    return cartao ? { ok: true, faceId: userId, cartao } : { ok: true, faceId: userId };
  } catch (e) {
    // lanRequest REJEITA em timeout/ECONNRESET (a subida do rosto, com a
    // extração da biometria, é a candidata mais provável): sem isto o usuário
    // recém-inserido ficava com o PIN funcionando, sem desfazer.
    if (!credencial) throw e;
    console.log(`[agente] ${device.nome}: falha depois de gravar ${idLog} (${mascararTexto((e && e.message) || e)}) — credencial desfeita`);
    return falhar({
      ok: false,
      error: `falha depois de gravar o usuário: ${mascararTexto((e && e.message) || e).slice(0, 120)}`,
      faceId: userId,
    });
  }
}

/** Remove cartões pelo número, um por vez (melhor esforço; os números nunca vão para o log). */
/**
 * Bancada 13/12 (SS 3530 MF FACE W): o terminal converte o conteúdo DECIMAL do
 * QR em hexadecimal maiúsculo antes de procurar o cartão (log de acesso:
 * Method 14, ErrorCode 16, CardNo de 10 caracteres para um QR de 12 dígitos).
 * O cartão do QR vai nas duas formas: hexadecimal (o que este firmware lê) e o
 * número como está (firmware que lê o conteúdo cru). Não numérico: só ele.
 */
function formasDoCartao(numero) {
  const s = numero === undefined || numero === null ? '' : String(numero).trim();
  if (!s) return [];
  if (!/^\d+$/.test(s)) return [s];
  const hex = BigInt(s).toString(16).toUpperCase();
  return hex === s ? [s] : [hex, s];
}

async function removerCartoesPorNumero(device, numerosDecimais) {
  let falhas = 0;
  const numeros = [...new Set((numerosDecimais || []).flatMap(formasDoCartao))];
  for (const n of numeros) {
    try {
      await lanRequest(device, 'GET', `/cgi-bin/AccessCard.cgi?action=removeMulti&CardNoList[0]=${encodeURIComponent(n)}`);
    } catch {
      falhas++;
    }
  }
  if (falhas) console.log(`[agente] ${device.nome}: ${falhas} cartão(ões) antigo(s) sem resposta ao remover`);
}

// Marca na memória A10 de um usuário nosso que ficou no aparelho porque o
// desfazer falhou: o próximo cadastro com nova=true o substitui (não é
// conflito). Nunca é igual a uma impressão (hash), então não vira "semMudanca".
const CADASTRO_PARCIAL = 'parcial';

/**
 * Desfaz o usuário recém-inserido (credencial meio gravada). Se a remoção não
 * for confirmada, o usuário fica marcado como NOSSO na memória (ver
 * CADASTRO_PARCIAL) e o próximo cadastro o substitui.
 */
async function desfazerUsuario(device, userId) {
  memoriaCadastros.esquecer(device.id, userId);
  try {
    const r = await lanRequest(
      device,
      'GET',
      `/cgi-bin/AccessUser.cgi?action=removeMulti&UserIDList[0]=${encodeURIComponent(userId)}`,
    );
    if (okFromCgi(r).ok) return true;
  } catch {
    /* cai no aviso abaixo */
  }
  memoriaCadastros.gravar(device.id, userId, CADASTRO_PARCIAL);
  console.log(`[agente] ${device.nome}: não deu para desfazer o usuário ${mascararId(userId)} — fica marcado como nosso para o próximo cadastro substituir`);
  return false;
}

// Teto do recordFinder (ver CORTE_DO_APARELHO): resposta com esse tanto de
// cartões pode estar cortada — não dá para afirmar que não sobrou nenhum.
const LIMITE_CARTOES = 1024;

/**
 * Cartões do aparelho com este UserID (tabela AccessControlCard). O filtro
 * `condition.UserID` pode ser ignorado pelo firmware, então a lista é filtrada
 * aqui pelo UserID exato. `{ lido:false, motivo }` quando a resposta não é
 * HTTP 2xx, não traz `found=` ou veio cheia (inconclusiva).
 */
async function lerCartoesDoUsuario(device, userId) {
  const res = await lanRequest(
    device,
    'GET',
    `/cgi-bin/recordFinder.cgi?action=find&name=AccessControlCard&condition.UserID=${encodeURIComponent(userId)}&count=${LIMITE_CARTOES}`,
  );
  if (!(res.status >= 200 && res.status < 300)) return { lido: false, motivo: `HTTP ${res.status} ao listar cartões` };
  const raw = String(res.raw || '');
  const found = raw.match(/^\s*found=(\d+)\s*$/m);
  if (!found) return { lido: false, motivo: 'lista de cartões não interpretável' };
  const registros = parseDahuaINI(raw);
  if (Number(found[1]) >= LIMITE_CARTOES || registros.length >= LIMITE_CARTOES) {
    return { lido: false, motivo: 'lista de cartões cheia (pode estar cortada)' };
  }
  const cartoes = registros
    .filter((r) => String(r.UserID || '').trim() === userId && String(r.CardNo || '').trim())
    .map((r) => String(r.CardNo).trim());
  return { lido: true, cartoes };
}

/**
 * Remove os cartões que sobraram com `userId` (PIN reaproveitado; firmware que
 * não apaga o cartão junto com o usuário) e CONFERE relendo a lista. Devolve
 * `{ ok:true }` só quando a leitura (e a releitura, se removeu algo) confirma
 * que não sobrou nenhum; senão `{ ok:false, motivo }` — com `restante: true`
 * quando a releitura CONFIRMA cartão que não saiu (sem `restante`, a conferência
 * só não rodou). Quem chama decide o que é bloqueante.
 */
async function removerCartoesDoUsuario(device, userId) {
  const idLog = mascararId(userId);
  let achou = false;
  try {
    const antes = await lerCartoesDoUsuario(device, userId);
    if (!antes.lido) return { ok: false, motivo: antes.motivo };
    if (antes.cartoes.length === 0) return { ok: true };
    // Daqui em diante há cartão antigo CONFIRMADO no usuário: qualquer coisa
    // que não confirme a saída dele (exceção, releitura ilegível) é
    // `restante` — fail-closed, nunca "a conferência não rodou".
    achou = true;
    const lista = antes.cartoes.map((c, i) => `CardNoList[${i}]=${encodeURIComponent(c)}`).join('&');
    await lanRequest(device, 'GET', `/cgi-bin/AccessCard.cgi?action=removeMulti&${lista}`);
    const depois = await lerCartoesDoUsuario(device, userId);
    if (!depois.lido) return { ok: false, restante: true, motivo: `conferência depois de remover: ${depois.motivo}` };
    if (depois.cartoes.length > 0) return { ok: false, restante: true, motivo: 'cartão antigo continua no aparelho depois de remover' };
    console.log(`[agente] ${device.nome}: ${antes.cartoes.length} cartão(ões) antigo(s) de ${idLog} removido(s)`);
    return { ok: true };
  } catch (e) {
    return { ok: false, ...(achou ? { restante: true } : {}), motivo: mascararTexto((e && e.message) || e) };
  }
}

/**
 * Diagnóstico da bancada (PIN/QR no SS 3530): só LEITURA. Devolve, sem nunca
 * expor PIN, senha ou número de cartão inteiros (só tamanho e 2 últimos
 * dígitos), o que o aparelho guardou para os IDs de credencial que terminam
 * em `cmd.fins`, as linhas de configuração ligadas a método/QR/senha e os
 * últimos registros do log de acesso (inclusive os NEGADOS, com ErrorCode).
 */
async function diagCredencial(device, cmd) {
  const fins = new Set(
    (Array.isArray(cmd && cmd.fins) ? cmd.fins : []).map((f) => String(f)).filter((f) => /^\d{2}$/.test(f)),
  );
  const mascarar = (v) => {
    const s = v === undefined || v === null ? '' : String(v).trim();
    return s ? `len${s.length}:**${s.slice(-2)}` : '';
  };
  const erro = (e) => mascararTexto(String((e && e.message) || e)).slice(0, 160);
  const linhasDe = (raw, re) =>
    String(raw || '')
      .split(/\r?\n/)
      .filter((l) => re.test(l))
      .map((l) => l.replace(/(Password|CardNo|UserID|SuperPassword|Pwd)(\s*=\s*)(\S+)/gi, (_m, k, s, v) => `${k}${s}${mascarar(v)}`))
      .slice(0, 60);
  const out = { ok: true, fins: [...fins] };

  const configs = ['AccessControl', 'AccessControlGeneral', 'QRCode', 'AccessQRCode', 'QRCodeDecode', 'AccessFace', 'AccessControlCustomPassword'];
  out.configs = {};
  for (const nome of configs) {
    try {
      const r = await lanRequest(device, 'GET', `/cgi-bin/configManager.cgi?action=getConfig&name=${nome}`);
      out.configs[nome] = { status: r.status, linhas: linhasDe(r.raw, /Method|QR|Password|Card|Unlock|Verif|Enable|Mode|Type/i) };
    } catch (e) {
      out.configs[nome] = { erro: erro(e) };
    }
  }

  const doUsuario = (r) => {
    const o = {};
    for (const [k, v] of Object.entries(r)) {
      if (/^(Password|CardNo|UserID|CitizenIDNo|DynamicCheckCode)$/i.test(k)) o[k] = mascarar(v);
      else if (/^(CardName|UserName)$/i.test(k)) o[k] = v ? `len${String(v).length}` : '';
      else o[k] = v;
    }
    return o;
  };
  const ehNosso = (r) => {
    const id = String(r.UserID || '').trim();
    return ID_DE_CREDENCIAL.test(id) && fins.has(id.slice(-2));
  };

  try {
    const r = await lanRequest(device, 'GET', `/cgi-bin/recordFinder.cgi?action=find&name=AccessControlCard&count=${LIMITE_CARTOES}`);
    const regs = parseDahuaINI(String(r.raw || ''));
    const found = String(r.raw || '').match(/^\s*found=(\d+)\s*$/m);
    out.cartoes = {
      status: r.status,
      found: found ? Number(found[1]) : null,
      total: regs.length,
      nossos: regs.filter(ehNosso).map(doUsuario),
      // Todos, resumidos (para comparar com quem funciona): nada identificável.
      resumo: regs.slice(0, 60).map((x) => ({
        nosso: ehNosso(x),
        IsValid: x.IsValid,
        CardType: x.CardType,
        UserType: x.UserType,
        CardStatus: x.CardStatus,
        UseTime: x.UseTime,
        senha: String(x.Password || '').trim() ? `len${String(x.Password).trim().length}` : '',
        cartao: String(x.CardNo || '').trim() ? `len${String(x.CardNo).trim().length}` : '',
        idLen: String(x.UserID || '').trim().length,
        ValidDateEnd: x.ValidDateEnd,
      })),
    };
  } catch (e) {
    out.cartoes = { erro: erro(e) };
  }

  for (const [chave, url] of [
    ['usuariosCgi', '/cgi-bin/AccessUser.cgi?action=list'],
    ['cartoesCgi', '/cgi-bin/AccessCard.cgi?action=list'],
  ]) {
    try {
      const r = await lanRequest(device, 'GET', url);
      out[chave] = { status: r.status, inicio: mascararTexto(String(r.raw || '').slice(0, 160)) };
    } catch (e) {
      out[chave] = { erro: erro(e) };
    }
  }

  try {
    const r = await lanRequest(device, 'POST', '/RPC2', {
      json: { method: 'UserInfo.getMulti', params: { Conditions: {}, StartNo: 0, Count: 500 } },
    });
    const d = parseJson(r);
    const lista = (d && d.params && Array.isArray(d.params.UserList) && d.params.UserList) || [];
    out.usuariosRpc = { status: r.status, total: lista.length, nossos: lista.filter(ehNosso).map(doUsuario) };
  } catch (e) {
    out.usuariosRpc = { erro: erro(e) };
  }

  try {
    const agora = Math.floor(Date.now() / 1000);
    const regs = await buscarNaJanela(device, agora - 3 * 3600, agora + 600);
    out.log = regs
      .sort((a, b) => recNo(b) - recNo(a))
      .slice(0, 25)
      .map((r) => ({
        RecNo: r.RecNo,
        CreateTime: r.CreateTime,
        Method: r.Method,
        Status: r.Status,
        ErrorCode: r.ErrorCode,
        Type: r.Type,
        CardType: r.CardType,
        UserType: r.UserType,
        UserID: mascarar(r.UserID),
        CardNo: mascarar(r.CardNo),
        Password: mascarar(r.Password),
        CardName: r.CardName ? `len${String(r.CardName).length}` : '',
      }));
  } catch (e) {
    out.log = { erro: erro(e) };
  }
  // QR: qual transformação do número do cartão gravado bate com o que o aparelho
  // LEU nas tentativas recusadas (Method 14)? Só nomes e contagens saem daqui.
  try {
    const rc = await lanRequest(device, 'GET', `/cgi-bin/recordFinder.cgi?action=find&name=AccessControlCard&count=${LIMITE_CARTOES}`);
    const nossos = parseDahuaINI(String(rc.raw || '')).filter(ehNosso);
    const agora = Math.floor(Date.now() / 1000);
    const lidos = (await buscarNaJanela(device, agora - 6 * 3600, agora + 600))
      .filter((r) => String(r.Method) === '14' && String(r.CardNo || '').trim())
      .map((r) => String(r.CardNo).trim());
    const forma = (s) => `len${s.length}:${/^\d+$/.test(s) ? 'dec' : /^[0-9A-F]+$/.test(s) ? 'HEX' : /^[0-9a-f]+$/.test(s) ? 'hex' : 'outro'}`;
    const revBytes = (h) => {
      const p = h.length % 2 ? `0${h}` : h;
      return (p.match(/../g) || []).reverse().join('');
    };
    const candidatos = (n) => {
      const hex = n.toString(16).toUpperCase();
      const dec = n.toString();
      const c = {
        hex,
        hexRev: revBytes(hex),
        hex32: (n & 0xffffffffn).toString(16).toUpperCase(),
        hex32Rev: revBytes((n & 0xffffffffn).toString(16).toUpperCase().padStart(8, '0')),
        hexDiv10: (n / 10n).toString(16).toUpperCase(),
        hexDiv100: (n / 100n).toString(16).toUpperCase(),
        hexPrim10: BigInt(dec.slice(0, 10)).toString(16).toUpperCase(),
        hexUlt10: BigInt(dec.slice(-10)).toString(16).toUpperCase(),
        dec,
        decPrim10: dec.slice(0, 10),
        decUlt10: dec.slice(-10),
      };
      for (const k of Object.keys(c)) c[`${k}_min`] = c[k].toLowerCase();
      return c;
    };
    out.qr = {
      lidos: [...new Set(lidos)].map(forma),
      nossos: nossos.map((x) => {
        const card = String(x.CardNo || '').trim();
        const id = String(x.UserID || '').trim();
        let n = null;
        if (/^[0-9A-Fa-f]+$/.test(card) && !/^\d{12}$/.test(card)) n = BigInt(`0x${card}`);
        else if (/^\d+$/.test(card)) n = BigInt(card);
        const cand = n === null ? {} : candidatos(n);
        const bate = Object.entries(cand).filter(([, v]) => lidos.includes(v)).map(([k]) => k);
        // Hipótese QRCodeDecode (chave de fábrica): o aparelho decifra/cifra o
        // conteúdo do QR com AES antes de procurar o cartão. Testa as variações
        // comuns; um acerto é qualquer janela de 10 hex (byte a byte) que bata.
        if (n !== null) {
          const crypto = require('crypto');
          const texto = n.toString();
          const chaveTxt = '0123456789ABCDEF0123456789ABCDEF';
          const chaves = {
            k16hex: Buffer.from(chaveTxt, 'hex'),
            k16txt: Buffer.from(chaveTxt.slice(0, 16), 'ascii'),
            k32txt: Buffer.from(chaveTxt, 'ascii'),
          };
          const entradas = {
            ascii: Buffer.from(texto, 'ascii'),
            hexbytes: Buffer.from(texto.length % 2 ? `0${texto}` : texto, 'hex'),
            u64be: (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(n); return b; })(),
            u64le: (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; })(),
          };
          const pad16 = (b) => Buffer.concat([b, Buffer.alloc((16 - (b.length % 16)) % 16 || (b.length ? 0 : 16))]);
          const lidosSet = new Set(lidos);
          const janelas = (hex) => {
            const out = [];
            for (let i = 0; i + 10 <= hex.length; i += 2) out.push(hex.slice(i, i + 10));
            const rev = (hex.match(/../g) || []).reverse().join('');
            for (let i = 0; i + 10 <= rev.length; i += 2) out.push(rev.slice(i, i + 10));
            return out;
          };
          for (const [nk, chave] of Object.entries(chaves)) {
            const alg = chave.length === 32 ? 'aes-256' : 'aes-128';
            for (const modo of ['ecb', 'cbc']) {
              for (const op of ['dec', 'enc']) {
                for (const [ne, ent] of Object.entries(entradas)) {
                  try {
                    const iv = modo === 'ecb' ? null : Buffer.alloc(16);
                    const c = op === 'enc'
                      ? crypto.createCipheriv(`${alg}-${modo}`, chave, iv)
                      : crypto.createDecipheriv(`${alg}-${modo}`, chave, iv);
                    c.setAutoPadding(false);
                    const res = Buffer.concat([c.update(pad16(ent)), c.final()]).toString('hex').toUpperCase();
                    if (janelas(res).some((w) => lidosSet.has(w))) bate.push(`${nk}/${modo}/${op}/${ne}`);
                  } catch {
                    /* combinação inválida */
                  }
                }
              }
            }
          }
          // CRC32 do texto e do número (alguns firmwares "resumem" o QR desconhecido).
          try {
            const zlib = require('zlib');
            if (typeof zlib.crc32 === 'function') {
              const c1 = zlib.crc32(Buffer.from(texto, 'ascii')).toString(16).toUpperCase();
              if ([...lidosSet].some((l) => l.endsWith(c1.padStart(8, '0')))) bate.push('crc32-texto');
            }
          } catch {
            /* sem crc32 nesta versão do Node */
          }
        }
        // Lido igual ao cartão como está gravado (sem transformação)?
        return { fim: id.slice(-2), cartao: card ? forma(card) : '', lidoIgualAoGravado: lidos.includes(card), bate };
      }),
    };
  } catch (e) {
    out.qr = { erro: erro(e) };
  }
  // Bancada do QR (pedido explícito `cru`): pares para deduzir como o aparelho
  // transforma o texto do QR. Leituras RECUSADAS inteiras (não são credencial
  // válida), os cartões de QR dos nossos IDs de teste e os eventos crus.
  if (cmd && cmd.cru === true) {
    try {
      const agora = Math.floor(Date.now() / 1000);
      const horas = Number(cmd.horas) > 0 ? Math.min(Number(cmd.horas), 72) : 30;
      const regs = await buscarNaJanela(device, agora - horas * 3600, agora + 600);
      const rc = await lanRequest(device, 'GET', `/cgi-bin/recordFinder.cgi?action=find&name=AccessControlCard&count=${LIMITE_CARTOES}`);
      out.cru = {
        recusadas: regs
          .filter((r) => String(r.Method) === '14' && String(r.ErrorCode || '0').trim() !== '0')
          .sort((a, b) => recNo(b) - recNo(a))
          .slice(0, 40)
          .map((r) => {
            const o = { ...r };
            delete o.Password;
            return o;
          }),
        cartoes: parseDahuaINI(String(rc.raw || ''))
          .filter(ehNosso)
          .map((x) => ({ fim: String(x.UserID || '').trim().slice(-2), CardNo: String(x.CardNo || '').trim() })),
        eventos: eventosCrus.get(device.id) || [],
      };
    } catch (e) {
      out.cru = { erro: erro(e) };
    }
  }
  // Últimos 7 dias por método/erro: senha (0/21/26) já abriu alguma vez neste aparelho?
  try {
    const agora = Math.floor(Date.now() / 1000);
    const regs = await buscarNaJanela(device, agora - 7 * 86400, agora + 600);
    const contagem = {};
    for (const r of regs) {
      const k = `m${r.Method}/e${r.ErrorCode}/s${r.Status}`;
      contagem[k] = (contagem[k] || 0) + 1;
    }
    out.log7d = { total: regs.length, contagem };
  } catch (e) {
    out.log7d = { erro: erro(e) };
  }
  return out;
}

/** Remoção (comando ou varredura): cartões de um ID de credencial saem junto — melhor esforço, com log. */
async function removerCartoesNaRemocao(device, userId) {
  if (!ID_DE_CREDENCIAL.test(String(userId))) return;
  const r = await removerCartoesDoUsuario(device, String(userId));
  if (!r.ok) console.log(`[agente] ${device.nome}: cartões de ${mascararId(userId)} não conferidos na remoção (${r.motivo})`);
}

/** VALIDADO ao vivo: array vai como query-param (?UserIDList[0]=id), não JSON. */
async function removerUsuario(device, cmd) {
  memoriaCadastros.esquecer(device.id, String(cmd.faceId));
  const idLog = mascararId(cmd.faceId);
  const res = await lanRequest(
    device,
    'GET',
    `/cgi-bin/AccessUser.cgi?action=removeMulti&UserIDList[0]=${encodeURIComponent(cmd.faceId)}`,
  );
  // 200 com "Error" no corpo é recusa: não pode contar como removido, senão
  // a nuvem dá o acesso por encerrado com o rosto ainda no aparelho.
  let r = okFromCgi(res);
  // Retentativa de lote (cmd.estrito): corpo que não é "OK" (HTML de login) não confirma nada.
  if (r.ok && cmd.estrito && !/^\s*OK\b/i.test(String(res.raw || ''))) {
    r = { ok: false, statusCode: res.status, error: 'resposta não interpretável do aparelho' };
  }
  // PIN/QR: a credencial sai inteira — cartão (QR) que tenha sobrado com o ID.
  if (r.ok) {
    await removerCartoesNaRemocao(device, cmd.faceId);
    return r;
  }
  // A8 (blindagem): remover quem NÃO existe no aparelho responde erro em alguns
  // firmwares. Confere: se o usuário não está lá, conta como removido (senão
  // vira falha eterna na fila). Leitura não confiável → mantém o erro.
  try {
    const leitura = await lerUsuarioDahua(lanRequest, device, String(cmd.faceId));
    if (leitura.lido && !leitura.usuario) {
      console.log(`[agente] ${device.nome}: remoção de ${idLog} respondeu erro, mas o usuário não está no aparelho — conta como removido`);
      await removerCartoesNaRemocao(device, cmd.faceId);
      return { ok: true, jaAusente: true };
    }
  } catch (e) {
    console.log(`[agente] ${device.nome}: falha ao conferir remoção de ${idLog} (${mascararTexto((e && e.message) || e)})`);
  }
  return r;
}

// ---------- Modo de verificação do terminal (senha/cartão além do rosto) ----------

// AccessControl[0].Method (Dahua HTTP API): 32 = cartão ou rosto ou senha;
// 35 = cartão ou digital ou rosto ou senha. Só esses dois aceitam senha E cartão
// junto do rosto — qualquer outro valor (ex.: só rosto) recusa o PIN.
const METODOS_COM_SENHA_E_CARTAO = new Set([32, 35]);
const METODO_AJUSTADO = 35;
const CGI_ACCESS_CONTROL = '/cgi-bin/configManager.cgi?action=getConfig&name=AccessControl';

/** Lê o Method; ok:false se a resposta não traz um número (nunca inventa o estado). */
async function lerModoVerificacao(device) {
  const res = await lanRequest(device, 'GET', CGI_ACCESS_CONTROL);
  if (!(res.status >= 200 && res.status < 300)) {
    return { ok: false, statusCode: res.status, error: `o aparelho recusou a leitura do modo (HTTP ${res.status})` };
  }
  const achado = /^\s*table\.AccessControl\[0\]\.Method\s*=\s*(\d+)\s*$/m.exec(String(res.raw || ''));
  const bruto = achado && achado[1];
  if (!bruto) {
    return { ok: false, error: 'resposta do aparelho sem o modo de verificação (AccessControl[0].Method)' };
  }
  return { ok: true, aceitaSenhaCartao: METODOS_COM_SENHA_E_CARTAO.has(Number(bruto)) };
}

/** 'ler' nunca altera o aparelho; 'ajustar' grava Method=35, relê e devolve o estado novo. */
async function modoVerificacao(device, cmd) {
  const acao = cmd && cmd.acao;
  if (acao === 'ler') return lerModoVerificacao(device);
  if (acao !== 'ajustar') return { ok: false, error: `ação desconhecida: ${acao}` };
  const set = await lanRequest(
    device,
    'GET',
    `/cgi-bin/configManager.cgi?action=setConfig&AccessControl[0].Method=${METODO_AJUSTADO}`,
  );
  const aceito = set.status >= 200 && set.status < 300 && /^\s*OK/i.test(String(set.raw || ''));
  if (!aceito) {
    return { ok: false, statusCode: set.status, error: `o aparelho recusou o ajuste do modo (HTTP ${set.status})` };
  }
  const lido = await lerModoVerificacao(device);
  if (lido.ok && !lido.aceitaSenhaCartao) {
    return { ok: false, error: 'o aparelho respondeu OK mas o modo não mudou' };
  }
  return lido;
}

async function capturarSnapshot(device) {
  // Não mexe no LED: ligar/desligar a cada foto (e a cada quadro do preview)
  // fazia o LED do aparelho piscar o tempo todo. O aparelho fica no
  // automático dele.
  const res = await lanRequest(device, 'GET', '/cgi-bin/snapshot.cgi?channel=1');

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

// Teto de registros pedidos numa listagem. Resposta com este número de
// registros (ou mais) pode ter sido cortada pelo aparelho: não é lista completa.
const LIMITE_LISTAGEM_USUARIOS = 5000;

/**
 * A varredura de fantasmas na nuvem usa esta lista para decidir REMOÇÕES.
 * Por isso a regra aqui é: só `ok:true` quando a resposta do aparelho foi
 * lida de verdade e está COMPLETA.
 *
 * Evidência de campo (SS 3530 MF FACE W, firmware 2.000.00IB009.0.R, Boa
 * Vista, comando diag_listagem em 15/12): o RPC2 `UserInfo.getCount` responde
 * HTTP 200 "Method not found!" — esse firmware não tem método UserInfo no
 * RPC2 (por isso a listagem antiga sempre falhava). O que funciona é
 * `recordFinder.cgi?action=find&name=AccessUserInfo`, que devolve os
 * registros no formato INI (`found=N`, `records[i].UserID=...`).
 *
 * Garantias: lista possivelmente incompleta (registros >= teto, ou `found`
 * maior que o parseado) → `ok:false`; resposta que não dá para interpretar
 * (HTML de login, corpo vazio, erro) → `ok:false`, nunca lista vazia. Só um
 * `found=0` explícito vira `ok:true` com lista vazia.
 */
async function listarUsuarios(device) {
  const res = await lanRequest(
    device,
    'GET',
    `/cgi-bin/recordFinder.cgi?action=find&name=AccessUserInfo&count=${LIMITE_LISTAGEM_USUARIOS}`
  );
  if (!ok2xxCgi(res)) {
    return {
      ok: false,
      statusCode: res.status,
      error: `Falha ao listar usuários (recordFinder AccessUserInfo): status ${res.status} ${mascararTexto(trecho(res))}`,
    };
  }
  const raw = String(res.raw || '');
  const regs = parseDahuaINI(raw);
  const achados = [...raw.matchAll(/^\s*(?:found|totalCount)=(\d+)\s*$/gim)].map((m) => Number(m[1]));
  const declarado = achados.length ? Math.max(...achados) : null;
  if (declarado === null && regs.length === 0) {
    return {
      ok: false,
      statusCode: res.status,
      error: `Resposta não interpretável do aparelho ao listar usuários (recordFinder AccessUserInfo): ${mascararTexto(trecho(res))}`,
    };
  }
  if (regs.length >= LIMITE_LISTAGEM_USUARIOS || (declarado !== null && declarado > regs.length)) {
    return {
      ok: false,
      statusCode: res.status,
      error: `lista possivelmente incompleta (${regs.length} registros lidos, aparelho declara ${declarado === null ? 'n/d' : declarado}, teto ${LIMITE_LISTAGEM_USUARIOS})`,
    };
  }
  const ids = new Set();
  for (const r of regs) {
    const id = r && r.UserID ? String(r.UserID).trim() : '';
    if (id && id !== 'FFFFFF') ids.add(id);
  }
  return { ok: true, userIds: [...ids] };
}

// Remoção em lote: o SS 3530 (fw 2.000.00IB009.0.R) não tem UserInfo no RPC2
// ("Method not found!"); usa o mesmo CGI da remoção unitária, em lotes pequenos.
const LOTE_REMOCAO = 10;
const MAX_REMOCAO_POR_COMANDO = 100; // cabe no prazo de 20 s do despacho

const ORCAMENTO_REMOCAO_MS = 18000;
const FOLGA_PRAZO_MS = 2000;

async function removerUsuarios(device, cmd) {
  const todos = [...new Set((cmd.faceIds || []).filter(Boolean).map(String))];
  if (todos.length === 0) {
    return { ok: true, removidos: 0, falharam: [] };
  }
  const limitado = todos.length > MAX_REMOCAO_POR_COMANDO;
  const userIds = limitado ? todos.slice(0, MAX_REMOCAO_POR_COMANDO) : todos;
  for (const id of userIds) memoriaCadastros.esquecer(device.id, id);
  const restante = cmd && typeof cmd._prazoRestanteMs === 'function' ? cmd._prazoRestanteMs() : null;
  const fim = Date.now() + (restante === null ? ORCAMENTO_REMOCAO_MS : Math.max(0, restante - FOLGA_PRAZO_MS));
  const estourou = () => Date.now() >= fim;
  let removidos = 0;
  const falharam = [];
  const parcial = (error) => ({ ok: false, removidos, falharam, error });
  for (let i = 0; i < userIds.length; i += LOTE_REMOCAO) {
    const lote = userIds.slice(i, i + LOTE_REMOCAO);
    if (estourou()) return parcial('prazo; o restante fica para a próxima rodada');
    const query = lote.map((id, k) => `UserIDList[${k}]=${encodeURIComponent(id)}`).join('&');
    let res;
    try {
      res = await lanRequest(device, 'GET', `/cgi-bin/AccessUser.cgi?action=removeMulti&${query}`);
    } catch (e) {
      // Timeout/queda: devolve a contagem em vez de lançar (ela chega à nuvem).
      return parcial(`Falha ao remover lote de usuários (${removidos} removidos antes): ${mascararTexto((e && e.message) || e)}`);
    }
    // Sucesso do CGI Dahua = corpo "OK"; 200 com "Error"/HTML não confirma nada.
    let r = okFromCgi(res);
    if (r.ok && !/^\s*OK\b/i.test(String(res.raw || ''))) {
      r = { ok: false, error: `resposta não interpretável do aparelho: ${mascararTexto(trecho(res))}` };
    }
    if (r.ok) {
      removidos += lote.length;
      // PIN/QR (varredura de fantasmas): credencial órfã sai com o cartão (QR).
      for (const id of lote) await removerCartoesNaRemocao(device, id);
      continue;
    }
    // Lote recusado: tenta um a um (removerUsuario trata "ausente = removido").
    for (const id of lote) {
      if (estourou()) return parcial('prazo; o restante fica para a próxima rodada');
      let um;
      try {
        um = await removerUsuario(device, { faceId: id, estrito: true });
      } catch (e) {
        return parcial(`Falha ao remover ${mascararId(id)} (${removidos} removidos antes): ${mascararTexto((e && e.message) || e)}`);
      }
      if (um && um.ok) removidos += 1;
      else falharam.push(id);
    }
  }
  if (falharam.length > 0) {
    return parcial(`${falharam.length} usuário(s) não removido(s) pelo aparelho`);
  }
  if (limitado) return parcial(`lote limitado a ${MAX_REMOCAO_POR_COMANDO}; o restante fica para a próxima rodada`);
  return { ok: true, removidos, falharam: [] };
}

/** " — <mensagem de erro do RPC2>" quando o aparelho mandou uma, senão ''. */
function erroRpc2(data) {
  const msg = data && data.error && (data.error.message || data.error.code);
  return msg ? ` — ${String(msg).slice(0, 120)}` : '';
}

/** Começo do corpo cru, para o log/erro dizer o que o aparelho respondeu. */
function trecho(res) {
  const raw = String((res && res.raw) || '').replace(/\s+/g, ' ').trim();
  return raw ? `"${raw.slice(0, 80)}"` : '(corpo vazio)';
}

// ---------- Iluminação / snapshot com Digest (preview ao vivo) ----------

/** Altera o modo de iluminação (LED/Flash) do dispositivo (Manual = ligado, Auto = automático). */
async function setDeviceLightingMode(device, mode) {

  if (mode === 'Manual') {
    try {
      // 1. Garante que a câmera principal está no modo Colorido para que a foto do cadastro seja em cores
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&VideoInOptions[0].DayNightColor=0');
      // 2. Desativa o canal secundário (infravermelho) para evitar conflitos de iluminação
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&Lighting[1][0].Mode=Off');
      // 3. Define o canal principal (LED branco) como Manual
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&Lighting[0][0].Mode=Manual');
      // 4. Define a intensidade do LED branco para 100% (ligado)
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&Lighting[0][0].MiddleLight[0].Light=100');
      console.log(`[agente] ${device.nome}: LED branco ativado com sucesso (Manual, 100%)`);
    } catch (err) {
      console.error(`[agente] ${device.nome}: falha ao ativar LED branco:`, err.message || err);
    }
  } else {
    try {
      // Restaura as configurações padrão do dispositivo (Auto)
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&Lighting[0][0].Mode=Auto');
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&Lighting[0][0].MiddleLight[0].Light=0');
      await lanRequest(device, 'GET', '/cgi-bin/configManager.cgi?action=setConfig&Lighting[1][0].Mode=Auto');
      console.log(`[agente] ${device.nome}: LED branco restaurado para automatico`);
    } catch (err) {
      console.error(`[agente] ${device.nome}: falha ao restaurar LED branco:`, err.message || err);
    }
  }
}

/** GET snapshot reutilizando o nonce do Digest (evita o 401 a cada quadro). */
function snapshotComDigest(device, st) {
  const reqPath = '/cgi-bin/snapshot.cgi?channel=1';
  const user = device.api_user || 'admin';
  const pass = device.api_password || 'admin';
  const fetchOne = (authHeader) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: device.ip,
          port: device.porta,
          path: reqPath,
          method: 'GET',
          headers: authHeader ? { Authorization: authHeader } : {},
        },
        (r) => {
          const chunks = [];
          r.on('data', (c) => chunks.push(c));
          r.on('end', () =>
            resolve({
              status: r.statusCode,
              wa: r.headers['www-authenticate'],
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on('error', reject);
      req.setTimeout(lanTimeoutMs, () => req.destroy(new Error('timeout')));
      req.end();
    });

  return (async () => {
    if (st.realm) {
      st.nc = (st.nc || 0) + 1;
      const r = await fetchOne(computeDigest(user, pass, 'GET', reqPath, st));
      if (r.status === 200) return r.body; // nonce ainda válido (1 req/quadro)
      if (r.status === 401 && r.wa) {
        parseChallengeInto(r.wa, st);
        st.nc = 1;
        return (await fetchOne(computeDigest(user, pass, 'GET', reqPath, st)))
          .body;
      }
    }
    const c = await fetchOne(null); // primeiro acesso: dispara o 401
    if (c.status === 200) return c.body;
    parseChallengeInto(c.wa || '', st);
    st.nc = 1;
    return (await fetchOne(computeDigest(user, pass, 'GET', reqPath, st))).body;
  })();
}

// ---------- Interfone (comando interfone_config) ----------
// O protocolo e as regras moram em ./dahua-interfone.js (NÃO validado em
// aparelho). Aqui só entram o lanRequest deste driver e o prazo do comando.

function contextoInterfone(cmd) {
  return {
    lanRequest,
    lanTimeoutMs,
    restanteDoPrazo: () => restanteDoPrazo(cmd),
    // Abrir porta esperando atrás deste comando (ver core/despacho.js): cede entre as gravações.
    haUrgenteNaFila: () => !!(cmd && typeof cmd._haUrgenteNaFila === 'function' && cmd._haUrgenteNaFila()),
  };
}

function configurarInterfone(device, entrada, cmd) {
  return interfone.configurarInterfone(device, entrada, contextoInterfone(cmd));
}

// ---------- Contrato: escutar (stream de eventos de acesso) ----------
//
// Aparelhos Dahua/Intelbras não fazem push HTTP para uma URL: eles MANTÊM um
// stream (multipart) em /cgi-bin/eventManager.cgi?action=attach. Assinamos
// esse stream e, a cada rosto reconhecido (evento _DoorFace_ com UserID !=
// FFFFFF), repassamos o evento cru para `aoEvento`; a cada abertura por
// senha/cartão/QR (evento AccessControl), `{ UserID, metodo }` (ver
// `consumeDahuaEvents`). Quem chama (hoje index.js, na Supervisor da tarefa 6)
// decide o que fazer com o evento — aqui só falamos o protocolo do aparelho.

/**
 * Abre o stream e mantém reconectando enquanto ninguém chamar `parar()`. O
 * aparelho fecha a conexão periodicamente — é esperado, não é erro; por isso
 * o loop reabre sempre (com uma pausa curta) até ser parado.
 *
 * `opcoes.aoConectar` (ver comentário do contrato no topo do arquivo): chamada
 * no primeiro byte recebido de CADA conexão bem-sucedida (inclusive a
 * primeira). Quem orquestra decide se/quando agir sobre isso.
 */
// Versões até 2026.09.24.1 ligavam o LED branco em "Manual, 100%" durante o
// preview e podiam deixá-lo assim (agente reiniciado no meio). Uma vez por
// aparelho, a cada partida do agente, devolve a iluminação ao automático.
const ledRestaurado = new Set();

function escutar(device, aoEvento, opcoes = {}) {
  const aoConectarDeQuemChama = opcoes.aoConectar;
  if (!ledRestaurado.has(device.id)) {
    ledRestaurado.add(device.id);
    setDeviceLightingMode(device, 'Auto').catch(() => {});
  }
  let parado = false;
  // Com o aparelho fora do ar o laço tenta de novo a cada 5 s: a queda é
  // logada UMA vez e a recuperação UMA vez (ver comum/queda.js). Antes a
  // flag era zerada logo depois do catch e a mesma linha saía a cada 5 s.
  const aviso = criarAvisoDeQueda();
  const aoConectar = () => {
    aviso.voltou(`[agente] ${device.nome}: stream de eventos restabelecido`);
    if (aoConectarDeQuemChama) aoConectarDeQuemChama();
  };
  // Conexão em curso, para `parar()` poder encerrá-la (ver abaixo).
  const controle = { req: null };
  (async () => {
    while (!parado) {
      const inicio = Date.now();
      let fim = { erro: false, recebeuDados: false };
      try {
        const r = await dahuaAttachOnce(device, aoEvento, aoConectar, controle);
        fim.recebeuDados = !!(r && r.recebeuDados);
      } catch (err) {
        fim.erro = true;
        if (!parado) {
          aviso.caiu(
            `[agente] ${device.nome}: stream de eventos caiu (${err.message || err}); ` +
              `tentando reabrir a cada ${Math.round(pausaAposErroMs / 1000)}s (novo aviso só quando voltar)`,
          );
        }
      }
      if (parado) break;
      // Fim limpo de um stream que durou (o fechamento periódico normal do
      // aparelho): reabre NA HORA (cada segundo de pausa é uma janela em que
      // um acesso não chega ao vivo). Fim limpo logo após abrir: espera o que
      // falta para 5 s desde a abertura. Erro: pausa de 5 s.
      const pausa = pausaAntesDeReabrir({ ...fim, duracaoMs: Date.now() - inicio });
      if (pausa > 0) await sleep(pausa);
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

/**
 * Quanto esperar antes de reabrir o stream. Depois de um fim LIMPO de um
 * stream que funcionou (recebeu dados e durou ao menos
 * `duracaoMinimaStreamMs`), espera só o que FALTA para `pausaAposErroMs`
 * desde a abertura: o fechamento periódico normal (stream de minutos) reabre
 * na hora, mas um firmware que aceita o attach e fecha limpo logo em seguida
 * não vira uma reconexão por segundo — a taxa fica limitada a uma abertura a
 * cada 5 s. Erro, "fim limpo" imediato ou sem nunca ter recebido nada: pausa
 * cheia.
 */
function pausaAntesDeReabrir({ erro, recebeuDados, duracaoMs }) {
  if (erro) return pausaAposErroMs;
  if (recebeuDados && duracaoMs >= duracaoMinimaStreamMs) {
    return Math.max(0, pausaAposErroMs - duracaoMs);
  }
  return pausaAposErroMs;
}

/** Abre UMA conexão de streaming (resolve com `{ recebeuDados }` quando o
 *  aparelho a encerra). `aoConectar`, se passado, é chamado uma única vez no
 *  primeiro byte. `controle.req` aponta para a requisição em curso. */
function dahuaAttachOnce(device, aoEvento, aoConectar, controle = {}) {
  return new Promise((resolve, reject) => {
    const user = device.api_user || 'admin';
    const pass = device.api_password || 'admin';
    const path = '/cgi-bin/eventManager.cgi?action=attach&codes=[All]';

    // 1) Desafio Digest (o attach exige autenticação por header).
    const challenge = http.request(
      { host: device.ip, port: device.porta, path, method: 'GET' },
      (cres) => {
        cres.resume();
        if (cres.statusCode !== 401) {
          return reject(new Error(`desafio inesperado: HTTP ${cres.statusCode}`));
        }
        const wa = cres.headers['www-authenticate'] || '';
        if (!/digest/i.test(wa)) return reject(new Error('aparelho não pediu Digest'));
        const authHeader = buildDigestHeader(user, pass, 'GET', path, wa);

        // 2) Conexão de streaming autenticada (sem timeout: fica aberta).
        const stream = http.request(
          {
            host: device.ip,
            port: device.porta,
            path,
            method: 'GET',
            headers: { Authorization: authHeader },
          },
          (sres) => {
            if (sres.statusCode !== 200) {
              sres.resume();
              return reject(new Error(`attach HTTP ${sres.statusCode}`));
            }
            let buf = '';
            let recebeuDados = false;
            sres.setEncoding('utf8');
            sres.on('data', (chunk) => {
              if (!recebeuDados) {
                recebeuDados = true;
                if (aoConectar) aoConectar();
              }
              guardarEventoCru(device, chunk);
              buf += chunk;
              buf = consumeDahuaEvents(buf, aoEvento);
              // Trava de segurança contra evento gigante/parcial sem fim.
              if (buf.length > 1_000_000) buf = buf.slice(-100_000);
            });
            sres.on('end', () => resolve({ recebeuDados }));
            sres.on('error', reject);
            // Conexão fechada sem `end` nem `error` (ex.: `parar()` destruiu
            // a requisição): sem isto a Promise nunca resolvia e o laço de
            // `escutar` ficava pendurado para sempre. Depois de `end`/`error`
            // este reject não tem efeito (a Promise já está decidida).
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
    challenge.setTimeout(lanTimeoutMs, () =>
      challenge.destroy(new Error('timeout no desafio')),
    );
    challenge.end();
  });
}

// Bancada do QR: últimos blocos crus do stream (fora batimento), só em memória
// e só devolvidos pelo diagnóstico `diag_credencial` com `cru`. Senha sempre
// mascarada; cartão só aparece em leitura RECUSADA (não é credencial válida).
const eventosCrus = new Map();
function guardarEventoCru(device, chunk) {
  try {
    const txt = String(chunk || '');
    if (!/Code=/.test(txt) || /Code=(Heartbeat|NTPAdjustTime|TimeChange|VideoMotion)/i.test(txt)) return;
    let limpo = txt.replace(/("(?:Password|Pwd|SuperPassword)"\s*:\s*")[^"]*(")/gi, '$1***$2');
    if (!/"ErrorCode"\s*:\s*[1-9]/.test(limpo)) limpo = limpo.replace(/("CardNo"\s*:\s*")[^"]*(")/gi, '$1***$2');
    const lista = eventosCrus.get(device.id) || [];
    lista.push({ t: new Date().toISOString(), bloco: limpo.replace(/\s+/g, ' ').slice(0, 900) });
    while (lista.length > 40) lista.shift();
    eventosCrus.set(device.id, lista);
  } catch {
    /* diagnóstico nunca derruba o stream */
  }
}

// PIN/QR no facial: `Method` do evento AccessControl / do registro do log
// (AccessControlCardRec) → como a pessoa passou. 15 = rosto (o ao vivo já vem
// pelo _DoorFace_). Método fora da tabela → null (4 é abertura remota na
// tabela da Dahua, não cartão).
const METODO_POR_METHOD = {
  0: 'senha',
  21: 'senha',
  26: 'senha',
  1: 'cartao',
  14: 'qr',
  43: 'qr',
  15: 'face',
};

function metodoDoMethod(method) {
  const s = method === undefined || method === null ? '' : String(method).trim();
  if (!/^\d+$/.test(s)) return null;
  return Object.prototype.hasOwnProperty.call(METODO_POR_METHOD, Number(s)) ? METODO_POR_METHOD[Number(s)] : null;
}

/**
 * Abertura por senha/cartão/QR no evento ao vivo `AccessControl`: só a de
 * SUCESSO (Status 1, ErrorCode 0 — ausente conta como 0, mesmo critério do
 * replay e de `forwardAccessEvent`) e com UserID. Rosto (Method 15) é
 * ignorado: o mesmo acesso já chegou como `_DoorFace_` — contar os dois
 * duplicaria a passagem. Devolve só `{ UserID, metodo }`: o número do
 * cartão/QR e a senha nunca saem daqui.
 */
function acessoPorCredencial(dados) {
  if (!dados || typeof dados !== 'object') return null;
  if (Number(dados.Status) !== 1) return null;
  if (dados.ErrorCode != null && String(dados.ErrorCode).trim() !== '0') return null;
  const userId = dados.UserID === undefined || dados.UserID === null ? '' : String(dados.UserID).trim();
  if (!userId) return null;
  const metodo = metodoDoMethod(dados.Method);
  if (!metodo || metodo === 'face') return null;
  return { UserID: userId, metodo };
}

// Códigos do stream que viram acesso. `AccessControl;` com o `;` para não
// pegar outro código que só comece igual.
const CODIGO_ROSTO = 'Code=_DoorFace_';
const CODIGO_CREDENCIAL = 'Code=AccessControl;';

function proximoCodigo(buf) {
  const iRosto = buf.indexOf(CODIGO_ROSTO);
  const iCred = buf.indexOf(CODIGO_CREDENCIAL);
  if (iRosto < 0 && iCred < 0) return null;
  if (iCred < 0 || (iRosto >= 0 && iRosto < iCred)) return { i: iRosto, codigo: CODIGO_ROSTO };
  return { i: iCred, codigo: CODIGO_CREDENCIAL };
}

/**
 * Consome eventos completos do buffer (separados por --myboundary) e devolve o
 * trecho final ainda incompleto. Processa o reconhecimento facial (_DoorFace_,
 * repassado cru como sempre) e a abertura por senha/cartão/QR (AccessControl,
 * repassada como `{ UserID, metodo }` — ver `acessoPorCredencial`), na ordem
 * em que chegaram.
 */
function consumeDahuaEvents(buf, onData) {
  let restante = buf;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const prox = proximoCodigo(restante);
    if (!prox) break;
    const iData = restante.indexOf('data=', prox.i);
    if (iData < 0) break; // cabeçalho chegou, corpo ainda não
    const iChave = restante.indexOf('{', iData);
    if (iChave < 0) break;
    const fim = fimDoObjetoJson(restante, iChave);
    if (fim < 0) break; // JSON pela metade: espera o resto do chunk
    const bruto = restante.slice(iChave, fim);
    restante = restante.slice(fim);
    try {
      const dados = JSON.parse(bruto);
      if (prox.codigo === CODIGO_ROSTO) {
        onData(dados);
      } else {
        const acesso = acessoPorCredencial(dados);
        if (acesso) onData(acesso);
      }
    } catch {
      /* JSON inválido — ignora */
    }
  }
  // Sem acesso pendente à vista, guarda só o trecho depois do último boundary:
  // o resto é heartbeat/evento de outro tipo e faria o buffer crescer à toa.
  if (!proximoCodigo(restante)) {
    const ultimo = restante.lastIndexOf('--myboundary');
    if (ultimo > 0) restante = restante.slice(ultimo);
  }
  return restante;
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

// ---------- Contrato: buscarDesde (replay do log interno) ----------
//
// Confirmado em campo no SS 3530 MF (24/09): recordFinder.cgi devolve o log de
// acesso em formato INI (records[i].Campo=valor), do MAIS ANTIGO ao mais novo,
// e CORTA em 1024 registros qualquer que seja o `count`; `offset` e
// `condition.*` são ignorados. Com o log acima de 1024 passagens, "pegar um
// lote grande e filtrar por RecNo" nunca via as passagens novas — o replay
// dizia "sem novidade" e a entrada feita offline sumia.
//
// O que o firmware respeita é o filtro `StartTime`/`EndTime` (epoch em
// segundos, sobre o CreateTime). Então buscamos por JANELA DE HORÁRIO: se a
// resposta vier cheia (1024), a janela é dividida ao meio e cada metade é
// buscada de novo, da mais nova para a mais antiga — parando assim que
// aparece um registro já processado (RecNo <= marca).
//
// Limite conhecido: passagens com CreateTime fora da janela (queda maior que
// JANELA_PASSADO_S, ou aparelho que voltou com o relógio em 2000 após perder
// energia) não são recuperadas.
const CORTE_DO_APARELHO = 1024;
const JANELA_PASSADO_S = 7 * 24 * 3600;
const JANELA_FUTURO_S = 24 * 3600; // tolera relógio do aparelho adiantado
const PROFUNDIDADE_MAX = 16; // 8 dias / 2^16 ≈ 10 s por fatia

function recNo(r) {
  return parseInt(r.RecNo, 10) || 0;
}

function janelaPadrao() {
  const agora = Math.floor(Date.now() / 1000);
  return { ini: agora - JANELA_PASSADO_S, fim: agora + JANELA_FUTURO_S };
}

async function buscarNaJanela(device, ini, fim) {
  const res = await lanRequest(
    device,
    'GET',
    `/cgi-bin/recordFinder.cgi?action=find&name=AccessControlCardRec&StartTime=${ini}&EndTime=${fim}&count=${CORTE_DO_APARELHO}`,
  );
  return parseDahuaINI(String(res.raw || ''));
}

/**
 * Registros com RecNo > marca dentro de [ini, fim]. Devolve também o menor
 * RecNo visto, para a metade mais antiga ser pulada quando a mais nova já
 * alcançou a marca.
 */
async function coletarDesde(device, ini, fim, marca, prof = 0) {
  const registros = await buscarNaJanela(device, ini, fim);
  const menor = registros.reduce((m, r) => Math.min(m, recNo(r)), Infinity);
  if (registros.length < CORTE_DO_APARELHO || fim - ini < 2 || prof >= PROFUNDIDADE_MAX) {
    if (registros.length >= CORTE_DO_APARELHO) {
      console.log(`[agente] ${device.nome}: log do aparelho cheio mesmo numa fatia de ${fim - ini}s; algumas passagens podem ficar de fora.`);
    }
    return { registros: registros.filter((r) => recNo(r) > marca), menor };
  }
  const meio = Math.floor((ini + fim) / 2);
  const novos = await coletarDesde(device, meio + 1, fim, marca, prof + 1);
  if (novos.menor <= marca) return novos;
  const antigos = await coletarDesde(device, ini, meio, marca, prof + 1);
  return {
    registros: [...antigos.registros, ...novos.registros],
    menor: Math.min(antigos.menor, novos.menor),
  };
}

/** Maior RecNo dentro de [ini, fim] (0 se a janela está vazia). */
async function maiorRecNo(device, ini, fim, prof = 0) {
  const registros = await buscarNaJanela(device, ini, fim);
  if (registros.length === 0) return 0;
  if (registros.length < CORTE_DO_APARELHO || fim - ini < 2 || prof >= PROFUNDIDADE_MAX) {
    return registros.reduce((m, r) => Math.max(m, recNo(r)), 0);
  }
  const meio = Math.floor((ini + fim) / 2);
  const nova = await maiorRecNo(device, meio + 1, fim, prof + 1);
  return nova || maiorRecNo(device, ini, meio, prof + 1);
}

// Até a versão 2026.09.24 a marca era lida com o corte de 1024 e ficou
// travada abaixo do RecNo real. Tratá-la como verdadeira reenviaria, na
// primeira recuperação, passagens que o stream ao vivo já tinha mandado.
// Por isso cada aparelho tem a marca REESTABELECIDA uma vez pela busca por
// janela (sem replay) antes de voltar a recuperar passagens offline.
const MARCAS_POR_JANELA_FILE = 'dahua-marca-por-janela.json';
let marcasPorJanela = null;

function marcaConfiavel(deviceId) {
  if (!marcasPorJanela) marcasPorJanela = new Set(lerJson(MARCAS_POR_JANELA_FILE, []));
  return marcasPorJanela.has(deviceId);
}

function registrarMarcaPorJanela(deviceId, valor) {
  setBaseline(deviceId, valor);
  if (marcaConfiavel(deviceId)) return;
  marcasPorJanela.add(deviceId);
  try {
    gravarJsonAtomico(MARCAS_POR_JANELA_FILE, [...marcasPorJanela]);
  } catch (e) {
    console.error(`[agente] falha ao salvar ${MARCAS_POR_JANELA_FILE}: ${e.message || e}`);
  }
}

/**
 * Não fala com a nuvem: só lê o log interno e devolve os eventos válidos
 * (com UserID, sem tentativa negada no próprio aparelho) desde `marca`
 * (RecNo), mais a nova marca-d'água candidata (maior RecNo lido). Quem
 * chama decide até onde persistir a marca — se algum envio falhar, deve
 * represar no `_marca` do último confirmado (ver index.js
 * `syncDeviceOfflineLogs`), para o próximo ciclo tentar de novo.
 *
 * `marca === undefined` (device nunca visto): devolve `eventos: []` — a
 * primeira leitura só ESTABELECE a marca d'água, sem reprocessar o
 * histórico inteiro do aparelho como se fossem acessos novos.
 *
 * `logVazio: true` distingue "aparelho sem NENHUM registro no log interno"
 * (nada a propor, `novaMarca` não avança) de "há registros, mas nenhum novo
 * além de `marca`" — index.js usa os dois para logar mensagens distintas.
 */
async function buscarDesde(device, marca) {
  const { ini, fim } = janelaPadrao();
  if (marca === undefined || !marcaConfiavel(device.id)) {
    const maior = await maiorRecNo(device, ini, fim);
    if (!maior) return { eventos: [], novaMarca: marca, logVazio: true };
    registrarMarcaPorJanela(device.id, Math.max(maior, marca || 0));
    return { eventos: [], novaMarca: Math.max(maior, marca || 0) };
  }
  const { registros: janela } = await coletarDesde(device, ini, fim, marca);
  if (janela.length === 0) return { eventos: [], novaMarca: marca };
  const maxRecNo = janela.reduce((m, r) => Math.max(m, recNo(r)), marca);

  return { eventos: eventosDoReplay(device, janela), novaMarca: maxRecNo };
}

/**
 * Registro do log para a linha de diagnóstico: sem senha, sem número do
 * cartão/QR e com o UserID mascarado se for um PIN (PIN/QR no facial — uma
 * tentativa de senha errada também cai aqui, com o que foi digitado).
 */
function registroParaLog(r) {
  const c = { ...r };
  delete c.Password;
  if (c.CardNo) c.CardNo = '***';
  if (c.UserID) c.UserID = mascararId(String(c.UserID).trim());
  return JSON.stringify(c).slice(0, 300);
}

/**
 * Registros do log (AccessControlCardRec) → eventos para a nuvem.
 *
 * O log interno guarda TAMBÉM as tentativas NEGADAS pelo aparelho
 * (ErrorCode != 0, ex.: 16 = sem saldo/na regra). Reenviar negada como
 * acesso corrompe a auditoria (vira "entrada" falsa na nuvem). Só
 * passagens de sucesso (ErrorCode 0/ausente) com UserID viram evento.
 *
 * PIN/QR no facial: cada evento leva `metodo` pelo `Method` do registro
 * (senha/cartão/QR); sem `Method` ou fora da tabela, 'face' (como sempre foi).
 * O número do cartão/QR não segue no evento.
 */
function eventosDoReplay(device, janela) {
  const negadoNoAparelho = (r) =>
    r.ErrorCode != null && String(r.ErrorCode).trim() !== '0';
  // Diagnóstico: loga o que foi pulado, em vez de sumir calado.
  for (const r of janela) {
    if (!r.UserID || r.UserID.trim() === '') {
      console.log(
        `[agente] ${device.nome}: registro offline IGNORADO (sem UserID): ${registroParaLog(r)}`,
      );
    } else if (negadoNoAparelho(r)) {
      console.log(
        `[agente] ${device.nome}: registro offline IGNORADO (negado no aparelho, ErrorCode ${r.ErrorCode}): ${registroParaLog(r)}`,
      );
    }
  }
  return janela
    .filter((r) => r.UserID && r.UserID.trim() !== '' && !negadoNoAparelho(r))
    .sort((a, b) => parseInt(a.RecNo, 10) - parseInt(b.RecNo, 10))
    .map((r) => ({
      UserID: r.UserID,
      Similarity: 100,
      timestamp: dahuaEpochToISO(r.CreateTime),
      _marca: parseInt(r.RecNo, 10),
      metodo: metodoDoMethod(r.Method) || 'face',
    }));
}

// ---------- Extra: avança a marca d'água enquanto online (não é do contrato) ----------
//
// Enquanto o aparelho está ONLINE de forma estável, a stream ao vivo já
// encaminha cada acesso — aqui só mantemos a marca d'água (maior RecNo) atual,
// para que o PRÓXIMO reconnect só reprocesse a janela realmente offline, e não
// os eventos que a stream já pegou. Só avança; nunca reencaminha. Throttle de
// 10 min (a leitura do log é um lote; não faz sentido a cada heartbeat).
//
// O guard "recovery de log offline em curso" NÃO mora aqui (ver comentário no
// topo do arquivo) — quem chama (index.js) só invoca esta função fora dessa
// janela, usando o Set genérico que ele próprio mantém.
const lastBaselineAdvance = new Map();
const BASELINE_ADVANCE_INTERVAL_MS = 10 * 60 * 1000; // 10 min

async function advanceBaselineWhileOnline(device, force = false) {
  const agora = Date.now();
  // Throttle: 10 min no caso ocioso; 10s logo após um evento ao vivo (force).
  // Mesmo no force coalescemos rajadas de reconhecimentos (o fetch é do log
  // inteiro) — 10s continua bem abaixo da janela de dedup (20s), então nenhum
  // evento ao vivo fica "descoberto" tempo suficiente para ser reenviado.
  const minIntervalo = force ? 10 * 1000 : BASELINE_ADVANCE_INTERVAL_MS;
  if (agora - (lastBaselineAdvance.get(device.id) || 0) < minIntervalo) return;
  lastBaselineAdvance.set(device.id, agora);
  try {
    const { ini, fim } = janelaPadrao();
    const maxRecNo = await maiorRecNo(device, ini, fim);
    if (!maxRecNo) return;
    const baseline = deviceBaselines.get(device.id);
    if (baseline === undefined || maxRecNo > baseline || !marcaConfiavel(device.id)) {
      registrarMarcaPorJanela(device.id, Math.max(maxRecNo, baseline || 0));
    }
  } catch {
    /* aparelho oscilou; o próximo ciclo tenta de novo */
  }
}

// ---------- Contrato: acertarRelogio ----------
//
// Relógio do aparelho: sem NTP ele DERIVA (visto em produção: ~2 min atrasado)
// e volta a 2000 ao perder energia. A nuvem compara a hora do log do aparelho
// (CreateTime dos replays) com a hora de chegada dos eventos ao vivo — minutos
// de atraso fazem a saída real parecer "eco da entrada" e serem descartadas.
// `force`: index.js chama com force=true no reconnect e sem force (respeita o
// throttle de 1h) no heartbeat estável.
const lastClockSyncAt = new Map(); // deviceId -> epoch ms
const CLOCK_SYNC_INTERVAL_MS = 60 * 60 * 1000;

/** N2: lê a hora do aparelho (Brasília) e registra o desvio contra a nuvem. */
async function medirDesvioDoRelogio(device) {
  try {
    const r = await lanRequest(device, 'GET', '/cgi-bin/global.cgi?action=getCurrentTime');
    if (!(r.status >= 200 && r.status < 300)) return null;
    const hora = lerHoraSP(r.raw);
    if (!hora) return null;
    const info = avaliarDesvio(hora, agoraDaNuvem());
    registrarDesvio(device.id, info);
    if (info.alerta) console.warn(`[agente] ${device.nome}: ${textoAlertaDesvio(info)}`);
    return info;
  } catch {
    return null;
  }
}

async function acertarRelogio(device, force = false) {
  const agora = Date.now();
  if (!force && agora - (lastClockSyncAt.get(device.id) || 0) < CLOCK_SYNC_INTERVAL_MS)
    return;
  lastClockSyncAt.set(device.id, agora);
  try {
    // Hora da NUVEM, não a desta máquina. O PC da portaria roda com o relógio
    // livre no CMOS e erra por minutos; gravar essa hora no terminal fazia os
    // acessos serem carimbados no futuro e aparecerem fora de ordem no
    // histórico. Ver `agoraDaNuvem`.
    // N2: antes de acertar, mede o desvio do aparelho em relação à nuvem
    // (telemetria; alerta > 2 min). Falha na leitura não impede o acerto.
    await medirDesvioDoRelogio(device);
    const t = formatDahuaTime(agoraDaNuvem());
    const res = await lanRequest(
      device,
      'GET',
      `/cgi-bin/global.cgi?action=setCurrentTime&time=${encodeURIComponent(t)}`,
    );
    if (res.status >= 200 && res.status < 300) {
      // Deriva o skew via agoraDaNuvem() em vez de ler o estado interno de
      // core/nuvem.js diretamente (módulo não expõe o valor cru).
      const skew = Math.round((Date.now() - agoraDaNuvem().getTime()) / 1000);
      console.log(
        `[agente] ${device.nome}: relógio do aparelho acertado (${t})` +
          (Math.abs(skew) >= 5
            ? ` — ATENÇÃO: o relógio DESTA máquina está ${Math.abs(skew)}s ${
                skew > 0 ? 'adiantado' : 'atrasado'
              } em relação ao servidor. Ative a sincronização de horário do Windows.`
            : ''),
      );
    } else {
      console.log(
        `[agente] ${device.nome}: falha ao acertar relógio (HTTP ${res.status}): ${String(res.raw || '').slice(0, 80)}`,
      );
    }
  } catch (e) {
    console.log(`[agente] ${device.nome}: falha ao acertar relógio (${e.message || e})`);
  }
}


// ---------- Suporte remoto: info, relogio_acertar, reiniciar ----------
//
// Endpoints da doc HTTP API da Dahua (magicBox.cgi / global.cgi). `info` e
// `relogio_acertar` seguem o que já roda em campo (getDeviceType e
// get/setCurrentTime); `getSoftwareVersion`, `getSerialNo` e `reboot`: VALIDADO
// só na documentação (falta bancada). Formato das linhas varia por firmware:
// campo ausente → null, nunca erro.

async function lerLinhaCgi(device, caminho) {
  try {
    const r = await lanRequest(device, 'GET', caminho);
    return ok2xxCgi(r) ? suporte.lerChaves(r.raw) : null;
  } catch {
    return null;
  }
}
const ok2xxCgi = (r) => suporte.ok2xx(r) && !/error|bad request/i.test(String(r.raw || ''));

async function infoDoAparelho(device) {
  return suporte.comFalha('info do aparelho', async () => {
    // A 1ª leitura prova rede + credencial: falha aqui é falha do comando.
    const tipo = await lanRequest(device, 'GET', '/cgi-bin/magicBox.cgi?action=getDeviceType');
    if (!suporte.ok2xx(tipo)) return suporte.falhaDe(tipo, 'info do aparelho');
    const [versao, serie, hora] = await Promise.all([
      lerLinhaCgi(device, '/cgi-bin/magicBox.cgi?action=getSoftwareVersion'),
      lerLinhaCgi(device, '/cgi-bin/magicBox.cgi?action=getSerialNo'),
      lerLinhaCgi(device, '/cgi-bin/global.cgi?action=getCurrentTime'),
    ]);
    const tipos = suporte.lerChaves(tipo.raw);
    // version=4.000.0000000.1.R,build:2023-03-01 → só o que vem antes da vírgula.
    const bruto = versao && versao.get('version');
    return suporte.montarInfo({
      modelo: tipos.get('type'),
      firmware: bruto ? bruto.split(/,|\s+build/i)[0] : null,
      numero_serie: serie && (serie.get('sn') || serie.get('serialno')),
      horaAparelho: hora ? lerHoraSP(hora.get('result') || '') : null,
    });
  });
}

/** Acerta o relógio AGORA com a hora da nuvem (diferente de `acertarRelogio`: sem throttle e devolve o erro). */
async function acertarRelogioPeloSuporte(device) {
  return suporte.comFalha('acertar relógio', async () => {
    const antes = await medirDesvioDoRelogio(device);
    const agora = agoraDaNuvem();
    const res = await lanRequest(
      device,
      'GET',
      `/cgi-bin/global.cgi?action=setCurrentTime&time=${encodeURIComponent(formatDahuaTime(agora))}`,
    );
    if (!ok2xxCgi(res)) {
      return suporte.falhaDe(res, 'o aparelho recusou acertar o relógio');
    }
    lastClockSyncAt.set(device.id, Date.now());
    return suporte.resultadoRelogio(agora, antes ? antes.desvio_s : null);
  });
}

async function reiniciarAparelho(device) {
  return suporte.reiniciarTolerante(async () => {
    const res = await lanRequest(device, 'GET', '/cgi-bin/magicBox.cgi?action=reboot');
    // CGI responde 200 com "Error" no corpo quando recusa.
    return ok2xxCgi(res) ? res : { status: res.status >= 400 ? res.status : 500, raw: res.raw };
  });
}

// ---------- Suporte remoto: diag_listagem (só leitura) ----------
//
// No SS 3530 MF FACE W (fw 2.000.00IB009.0.R) o `list_users` (RPC2 sem sessão)
// sempre cai em "socket hang up". Este diagnóstico testa, no aparelho real, 3
// formas de listar os usuários e devolve, para cada uma, se funcionou, o total
// e os 5 primeiros UserIDs. NUNCA grava nem remove nada. Cada forma é isolada
// (uma falha não derruba as outras) e o conjunto respeita um orçamento menor
// que o prazo do comando (20 s no agente / 25 s na nuvem).

// Prazo do comando no agente = 20 s. Sondagens: 13 s; o resto reserva o
// `global.logout` e o `stopFind` (cada um com no máximo 3 s). Fim duro: 19 s.
const ORCAMENTO_DIAG_LISTAGEM_MS = 13000;
const LIMITE_DURO_DIAG_LISTAGEM_MS = 19000;
const TIMEOUT_LIMPEZA_MS = 3000;
const AMOSTRA_LISTAGEM = 5;
const PAGINA_LISTAGEM = 100;
const ID_SEM_USUARIO = 'FFFFFF';

async function diagListagem(device) {
  const inicio = Date.now();
  const fim = inicio + ORCAMENTO_DIAG_LISTAGEM_MS;
  // Timeout da limpeza (logout/stopFind): nunca passa do fim duro; 0 = sem tempo, não tenta.
  const limpeza = () => Math.min(TIMEOUT_LIMPEZA_MS, inicio + LIMITE_DURO_DIAG_LISTAGEM_MS - Date.now());
  const pedir = (method, caminho, opts = {}) => {
    const timeout = Math.min(lanTimeoutMs, fim - Date.now());
    if (timeout < 500) throw new Error('sem tempo restante no diagnóstico');
    return lanRequest(device, method, caminho, { ...opts, timeout });
  };
  const forma = async (fn) => {
    try {
      const { total, ids } = await fn();
      return {
        ok: true,
        total,
        // PIN (ID de credencial) nunca sai do agente: mascarado como no log.
        amostra: ids.filter((id) => id && id !== ID_SEM_USUARIO).slice(0, AMOSTRA_LISTAGEM).map(mascararId),
        erro: null,
      };
    } catch (e) {
      return {
        ok: false,
        total: null,
        amostra: [],
        erro: mascararTexto(String((e && e.message) || e)).slice(0, 200),
      };
    }
  };
  const dados = {};
  dados.rpc2_sessao = await forma(() => listagemRpc2ComSessao(device, pedir, fim, limpeza));
  dados.cgi_startfind = await forma(() => listagemCgiStartFind(device, pedir, limpeza));
  dados.recordfinder = await forma(() => listagemRecordFinder(pedir));
  return { ok: true, dados };
}

function falhaListagem(prefixo, res) {
  return new Error(`${prefixo}: HTTP ${res.status} ${trecho(res)}`);
}

/** (a) RPC2 com sessão: login em duas etapas, getCount/getMulti e `global.logout` SEMPRE no fim. */
async function listagemRpc2ComSessao(device, pedir, fim, limpeza) {
  // Encerra a sessão (best-effort): sessão esquecida estoura o limite de conexões do aparelho.
  const encerrar = async (session) => {
    const timeout = limpeza();
    if (timeout < 200) return;
    try {
      await lanRequest(device, 'POST', '/RPC2', {
        timeout,
        headers: { Cookie: `DWebClientSessionID=${session}` },
        json: { method: 'global.logout', params: null, id: 5, session },
      });
    } catch (e) {
      console.log(`[agente] ${device.nome}: diag_listagem não encerrou a sessão RPC2 (${(e && e.message) || e})`);
    }
  };
  let session;
  try {
    // Duas etapas, cada uma com o seu timeout: metade do que resta para as duas caberem.
    session = await dahuaLogin(device, Math.max(500, Math.min(lanTimeoutMs, Math.floor((fim - Date.now()) / 2))));
  } catch (err) {
    // A etapa 2 pode ter falhado depois de o aparelho criar a sessão.
    if (err && err.sessao) await encerrar(err.sessao);
    throw err;
  }
  try {
    const chamar = async (corpo, prefixo) => {
      const res = await pedir('POST', '/RPC2', {
        headers: { Cookie: `DWebClientSessionID=${session}` },
        json: { ...corpo, session },
      });
      const d = parseJson(res);
      if (res.status !== 200 || d.result === false) {
        throw new Error(`${prefixo}: HTTP ${res.status}${erroRpc2(d)}`);
      }
      return { res, d };
    };
    const c = await chamar({ method: 'UserInfo.getCount', params: { Conditions: {} }, id: 3 }, 'UserInfo.getCount');
    const total = c.d.params && c.d.params.Count;
    if (!Number.isInteger(total) || total < 0) {
      throw new Error(`UserInfo.getCount não interpretável: ${trecho(c.res)}`);
    }
    if (total === 0) return { total, ids: [] };
    const m = await chamar(
      { method: 'UserInfo.getMulti', params: { Conditions: {}, StartNo: 0, Count: PAGINA_LISTAGEM }, id: 4 },
      'UserInfo.getMulti',
    );
    const lista = m.d.params && m.d.params.UserList;
    if (!Array.isArray(lista)) throw new Error(`UserInfo.getMulti não interpretável: ${trecho(m.res)}`);
    return { total, ids: lista.map((u) => u && u.UserID) };
  } finally {
    await encerrar(session);
  }
}

/** (b) AccessUser.cgi startFind → doFind (Token/Offset/Count) → stopFind. */
async function listagemCgiStartFind(device, pedir, limpeza) {
  const inicio = await pedir('GET', '/cgi-bin/AccessUser.cgi?action=startFind');
  if (!ok2xxCgi(inicio)) throw falhaListagem('startFind', inicio);
  const kv = suporte.lerChaves(inicio.raw);
  const token = kv.get('token');
  if (!token) throw new Error(`startFind sem Token: ${trecho(inicio)}`);
  const totalLido = Number(kv.get('total'));
  try {
    const pagina = await pedir(
      'GET',
      `/cgi-bin/AccessUser.cgi?action=doFind&Token=${encodeURIComponent(token)}&Offset=0&Count=${PAGINA_LISTAGEM}`,
    );
    if (!ok2xxCgi(pagina)) throw falhaListagem('doFind', pagina);
    const ids = [...String(pagina.raw || '').matchAll(/\bUserID=([^\r\n&]+)/g)].map((m) => m[1].trim());
    return { total: Number.isInteger(totalLido) && totalLido >= 0 ? totalLido : ids.length, ids };
  } finally {
    // Fecha o cursor de busca (não altera dado nenhum); falha aqui não muda o resultado.
    try {
      const timeout = limpeza();
      if (timeout >= 200) {
        await lanRequest(device, 'GET', `/cgi-bin/AccessUser.cgi?action=stopFind&Token=${encodeURIComponent(token)}`, { timeout });
      }
    } catch {
      /* cursor expira sozinho */
    }
  }
}

/** (c) recordFinder.cgi name=AccessUserInfo (se o firmware não aceitar, o erro volta no resultado). */
async function listagemRecordFinder(pedir) {
  const res = await pedir('GET', `/cgi-bin/recordFinder.cgi?action=find&name=AccessUserInfo&count=${PAGINA_LISTAGEM}`);
  if (!ok2xxCgi(res)) throw falhaListagem('recordFinder', res);
  const raw = String(res.raw || '');
  const regs = parseDahuaINI(raw);
  const achou = raw.match(/^\s*(?:found|totalCount)=(\d+)\s*$/im);
  if (!achou && regs.length === 0) throw new Error(`recordFinder não interpretável: ${trecho(res)}`);
  return { total: achou ? Number(achou[1]) : regs.length, ids: regs.map((r) => r.UserID) };
}

// PIN/QR no facial: Dahua/Intelbras grava ID + senha (o visitante digita o
// ID e a senha) e lê o QR do passe como cartão. Ver registro.js.
const capacidades = Object.freeze({ senha: 'id_e_senha', qr: true });

module.exports = {
  id: 'dahua-facial',
  capacidades,
  configurar,
  testar,
  executar,
  escutar,
  buscarDesde,
  acertarRelogio,
  // Extras usados fora do contrato por index.js (preview ao vivo e
  // heartbeat de marca d'água — ver comentários acima de cada um).
  setDeviceLightingMode,
  snapshotComDigest,
  advanceBaselineWhileOnline,
  // Interfone (comando interfone_config; exposto também para o teste).
  configurarInterfone,
  // Exposto para teste (decisão de pausa do laço de `escutar`).
  pausaAntesDeReabrir,
  // Expostos para teste: parser do stream e eventos do replay (PIN/QR).
  consumeDahuaEvents,
  eventosDoReplay,
};
