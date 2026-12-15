'use strict';
/**
 * Harness de verificação sem hardware.
 *
 * Sobe: aparelho Hikvision falso (Digest real), Control iD falso (sessão) e uma
 * NUVEM falsa que fala o mesmo protocolo de poll/result/event do backend.
 * Depois roda o AGENTE REAL (o BUNDLE gerado a partir de agent/src/index.js)
 * contra tudo e confere o que chegou em cada ponta.
 */
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
// require(esm) síncrono exige Node >=22.12; o agente suporta Node >=18, por
// isso usamos import() dinâmico (funciona desde o Node 12) em vez de require().
const {
  comFechamentoForcado,
  estado,
  servidorHik,
  servidorControlId,
  servidorDahua,
  iniciarRespondedorDhip,
  eventoSenhaDahua,
  eventoSenhaHik,
  registrarAcessoPorSenhaControlId,
  USER,
  PASS,
} = require('./mock-device');
const { criarGuaritaSimulado } = require('./guarita-simulado');

const PORTA_NUVEM = 9100;
const PORTA_HIK = 9101;
const PORTA_CID = 9102;
const PORTA_DAHUA = 9103;
const PORTA_LPR = 9104;
const PORTA_DHIP = 47810; // responder UDP simulado (descoberta, etapa 3)
const PORTA_GUARITA = 9105; // Módulo Guarita (Nice/Linear) simulado, TCP
const PALAVRA_GUARITA = 'harness123';
const TOKEN = 'token-de-teste';

const DEVICES = {
  10: {
    id: 10,
    nome: 'Terminal Hikvision',
    tipo: 'facial',
    fabricante: 'hikvision',
    ip: '127.0.0.1',
    porta: PORTA_HIK,
    api_user: USER,
    api_password: PASS,
  },
  20: {
    id: 20,
    nome: 'Terminal Control iD',
    tipo: 'facial',
    fabricante: 'control_id',
    ip: '127.0.0.1',
    porta: PORTA_CID,
    api_user: USER,
    api_password: PASS,
  },
  // Marca que JÁ funciona em produção: está aqui para provar não-regressão.
  30: {
    id: 30,
    nome: 'Terminal Intelbras',
    tipo: 'facial',
    fabricante: 'intelbras',
    ip: '127.0.0.1',
    porta: PORTA_DAHUA,
    api_user: USER,
    api_password: PASS,
  },
  // Tarefa 6: (tipo, fabricante) sem driver conhecido — câmera LPR não pode
  // herdar o ouvinte de reconhecimento facial (era o bug do `if (fabricante
  // === ...)` sem olhar o tipo). Aponta pra um mock PRÓPRIO (PORTA_LPR, só
  // conta requisições) — se o Supervisor errasse a combinação e tentasse
  // assinar eventos nele, a contagem deixaria de ser zero.
  40: {
    id: 40,
    nome: 'Câmera LPR Intelbras',
    tipo: 'lpr',
    fabricante: 'intelbras',
    ip: '127.0.0.1',
    porta: PORTA_LPR,
    api_user: USER,
    api_password: PASS,
  },
  // C2 da revisão final: aparelho NÃO facial de marca suportada. Comandos
  // (ping, open_door) têm de sair pelo protocolo da marca (driver Control
  // iD, por família do fabricante) — antes da correção caíam no REST
  // genérico (POST /open_door, GET /status) e a catraca aparecia OFFLINE.
  // Ouvinte de eventos faciais, esse não pode ganhar. Usa o MESMO mock do
  // Control iD facial (porta 9102): um aparelho a mais na mesma "caixa".
  50: {
    id: 50,
    nome: 'Catraca Control iD',
    tipo: 'catraca',
    fabricante: 'control_id',
    ip: '127.0.0.1',
    porta: PORTA_CID,
    api_user: USER,
    api_password: PASS,
  },
  // Módulo Guarita (Nice / Linear-HCS) por TCP contra o simulador
  // (harness/guarita-simulado.js) — NÃO validado em aparelho. Tipo próprio
  // 'guarita': driver linear-guarita, rotas próprias na nuvem, e o evento
  // dele nunca passa pela rota /event (facial) nem abre porta.
  60: {
    id: 60,
    nome: 'Módulo Guarita',
    tipo: 'guarita',
    fabricante: 'linear',
    ip: '127.0.0.1',
    porta: PORTA_GUARITA,
    api_user: null,
    api_password: PALAVRA_GUARITA,
  },
};

const filaComandos = new Map([[10, []], [20, []], [30, []], [40, []], [50, []], [60, []]]);
const resultados = new Map(); // commandId -> result
const eventos = [];
const statusRecebidos = [];
const telemetrias = []; // payloads recebidos em POST condo/:token/telemetria
const descobertos = []; // payloads recebidos em POST condo/:token/descobertos
// Rotas do Guarita (contrato do plano; a API real é de outra raia).
const guaritaNuvem = { ops: [], resultados: [], eventos: [], estados: [], naoCadastrados: [], pedidosEventFacial: 0, urlsDoPoll: [] };
// "Procurar na rede" do portal: true até o próximo /poll responder (zera
// sozinho — como o campo `descobrir` de verdade, que é um pedido único).
let pedirDescoberta = false;
let proximoCmd = 1;

function enfileirar(deviceId, cmd) {
  const id = `cmd-${proximoCmd++}`;
  filaComandos.get(deviceId).push({ id, ...cmd });
  return id;
}

// ---------- Nuvem falsa ----------
function criarNuvem() {
  return comFechamentoForcado(
    http
  .createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
      const json = (obj) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const p = req.url.split('?')[0];

      if (p === `/api/facial/agent/condo/${TOKEN}/poll`) {
        guaritaNuvem.urlsDoPoll.push(req.url);
        const devices = Object.values(DEVICES).map((device) => {
          const commands = filaComandos.get(device.id);
          filaComandos.set(device.id, []);
          return { device, commands };
        });
        const descobrirAgora = pedirDescoberta;
        pedirDescoberta = false; // pedido único — zera assim que o agente o vê
        return json({ devices, poll_interval_ms: 300, descobrir: descobrirAgora });
      }
      if (p === `/api/facial/agent/condo/${TOKEN}/result`) {
        resultados.set(body.commandId, body);
        return json({ ok: true });
      }
      if (p === `/api/facial/agent/condo/${TOKEN}/descobertos`) {
        descobertos.push(body);
        return json({ ok: true });
      }
      const mg = p.match(new RegExp(`^/api/facial/agent/condo/${TOKEN}/guarita/(\\d+)/(.+)$`));
      if (mg && Number(mg[1]) === 60) {
        const rota = mg[2];
        if (req.method === 'GET' && rota === 'operacoes') {
          const operacoes = guaritaNuvem.ops.splice(0);
          return json({ operacoes });
        }
        const mr = rota.match(/^operacoes\/(\d+)\/resultado$/);
        if (mr) {
          guaritaNuvem.resultados.push({ id: Number(mr[1]), ...body });
          return json({});
        }
        if (rota === 'eventos') {
          guaritaNuvem.eventos.push(...(body.eventos || []));
          return json({ aceitos: (body.eventos || []).length });
        }
        if (rota === 'estado') {
          guaritaNuvem.estados.push(body);
          return json({});
        }
        if (rota === 'nao-cadastrado') {
          guaritaNuvem.naoCadastrados.push(body);
          return json({});
        }
      }
      if (p === `/api/facial/agent/condo/${TOKEN}/event`) {
        if (body && body.deviceId === 60) guaritaNuvem.pedidosEventFacial++;
        eventos.push(body);
        return json({ ok: true });
      }
      if (p === `/api/facial/agent/condo/${TOKEN}/device-status`) {
        statusRecebidos.push(...(body.statuses || []));
        return json({ ok: true });
      }
      if (p === `/api/facial/agent/condo/${TOKEN}/telemetria`) {
        telemetrias.push(body);
        return json({ ok: true });
      }
      res.writeHead(404);
      res.end('nao implementado: ' + p);
    });
  })
  .listen(PORTA_NUVEM, '127.0.0.1'),
  );
}
let nuvem = criarNuvem();

// ---------- Aparelhos falsos ----------
let streamRes = null;
const hik = servidorHik(PORTA_HIK, (res) => {
  streamRes = res;
});
let cid = servidorControlId(PORTA_CID);
// Descoberta (etapa 3): responde DHDiscover.search como o terminal Intelbras
// simulado (device 30, mesma porta HTTP PORTA_DAHUA) — o agente descobre por
// esse socket unicast em vez do multicast real (DESCOBERTA_DESTINOS abaixo).
const respondedorDhip = iniciarRespondedorDhip({ porta: PORTA_DHIP, ip: '127.0.0.1', httpPorta: PORTA_DAHUA });
let streamDahua = null;
let dahua = servidorDahua(PORTA_DAHUA, (res) => {
  streamDahua = res;
});

// Mock isolado pro device 40 (lpr/intelbras, sem driver): registra cada
// requisição recebida. Não usa servidorDahua/estado.dahua de propósito —
// aquele estado é compartilhado com o device 30 (facial/intelbras, que
// assina de verdade), e misturar os dois esconderia uma falha aqui.
//
// Sem driver conhecido, o Supervisor não assina NADA (nem `escutar` nem
// `testar`) — mas o heartbeat de status GENÉRICO de index.js (fallback REST
// pra fabricante sem driver, ver `doPing`) continua pingando `GET /status`
// pra reportar online/offline no portal. Isso é esperado e não é o que a
// tarefa 6 proíbe; o que não pode aparecer é qualquer coisa parecida com
// assinatura de eventos (o attach fica preso numa conexão bem mais pesada
// que um simples ping-pong de /status).
const lprRequisicoes = [];
const lprMock = comFechamentoForcado(
  http
    .createServer((req, res) => {
      lprRequisicoes.push(`${req.method} ${(req.url || '').split('?')[0]}`);
      res.writeHead(404);
      res.end();
    })
    .listen(PORTA_LPR, '127.0.0.1'),
);

// Módulo Guarita simulado: 2 dispositivos e 1 evento na memória.
function dispositivoGuarita(i, tipo) {
  const d = Buffer.alloc(39, 0x20);
  d[0] = tipo << 4;
  d[1] = 0;
  d[2] = (i >> 8) & 0xff;
  d[3] = i & 0xff;
  d.fill(0, 4, 11);
  d[7] = i % 100;
  d[10] = 0xff;
  d[29] = 0;
  d[30] = 0x16;
  d[31] = 0;
  return d;
}
const guaritaSim = criarGuaritaSimulado({
  palavra: PALAVRA_GUARITA,
  dispositivos: [dispositivoGuarita(1, 2), dispositivoGuarita(2, 3)],
  eventos: [Buffer.from('000F086E080000010125210005004000', 'hex')],
  tempos: { atraso29Ms: 50 },
});
const guaritaPronto = guaritaSim.escutar(PORTA_GUARITA);

/** Simula o aparelho caindo da rede e voltando (queda de energia/switch). */
async function piscarAparelhoDahua(msFora) {
  await dahua.fecharAgora();
  streamDahua = null;
  await new Promise((r) => setTimeout(r, msFora));
  dahua = servidorDahua(PORTA_DAHUA, (res) => {
    streamDahua = res;
  });
}

/** Mesma simulação para o Control iD (sem stream — só fecha/reabre o servidor). */
async function piscarAparelhoControlId(msFora) {
  await cid.fecharAgora();
  await new Promise((r) => setTimeout(r, msFora));
  cid = servidorControlId(PORTA_CID);
}

/** Empurra um reconhecimento pela stream de eventos do Intelbras/Dahua. */
function empurrarEventoDahua(userId, similarity) {
  if (!streamDahua) return false;
  const dados = JSON.stringify({ UserID: userId, Similarity: similarity, CardNo: '' });
  streamDahua.write(
    `--myboundary\r\nContent-Type: text/plain\r\n\r\n` +
      `Code=_DoorFace_;action=Pulse;index=0;data=${dados}\r\n`,
  );
  return true;
}

/** Empurra um reconhecimento pela stream ao vivo da Hikvision. */
function empurrarEventoHik(employeeNo, similarity) {
  if (!streamRes) return false;
  const corpo = JSON.stringify({
    ipAddress: '127.0.0.1',
    eventType: 'AccessControllerEvent',
    AccessControllerEvent: { employeeNoString: employeeNo, similarity },
  });
  streamRes.write(
    `--MIME_boundary\r\nContent-Type: application/json\r\nContent-Length: ${corpo.length}\r\n\r\n${corpo}\r\n`,
  );
  return true;
}

/** Mesmo evento, no formato XML — o padrão de fábrica do firmware Hikvision. */
function empurrarEventoHikXml(employeeNo, similarity) {
  if (!streamRes) return false;
  const corpo =
    `<?xml version="1.0" encoding="UTF-8"?>\r\n<EventNotificationAlert>` +
    `<eventType>AccessControllerEvent</eventType>` +
    `<AccessControllerEvent><employeeNoString>${employeeNo}</employeeNoString>` +
    `<similarity>${similarity}</similarity></AccessControllerEvent>` +
    `</EventNotificationAlert>`;
  streamRes.write(
    `--MIME_boundary\r\nContent-Type: application/xml\r\nContent-Length: ${corpo.length}\r\n\r\n${corpo}\r\n`,
  );
  return true;
}

// ---------- Asserções ----------
const falhas = [];
const passes = [];
function checar(nome, condicao, detalhe = '') {
  if (condicao) passes.push(nome);
  else falhas.push(`${nome}${detalhe ? ' — ' + detalhe : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function esperarResultado(cmdId, timeoutMs = 15000) {
  const limite = Date.now() + timeoutMs;
  while (Date.now() < limite) {
    if (resultados.has(cmdId)) return resultados.get(cmdId);
    await sleep(100);
  }
  return null;
}

/**
 * O agente grava estado (marca d'água, fila offline) AO LADO do index.js. Por
 * isso rodamos uma CÓPIA numa pasta descartável: um teste nunca pode sobrescrever
 * o estado do agente de verdade que esteja rodando nesta máquina.
 *
 * Roda o bundle (src/index.js → dist/click-agent.cjs) primeiro — é o bundle,
 * não o fonte, que testamos aqui, porque é o bundle que vai para o exe.
 */
async function prepararCopiaDoAgente() {
  const { bundle } = await import('../build-bundle.mjs');
  const bundlePath = bundle();
  const destino = path.join(__dirname, '.tmp-agent');
  fs.mkdirSync(destino, { recursive: true });
  fs.copyFileSync(bundlePath, path.join(destino, 'index.js'));
  // guarita-operacoes.json: operações do Guarita já concluídas (I1) — de uma
  // rodada anterior, faria o cenário achar que a operação 1 já foi feita.
  for (const f of ['device-baselines.json', 'events-queue.jsonl', 'guarita-operacoes.json']) {
    const alvo = path.join(destino, f);
    if (fs.existsSync(alvo)) fs.unlinkSync(alvo);
  }
  return path.join(destino, 'index.js');
}

async function main() {
  const agentePath = await prepararCopiaDoAgente();
  await guaritaPronto;

  const agente = spawn(process.execPath, [agentePath], {
    env: {
      ...process.env,
      API_URL: `http://127.0.0.1:${PORTA_NUVEM}`,
      AGENT_TOKEN: TOKEN,
      POLL_INTERVAL_MS: '300',
      // O agente impõe piso de 1000 ms no intervalo de poll; sem baixar o
      // piso, o POLL_INTERVAL_MS acima não valeria.
      POLL_INTERVAL_MIN_MS: '300',
      DEVICE_STATUS_INTERVAL_MS: '1000',
      TELEMETRIA_INTERVAL_MS: '1000',
      LAN_TIMEOUT_MS: '5000',
      LIVEVIEW_PORT: '8799',
      // Descoberta (etapa 3): destino unicast em vez do multicast real (só
      // harness/testes) e um alvo de varredura inofensivo (127.0.0.1:1) —
      // sem isso o cenário "Procurar na rede" varreria a LAN de verdade da
      // máquina que roda o harness (254 GETs por interface).
      DESCOBERTA_DESTINOS: `dhip@127.0.0.1:${PORTA_DHIP}`,
      DESCOBERTA_HOSTS_VARREDURA: '127.0.0.1:1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logAgente = [];
  agente.stdout.on('data', (d) => logAgente.push(d.toString()));
  agente.stderr.on('data', (d) => logAgente.push('[err] ' + d.toString()));

  try {
    await sleep(1500); // deixa o agente conectar e assinar as streams

    // ===== Hikvision =====
    const cEnroll = enfileirar(10, {
      type: 'enroll',
      externalId: 'morador_42',
      nome: 'Ana Souza',
      fotoBase64: Buffer.alloc(3000, 7).toString('base64'),
      validFrom: '2026-08-17 08:00:00',
      validTo: '2026-08-17 18:00:00',
    });
    const rEnroll = await esperarResultado(cEnroll);
    checar('hik: enroll OK', rEnroll?.ok === true, JSON.stringify(rEnroll));
    checar('hik: faceId = external_id', rEnroll?.faceId === 'morador_42', rEnroll?.faceId);
    checar('hik: usuário gravado', estado.hik.usuarios.has('morador_42'));
    checar('hik: rosto gravado (multipart aceito)', estado.hik.rostos.has('morador_42'));
    const uHik = estado.hik.usuarios.get('morador_42');
    checar('hik: validade convertida p/ ISO', uHik?.Valid?.beginTime === '2026-08-17T08:00:00', uHik?.Valid?.beginTime);
    checar('hik: Digest validado pelo aparelho', estado.hik.digestOk > 0, `ok=${estado.hik.digestOk}`);

    // Re-enroll: o Record duplicado dá 400 e precisa cair para o Modify.
    const cRe = enfileirar(10, {
      type: 'enroll',
      externalId: 'morador_42',
      nome: 'Ana Souza Silva',
      fotoBase64: Buffer.alloc(3000, 9).toString('base64'),
    });
    const rRe = await esperarResultado(cRe);
    checar('hik: re-enroll cai para Modify', rRe?.ok === true, JSON.stringify(rRe));
    checar(
      'hik: nome atualizado',
      estado.hik.usuarios.get('morador_42')?.name === 'Ana Souza Silva',
      estado.hik.usuarios.get('morador_42')?.name,
    );

    // Segundo usuário, para a listagem paginar.
    await esperarResultado(
      enfileirar(10, { type: 'enroll', externalId: 'visitante_9', nome: 'Bob', fotoBase64: Buffer.alloc(3000, 5).toString('base64') }),
    );

    // Usuário criado no aparelho pelo instalador: a varredura de fantasmas não
    // pode enxergá-lo, senão o apagaria e o trancaria fora do equipamento.
    estado.hik.usuarios.set('admin_instalador', { employeeNo: 'admin_instalador' });
    estado.cid.usuarios.set('1', { name: 'Admin', registration: 'admin' });

    const cList = enfileirar(10, { type: 'list_users' });
    const rList = await esperarResultado(cList);
    checar('hik: list_users OK', rList?.ok === true, JSON.stringify(rList));
    checar(
      'hik: listou os dois usuários',
      Array.isArray(rList?.userIds) && rList.userIds.length === 2 &&
        rList.userIds.includes('morador_42') && rList.userIds.includes('visitante_9'),
      JSON.stringify(rList?.userIds),
    );
    checar(
      'hik: NÃO lista o admin do instalador',
      !rList?.userIds?.includes('admin_instalador'),
      JSON.stringify(rList?.userIds),
    );

    const cSnap = enfileirar(10, { type: 'snapshot' });
    const rSnap = await esperarResultado(cSnap);
    checar('hik: snapshot OK', rSnap?.ok === true, JSON.stringify(rSnap)?.slice(0, 120));
    checar(
      'hik: snapshot é JPEG',
      typeof rSnap?.imageBase64 === 'string' &&
        Buffer.from(rSnap.imageBase64, 'base64').slice(0, 2).toString('hex') === 'ffd8',
    );

    const cDoor = enfileirar(10, { type: 'open_door' });
    const rDoor = await esperarResultado(cDoor);
    checar('hik: open_door OK', rDoor?.ok === true && estado.hik.portaAberta === 1);

    // Remoção em lote (varredura de fantasmas) — sem lote no ISAPI, o agente
    // precisa cair para remoção individual.
    const cRem = enfileirar(10, { type: 'remove_users', faceIds: ['morador_42', 'visitante_9'] });
    const rRem = await esperarResultado(cRem);
    checar('hik: remove_users OK', rRem?.ok === true, JSON.stringify(rRem));
    // Só o admin do instalador sobrevive — os nossos dois saíram.
    checar(
      'hik: usuários removidos, admin do instalador preservado',
      estado.hik.usuarios.size === 1 && estado.hik.usuarios.has('admin_instalador'),
      `restaram ${[...estado.hik.usuarios.keys()].join(',')}`,
    );
    checar('hik: rostos removidos da FDLib', estado.hik.rostos.size === 0, `restaram ${estado.hik.rostos.size}`);

    // Evento ao vivo pela alertStream.
    const antes = eventos.length;
    const empurrou = empurrarEventoHik('morador_42', 88);
    checar('hik: alertStream foi assinada', empurrou);
    await sleep(1200);
    const evHik = eventos.slice(antes).find((e) => e.external_id === 'morador_42');
    checar('hik: evento ao vivo chegou à nuvem', !!evHik, JSON.stringify(eventos.slice(antes)));
    checar('hik: confiança normalizada 0-1', evHik?.confidence === 0.88, String(evHik?.confidence));
    // Encaminhado SEM precisar do boundary da parte seguinte: se dependesse
    // dele, o acesso só subiria quando a próxima pessoa passasse.
    checar('hik: encaminha sem esperar o próximo evento', !!evHik);

    // Formato XML — padrão de fábrica do firmware. Pessoa diferente para não
    // esbarrar no debounce por credencial.
    const antesXml = eventos.length;
    empurrarEventoHikXml('prestador_servico_3', 77);
    await sleep(1500);
    const evXml = eventos.slice(antesXml).find((e) => e.external_id === 'prestador_servico_3');
    checar('hik: evento XML da stream chegou à nuvem', !!evXml, JSON.stringify(eventos.slice(antesXml)));
    checar('hik: confiança do XML normalizada', evXml?.confidence === 0.77, String(evXml?.confidence));

    // ===== Control iD =====
    const cCid = enfileirar(20, {
      type: 'enroll',
      externalId: 'morador_77',
      nome: 'Carla',
      fotoBase64: Buffer.alloc(4000, 3).toString('base64'),
    });
    const rCid = await esperarResultado(cCid);
    checar('cid: enroll OK', rCid?.ok === true, JSON.stringify(rCid));
    // O faceId precisa ser o id INTERNO do aparelho (é por ele que o push
    // nativo resolve a pessoa), não o nosso external_id.
    checar('cid: faceId = id interno do aparelho', /^\d+$/.test(String(rCid?.faceId)), String(rCid?.faceId));
    const idInterno = String(rCid?.faceId);
    checar('cid: usuário gravado', estado.cid.usuarios.has(idInterno));
    checar(
      'cid: registration = nosso external_id',
      estado.cid.usuarios.get(idInterno)?.registration === 'morador_77',
    );
    checar('cid: rosto gravado', estado.cid.rostos.has(idInterno));

    // Q4: o face_id salvo pode ser o id interno de OUTRO Control iD — o
    // update acha a pessoa pela matrícula (registration) neste aparelho.
    const cCidUpd = enfileirar(20, { type: 'update', faceId: '99999', externalId: 'morador_77', nome: 'Carla Nova' });
    const rCidUpd = await esperarResultado(cCidUpd);
    checar('cid: update pela matrícula OK', rCidUpd?.ok === true && String(rCidUpd?.faceId) === idInterno, JSON.stringify(rCidUpd));
    checar('cid: update mudou o nome da pessoa certa', estado.cid.usuarios.get(idInterno)?.name === 'Carla Nova');

    const cCidList = enfileirar(20, { type: 'list_users' });
    const rCidList = await esperarResultado(cCidList);
    checar('cid: list_users OK', rCidList?.ok === true, JSON.stringify(rCidList));
    checar(
      'cid: listou o id interno',
      rCidList?.userIds?.includes(idInterno),
      JSON.stringify(rCidList?.userIds),
    );
    checar(
      'cid: NÃO lista usuário sem registration nosso',
      !rCidList?.userIds?.includes('1'),
      JSON.stringify(rCidList?.userIds),
    );

    const cCidDoor = enfileirar(20, { type: 'open_door' });
    const rCidDoor = await esperarResultado(cCidDoor);
    checar('cid: open_door OK', rCidDoor?.ok === true && estado.cid.portaAberta === 1);

    // Poller de eventos ao vivo do Control iD: injeta log novo no aparelho.
    const antesCid = eventos.length;
    estado.cid.accessLogs.push({
      id: 9001,
      time: Math.floor(Date.now() / 1000),
      user_id: Number(idInterno),
      event: 7,
    });
    await sleep(4000);
    // O driver traduz o user_id interno do log para a matrícula (morador_77).
    const evCid = eventos.slice(antesCid).find((e) => e.external_id === 'morador_77');
    checar('cid: poller ao vivo enviou o acesso', !!evCid, JSON.stringify(eventos.slice(antesCid)));
    checar('cid: evento ao vivo NÃO é backlog', evCid && !evCid.backlog);

    // Não pode reenviar o mesmo log no ciclo seguinte (marca d'água). A
    // espera tem de passar do debounce de 8s do agente + 1 ciclo do poller
    // (3s): com a marca d'água travada (C1 da revisão final — o Supervisor
    // engolia o `ok` do envio), o reenvio só aparece DEPOIS do debounce, e
    // uma espera de 3s nunca o via.
    const qtdAntes = eventos.filter((e) => e.external_id === 'morador_77').length;
    await sleep(11500);
    const qtdDepois = eventos.filter((e) => e.external_id === 'morador_77').length;
    checar('cid: não reenvia o mesmo acesso', qtdDepois === qtdAntes, `${qtdAntes} → ${qtdDepois}`);

    // O poller precisa pedir DESC — com asc o aparelho devolve os mais antigos
    // e nada acima da marca d'água apareceria.
    const condsLogs = estado.cid.loadObjectsConds.filter((c) => c.object === 'access_logs');
    checar(
      'cid: consulta de logs usa order desc',
      condsLogs.length > 0 && condsLogs.every((c) => c.order?.[1] === 'desc'),
      JSON.stringify(condsLogs[0]?.order),
    );

    // ===== Catraca Control iD (tipo != facial): comandos pelo protocolo da marca =====
    const portaAntesCatraca = estado.cid.portaAberta;
    const rCatraca = await esperarResultado(enfileirar(50, { type: 'open_door' }));
    checar('catraca cid: open_door OK via protocolo Control iD', rCatraca?.ok === true, JSON.stringify(rCatraca));
    checar(
      'catraca cid: a porta abriu no aparelho (não caiu no POST /open_door genérico)',
      estado.cid.portaAberta === portaAntesCatraca + 1,
      `${portaAntesCatraca} → ${estado.cid.portaAberta}`,
    );
    checar(
      'catraca cid: nenhum POST /open_door genérico chegou ao aparelho',
      !estado.cid.requisicoes.includes('POST /open_door'),
    );
    checar(
      'catraca cid: heartbeat pelo protocolo da marca reporta ONLINE',
      statusRecebidos.some((s) => s.deviceId === 50 && s.online),
      JSON.stringify(statusRecebidos.filter((s) => s.deviceId === 50).slice(-3)),
    );
    checar(
      'catraca cid: sem ouvinte de eventos faciais (loga "sem driver" para o ouvinte)',
      logAgente.join('').includes('Catraca Control iD: sem driver para catraca/control_id') &&
        !logAgente.join('').includes('Catraca Control iD: monitorando acessos'),
    );

    const cCidRem = enfileirar(20, { type: 'remove_users', faceIds: [idInterno] });
    const rCidRem = await esperarResultado(cCidRem);
    checar('cid: remove_users OK', rCidRem?.ok === true, JSON.stringify(rCidRem));
    checar('cid: usuário removido', !estado.cid.usuarios.has(idInterno));

    // ===== Control iD: replay offline (log criado com o aparelho fora do ar) =====
    // O poller ao vivo (`escutar`) e o replay offline (`buscarDesde`) leem o
    // MESMO recurso (access_logs) — pra provar que o replay pega o log criado
    // durante a queda (sem o poller "roubar" o evento por sorte de timing),
    // primeiro sincronizamos com a fase do poller: ele sempre dorme
    // CONTROLID_POLL_MS (3s) após cada tentativa, então esperamos o ciclo
    // atual completar e SÓ ENTÃO derrubamos o aparelho — a próxima tentativa
    // dele cai no meio da queda (falha) e a seguinte só vem ~2.6s depois do
    // aparelho voltar, dando folga de sobra pro heartbeat (a cada ~1s)
    // detectar ONLINE e disparar a recuperação primeiro.
    const antesPollCid = estado.cid.requisicoes.filter((r) => r === 'POST /load_objects.fcgi').length;
    while (
      estado.cid.requisicoes.filter((r) => r === 'POST /load_objects.fcgi').length === antesPollCid
    ) {
      await sleep(50);
    }
    // Log criado ENQUANTO o aparelho está fora do ar (o agente não alcança o
    // Control iD): só pode ter chegado à nuvem pelo replay offline.
    estado.cid.accessLogs.push({
      id: 9002,
      time: Math.floor(Date.now() / 1000),
      user_id: 88888,
      event: 7,
    });
    await piscarAparelhoControlId(3400); // > CONTROLID_POLL_MS (ver comentário acima)
    await sleep(2000); // dá tempo de sobra pro heartbeat detectar ONLINE e recuperar

    const evReplayCid = eventos.find((e) => e.external_id === '88888');
    checar(
      'cid: replay offline recuperado',
      !!evReplayCid,
      JSON.stringify(eventos.filter((e) => e.external_id === '88888')),
    );
    checar(
      'cid: replay offline vem marcado como backlog (não reabre a porta)',
      evReplayCid?.backlog === true,
      JSON.stringify(evReplayCid),
    );

    // A checagem de "não duplica" só prova algo de fato se esperarmos o
    // poller ao vivo TER A CHANCE de tentar de novo — pela sincronização de
    // fase acima, a próxima tentativa dele cai em ~6s depois do início da
    // queda (3,4s de queda + ~2,6s). Checar antes disso provaria só que o
    // replay funcionou, não que o poller não duplicou o mesmo acesso ao
    // reencontrar o aparelho. Espera mais ~4s (total ~9,4s desde o início da
    // queda: ~3,4s de margem depois da retentativa do poller) antes de
    // reler a contagem.
    await sleep(4000);
    checar(
      'cid: replay offline não duplica o que já foi enviado',
      eventos.filter((e) => e.external_id === '88888').length === 1,
      String(eventos.filter((e) => e.external_id === '88888').length),
    );

    // ===== Intelbras / Dahua: NÃO-REGRESSÃO da marca que já funciona =====
    const cDh = enfileirar(30, {
      type: 'enroll',
      externalId: 'morador_5',
      nome: 'Diego',
      fotoBase64: Buffer.alloc(3000, 1).toString('base64'),
    });
    const rDh = await esperarResultado(cDh);
    checar('dahua: enroll OK', rDh?.ok === true, JSON.stringify(rDh));
    checar('dahua: usuário gravado', estado.dahua.usuarios.has('morador_5'));
    checar('dahua: rosto gravado', estado.dahua.rostos.has('morador_5'));
    checar(
      'dahua: morador fica com validade permanente',
      estado.dahua.usuarios.get('morador_5')?.ValidFrom === '2000-01-01 00:00:00',
      estado.dahua.usuarios.get('morador_5')?.ValidFrom,
    );

    // Visitante: a janela da visita vai para o aparelho, que nega sozinho depois.
    const cDhVis = enfileirar(30, {
      type: 'enroll',
      externalId: 'visitante_8',
      nome: 'Entregador',
      fotoBase64: Buffer.alloc(3000, 2).toString('base64'),
      validFrom: '2026-08-17 08:00:00',
      validTo: '2026-08-17 18:00:00',
      userTimes: 1,
    });
    const rDhVis = await esperarResultado(cDhVis);
    checar('dahua: enroll de visitante OK', rDhVis?.ok === true, JSON.stringify(rDhVis));
    const uVis = estado.dahua.usuarios.get('visitante_8');
    checar('dahua: janela da visita enviada', uVis?.ValidTo === '2026-08-17 18:00:00', uVis?.ValidTo);
    // UseTime só vale com UserType=2 (convidado) — regressão aqui quebraria o
    // "uma entrada só" do visitante.
    checar('dahua: visitante vai como convidado (UserType 2)', uVis?.UserType === 2, String(uVis?.UserType));
    checar('dahua: UseTime preservado', uVis?.UseTime === 1, String(uVis?.UseTime));

    // Re-sync do mesmo rosto: o insertMulti duplicado dá erro no aparelho, por
    // isso o cliente remove antes (replace limpo). Sem isso o cadastro trava.
    const cDhRe = enfileirar(30, {
      type: 'enroll',
      externalId: 'morador_5',
      nome: 'Diego Alves',
      fotoBase64: Buffer.alloc(3000, 4).toString('base64'),
    });
    checar('dahua: re-sync não trava em duplicado', (await esperarResultado(cDhRe))?.ok === true);
    checar('dahua: nome atualizado', estado.dahua.usuarios.get('morador_5')?.UserName === 'Diego Alves');

    const rDhList = await esperarResultado(enfileirar(30, { type: 'list_users' }));
    checar(
      'dahua: list_users via recordFinder',
      rDhList?.ok === true && rDhList.userIds.includes('morador_5') && rDhList.userIds.includes('visitante_8'),
      JSON.stringify(rDhList),
    );

    const rDhSnap = await esperarResultado(enfileirar(30, { type: 'snapshot' }));
    checar('dahua: snapshot OK', rDhSnap?.ok === true && !!rDhSnap.imageBase64);

    const rDhDoor = await esperarResultado(enfileirar(30, { type: 'open_door' }));
    checar('dahua: open_door OK', rDhDoor?.ok === true && estado.dahua.portaAberta === 1);

    // Interfone (G1, NÃO validado em aparelho): conta SIP por configManager
    // `SIP` e lista telefônica por VideoTalkContact, idempotente.
    const cfgInterfone = {
      servidor: 'voz.prestarecondominios.com.br',
      porta: 5060,
      conta: 'fac30',
      senha: 'HarnessSenhaSip0123456789',
      contatos: [
        { nome: 'Bloco A · Apto 106', numero: '106', bloco: 'A', andar: '1' },
        { nome: 'Bloco A · Apto 201', numero: '201', bloco: 'A', andar: '2' },
      ],
    };
    const rIfn = await esperarResultado(enfileirar(30, { type: 'interfone_config', interfone: cfgInterfone }));
    checar('dahua: interfone_config OK', rIfn?.ok === true, JSON.stringify(rIfn));
    checar(
      'dahua: conta SIP gravada e ativada',
      estado.dahua.sip.SIPServer === cfgInterfone.servidor &&
        estado.dahua.sip.UserID === 'fac30' &&
        estado.dahua.sip.AuthPassword === cfgInterfone.senha &&
        estado.dahua.sip.UserEnable === 'true',
      JSON.stringify({ ...estado.dahua.sip, AuthPassword: '(oculta)' }),
    );
    checar('dahua: lista telefônica gravada', estado.dahua.contatos.length === 2, String(estado.dahua.contatos.length));
    const gravSip = estado.dahua.gravacoesSip;
    const rIfn2 = await esperarResultado(enfileirar(30, { type: 'interfone_config', interfone: cfgInterfone }));
    checar(
      'dahua: interfone_config repetido não regrava',
      rIfn2?.ok === true && rIfn2.sip?.alterado === false && rIfn2.contatos?.iguais === 2 && estado.dahua.gravacoesSip === gravSip,
      JSON.stringify(rIfn2),
    );
    checar('dahua: senha SIP fora do resultado', !JSON.stringify([rIfn, rIfn2]).includes(cfgInterfone.senha));

    // Evento ao vivo ISOLADO (nenhum outro depois): se o parser depender do
    // boundary seguinte, este acesso fica preso até a próxima pessoa passar.
    const antesDh = eventos.length;
    checar('dahua: stream de eventos assinada', empurrarEventoDahua('morador_5', 92));
    await sleep(1500);
    const evDh = eventos.slice(antesDh).find((e) => e.external_id === 'morador_5');
    checar('dahua: evento isolado chega sem esperar o próximo', !!evDh, JSON.stringify(eventos.slice(antesDh)));

    const rDhRem = await esperarResultado(
      enfileirar(30, { type: 'remove_users', faceIds: ['morador_5', 'visitante_8'] }),
    );
    checar('dahua: remove_users via RPC2', rDhRem?.ok === true && estado.dahua.usuarios.size === 0);

    checar('dahua: relógio sincronizado', estado.dahua.relogioSincronizado > 0, String(estado.dahua.relogioSincronizado));

    // ===== Aparelho cai da rede e volta: replay do log interno =====
    // A stream ao vivo não viu esses acessos (o agente não alcançava o
    // aparelho); eles ficaram só no log interno do terminal.

    // 1ª volta: estabelece a marca d'água SEM reprocessar o histórico.
    estado.dahua.registros = [
      { RecNo: '100', UserID: 'morador_5', CreateTime: String(Math.floor(Date.now() / 1000)), ErrorCode: '0' },
    ];
    await piscarAparelhoDahua(2500);
    await sleep(4000);

    // 2ª volta: agora sim, o que entrou durante a queda precisa ser recuperado.
    const antesReplay = eventos.length;
    const agoraSeg = Math.floor(Date.now() / 1000);
    estado.dahua.registros = [
      ...estado.dahua.registros,
      { RecNo: '101', UserID: 'morador_77', CreateTime: String(agoraSeg), ErrorCode: '0' },
      // Tentativa NEGADA pelo aparelho: reenviar como acesso corromperia a
      // auditoria (viraria "entrada" falsa na nuvem).
      { RecNo: '102', UserID: 'visitante_31', CreateTime: String(agoraSeg), ErrorCode: '16' },
    ];
    await piscarAparelhoDahua(2500);
    await sleep(5000);

    const replayed = eventos.slice(antesReplay);
    checar(
      'replay: acesso ocorrido na queda é recuperado',
      replayed.some((e) => e.external_id === 'morador_77'),
      JSON.stringify(replayed),
    );
    checar(
      'replay: vem marcado como backlog (não reabre a porta)',
      replayed.find((e) => e.external_id === 'morador_77')?.backlog === true,
    );
    checar(
      'replay: tentativa NEGADA no aparelho não vira acesso',
      !replayed.some((e) => e.external_id === 'visitante_31'),
      JSON.stringify(replayed.map((e) => e.external_id)),
    );
    checar(
      'replay: histórico anterior à marca dagua não é reprocessado',
      !replayed.some((e) => e.external_id === 'morador_5'),
      JSON.stringify(replayed.map((e) => e.external_id)),
    );

    // ===== Log interno com mais de 1024 registros (caso de campo, 24/09) =====
    // O SS 3530 MF corta o recordFinder em 1024 registros, do mais antigo ao
    // mais novo, qualquer que seja o `count`. Com o log acima disso, a busca
    // "os N primeiros" nunca via a passagem nova — o replay dizia "sem
    // novidade" e a entrada feita offline sumia. A busca tem de ser por janela
    // de horário (StartTime/EndTime).
    const dezDiasAtras = Math.floor(Date.now() / 1000) - 10 * 24 * 3600;
    const historicoAntigo = [];
    for (let n = 1; n <= 1100; n++) {
      historicoAntigo.push({ RecNo: String(n), UserID: `antigo_${n}`, CreateTime: String(dezDiasAtras + n), ErrorCode: '0' });
    }
    estado.dahua.registros = historicoAntigo;
    await piscarAparelhoDahua(2500);
    await sleep(4000);
    const antesLogCheio = eventos.length;
    estado.dahua.registros = [
      ...historicoAntigo,
      { RecNo: '1101', UserID: 'prestador_1101', CreateTime: String(Math.floor(Date.now() / 1000)), ErrorCode: '0' },
    ];
    await piscarAparelhoDahua(2500);
    await sleep(5000);
    const replayLogCheio = eventos.slice(antesLogCheio);
    checar(
      'replay: log com mais de 1024 registros recupera a passagem offline',
      replayLogCheio.some((e) => e.external_id === 'prestador_1101'),
      JSON.stringify(replayLogCheio.map((e) => e.external_id)),
    );
    checar(
      'replay: log cheio não reenvia histórico antigo',
      !replayLogCheio.some((e) => String(e.external_id).startsWith('antigo_')),
      String(replayLogCheio.filter((e) => String(e.external_id).startsWith('antigo_')).length),
    );

    // ===== Queda de internet: store-and-forward =====
    // O acesso acontece com a nuvem inalcançável. A pessoa passou pela porta;
    // perder esse registro é perder auditoria. O agente guarda em disco e
    // reenvia quando a nuvem volta.
    await nuvem.fecharAgora();
    await sleep(600);
    const antesQueda = eventos.length;
    empurrarEventoDahua('morador_99', 95); // credencial distinta: o debounce de 8s por pessoa descartaria uma repetida
    await sleep(1500);
    checar(
      'rede: nada chega enquanto a nuvem está fora',
      eventos.length === antesQueda,
      `${eventos.length - antesQueda} evento(s)`,
    );

    nuvem = criarNuvem();
    await sleep(4000); // poll volta a responder → dispara o flush da fila
    const evReenviado = eventos.slice(antesQueda).find((e) => e.external_id === 'morador_99');
    checar(
      'rede: acesso da queda é reenviado quando a nuvem volta',
      !!evReenviado,
      JSON.stringify(eventos.slice(antesQueda)),
    );

    // ===== Heartbeat de status =====
    checar(
      'status: ambos reportados online',
      statusRecebidos.some((s) => s.deviceId === 10 && s.online) &&
        statusRecebidos.some((s) => s.deviceId === 20 && s.online),
      JSON.stringify(statusRecebidos.slice(0, 6)),
    );

    // ===== Replay offline da Hikvision (janela de tempo) =====
    const condsAcs = estado.hik.acsEventConds;
    if (condsAcs.length > 0) {
      checar(
        'hik: replay manda janela de tempo',
        condsAcs.every((c) => !!c.startTime && !!c.endTime),
        JSON.stringify(condsAcs[0]),
      );
      checar(
        'hik: janela em ISO com offset (sem sufixo Z)',
        /[+-]\d{2}:\d{2}$/.test(condsAcs[0].startTime),
        condsAcs[0].startTime,
      );
    }

    // ===== Supervisor (tarefa 6): (tipo, fabricante) sem ouvinte =====
    // Uma câmera LPR Intelbras não pode herdar o ouvinte de eventos de
    // reconhecimento facial (o bug original: decisão só pelo `fabricante`,
    // sem olhar o `tipo`). Ao longo de toda a execução acima (dezenas de
    // segundos, vários ciclos de poll), o mock do device 40 só pode ter
    // recebido o PING da marca (comandos resolvem por família do fabricante
    // — C2 da revisão final: Dahua/Intelbras pinga em magicBox.cgi) — nunca
    // assinatura de eventos (eventManager attach), busca de log
    // (recordFinder) ou acerto de relógio (global.cgi).
    checar(
      'lpr/intelbras: mock só recebe o ping da marca, nenhuma assinatura de eventos',
      lprRequisicoes.length > 0 && lprRequisicoes.every((r) => r === 'GET /cgi-bin/magicBox.cgi'),
      `requisições recebidas: ${JSON.stringify([...new Set(lprRequisicoes)])}`,
    );
    checar(
      'lpr/intelbras: agente loga "sem driver" (uma vez) em vez de tentar assinar',
      logAgente.join('').includes(`sem driver para ${DEVICES[40].tipo}/${DEVICES[40].fabricante}`),
    );

    // ===== Descoberta na rede (etapa 3) =====
    await sleep(3000);
    const comIntelbras = descobertos.find((d) => (d.achados || []).some((a) => a.mac === 'b4:4c:3b:f4:e3:01'));
    checar('descoberta: facial Intelbras simulado chegou à nuvem', !!comIntelbras, JSON.stringify(descobertos.slice(-1)));
    const antesPedido = descobertos.length;
    pedirDescoberta = true;
    await sleep(6000);
    checar('descoberta: "Procurar na rede" do portal gera nova descoberta', descobertos.length > antesPedido, String(descobertos.length));

    // ===== Módulo Guarita (Nice / Linear) — contra o SIMULADOR =====
    const esperarAte = async (cond, ms = 8000) => {
      const limite = Date.now() + ms;
      while (Date.now() < limite) {
        if (cond()) return true;
        await sleep(100);
      }
      return false;
    };
    checar(
      'guarita: conectou com a palavra de autorização e mandou o estado',
      await esperarAte(() => guaritaNuvem.estados.some((e) => e.conectado === true && e.autorizado === true && e.total_dispositivos === 2)),
      JSON.stringify(guaritaNuvem.estados.slice(-2)),
    );
    checar('guarita: palavra nunca vai na rota de estado', !JSON.stringify(guaritaNuvem.estados).includes(PALAVRA_GUARITA));
    checar(
      'guarita: evento da memória recuperado ao conectar',
      await esperarAte(() => guaritaNuvem.eventos.some((e) => e.origem === 'recuperacao' && e.frame_hex === '000F086E080000010125210005004000')),
      JSON.stringify(guaritaNuvem.eventos.slice(0, 3)),
    );
    guaritaNuvem.ops.push({ id: 1, tipo: 'cadastrar', frame_hex: dispositivoGuarita(3, 6).toString('hex').toUpperCase() });
    guaritaNuvem.ops.push({ id: 2, tipo: 'importar' });
    checar(
      'guarita: cadastro gravado com resposta 0x00',
      (await esperarAte(() => guaritaNuvem.resultados.some((r) => r.id === 1 && r.ok === true && r.codigo === 0))) &&
        guaritaSim.memoria.dispositivos.length === 3,
      JSON.stringify(guaritaNuvem.resultados),
    );
    checar(
      'guarita: importação devolve os 3 dispositivos e fecha com fim',
      await esperarAte(() => guaritaNuvem.resultados.some((r) => r.id === 2 && r.ok === true && r.fim === true && r.frames_hex.length === 3)),
      JSON.stringify(guaritaNuvem.resultados.filter((r) => r.id === 2).map((r) => ({ ...r, frames_hex: r.frames_hex && r.frames_hex.length }))),
    );
    const cRele = enfileirar(60, { type: 'guarita_rele', payload: { tipo_receptor: 1, num_receptor: 1, rele: 1 } });
    const rRele = await esperarResultado(cRele);
    checar('guarita: guarita_rele pela ponte → OK', rRele?.ok === true, JSON.stringify(rRele));
    checar('guarita: um clique = um frame do comando 13', guaritaSim.comandosRecebidos(13).length === 1, String(guaritaSim.comandosRecebidos(13).length));
    checar(
      'guarita: o evento tipo 6 da abertura chega pela rota do Guarita (ao vivo)',
      await esperarAte(() => guaritaNuvem.eventos.some((e) => e.origem === 'ao_vivo' && e.frame_hex.startsWith('60'))),
      JSON.stringify(guaritaNuvem.eventos.slice(-2)),
    );
    guaritaSim.injetarNaoCadastrado({ comando: 42, tipo: 1, serialHex: '1A2B3C4', contador: 0x1234 });
    checar(
      'guarita: controle não cadastrado (42) chega com serial e contador',
      await esperarAte(() => guaritaNuvem.naoCadastrados.some((n) => n.serial_hex === '1A2B3C4' && n.contador === 0x1234)),
      JSON.stringify(guaritaNuvem.naoCadastrados),
    );
    checar('guarita: evento do Guarita nunca vai pela rota /event (facial)', guaritaNuvem.pedidosEventFacial === 0);
    checar(
      'guarita: todo poll declara capacidades=guarita',
      guaritaNuvem.urlsDoPoll.length > 0 && guaritaNuvem.urlsDoPoll.every((u) => /[?&]capacidades=guarita(&|$)/.test(u)),
      JSON.stringify(guaritaNuvem.urlsDoPoll.slice(0, 2)),
    );
    checar(
      'guarita: telemetria declara capacidades',
      telemetrias.length > 0 && JSON.stringify(telemetrias[telemetrias.length - 1].capacidades) === '["guarita"]',
      JSON.stringify(telemetrias[telemetrias.length - 1] && telemetrias[telemetrias.length - 1].capacidades),
    );
    checar(
      'guarita: o simulador não recebeu nenhum comando proibido',
      guaritaSim.comandosProibidosRecebidos().length === 0,
      guaritaSim.comandosProibidosRecebidos().map((b) => b.toString('hex')).join(','),
    );
    checar('guarita: uma conexão só (o ping não abre outra)', guaritaSim.conexoesAceitas === 1, String(guaritaSim.conexoesAceitas));
    checar(
      'guarita: heartbeat reporta o Guarita online',
      statusRecebidos.some((s) => s.deviceId === 60 && s.online),
      JSON.stringify(statusRecebidos.filter((s) => s.deviceId === 60).slice(-2)),
    );

    // ===== PIN/QR no facial: enroll com credencial + abertura por senha =====
    // Por marca: enroll com `credencial` (PIN = externalId, senha, cartão, modo,
    // nova:true) grava usuário com senha e cartão; uma abertura por senha chega
    // à nuvem falsa com metodo:'senha'. Valores de teste distintos por marca.
    const PIN_HIK = '482913';
    const PIN_DAHUA = '573021';
    const PIN_CID = '640118';
    const QR_HIK = '111122223333';
    const QR_DAHUA = '444455556666';
    const QR_CID = '777788889999';
    const fotoCred = Buffer.alloc(3000, 3).toString('base64');
    const esperarEvento = async (pred, ms = 12000) => {
      const fim = Date.now() + ms;
      while (Date.now() < fim) {
        const achado = eventos.find(pred);
        if (achado) return achado;
        await sleep(100);
      }
      return null;
    };
    const esperarStream = async (obter) => {
      for (let i = 0; i < 100 && !obter(); i++) await sleep(100);
      return !!obter();
    };

    // --- Hikvision ---
    const cCredHik = enfileirar(10, {
      type: 'enroll', externalId: PIN_HIK, nome: 'Visitante Hik', fotoBase64: fotoCred,
      credencial: { senha: PIN_HIK, cartao: QR_HIK, modo: 'id_e_senha', nova: true },
    });
    const rCredHik = await esperarResultado(cCredHik);
    checar('credencial hik: enroll OK', rCredHik?.ok === true, JSON.stringify(rCredHik));
    checar('credencial hik: senha no usuário (verifyMode com senha)',
      estado.hik.usuarios.get(PIN_HIK)?.password === PIN_HIK && /pw/i.test(estado.hik.usuarios.get(PIN_HIK)?.userVerifyMode || ''));
    checar('credencial hik: cartão gravado para o usuário', estado.hik.cartoes.get(QR_HIK)?.employeeNo === PIN_HIK);
    const rConfHik = await esperarResultado(
      enfileirar(10, { type: 'enroll', externalId: PIN_HIK, nome: 'Outro', credencial: { senha: PIN_HIK, modo: 'id_e_senha', nova: true } }),
    );
    checar('credencial hik: ID que já existe → conflito, sem sobrescrever',
      rConfHik?.ok === false && rConfHik?.conflito === true && estado.hik.usuarios.get(PIN_HIK)?.name === 'Visitante Hik', JSON.stringify(rConfHik));
    checar('credencial hik: stream de eventos ativa', await esperarStream(() => streamRes));
    streamRes?.write(eventoSenhaHik(PIN_HIK));
    const evSenhaHik = await esperarEvento((e) => e.external_id === PIN_HIK);
    checar('credencial hik: abertura por senha chega com metodo=senha e external_id=PIN',
      evSenhaHik?.metodo === 'senha', JSON.stringify(evSenhaHik));
    const rModoHik = await esperarResultado(enfileirar(10, { type: 'modo_verificacao', acao: 'ajustar' }));
    checar('credencial hik: modo_verificacao é por usuário', rModoHik?.ok === true && rModoHik?.porUsuario === true && rModoHik?.aceitaSenhaCartao === true, JSON.stringify(rModoHik));

    // --- Intelbras / Dahua ---
    const cCredDh = enfileirar(30, {
      type: 'enroll', externalId: PIN_DAHUA, nome: 'Visitante Dahua', fotoBase64: fotoCred,
      credencial: { senha: PIN_DAHUA, cartao: QR_DAHUA, modo: 'id_e_senha', nova: true },
    });
    const rCredDh = await esperarResultado(cCredDh);
    checar('credencial dahua: enroll OK', rCredDh?.ok === true && rCredDh?.cartao === 'gravado', JSON.stringify(rCredDh));
    checar('credencial dahua: Password no usuário', estado.dahua.usuarios.get(PIN_DAHUA)?.Password === PIN_DAHUA);
    checar('credencial dahua: cartão gravado (AccessCard) para o usuário', estado.dahua.cartoes.get(QR_DAHUA)?.UserID === PIN_DAHUA);
    checar('credencial dahua: stream de eventos ativa', await esperarStream(() => streamDahua));
    streamDahua?.write(eventoSenhaDahua(PIN_DAHUA));
    const evSenhaDh = await esperarEvento((e) => e.external_id === PIN_DAHUA);
    checar('credencial dahua: abertura por senha (Method 21) chega com metodo=senha e external_id=PIN',
      evSenhaDh?.metodo === 'senha', JSON.stringify(evSenhaDh));
    // Modo de verificação do terminal: ler não altera; ajustar grava Method=35.
    const rLerDh = await esperarResultado(enfileirar(30, { type: 'modo_verificacao', acao: 'ler' }));
    checar('credencial dahua: modo_verificacao ler → não aceita senha/cartão (Method 1)',
      rLerDh?.ok === true && rLerDh?.aceitaSenhaCartao === false && estado.dahua.accessMethod === 1, JSON.stringify(rLerDh));
    const rAjDh = await esperarResultado(enfileirar(30, { type: 'modo_verificacao', acao: 'ajustar' }));
    checar('credencial dahua: modo_verificacao ajustar → Method 35 e aceita senha/cartão',
      rAjDh?.ok === true && rAjDh?.aceitaSenhaCartao === true && estado.dahua.accessMethod === 35, JSON.stringify(rAjDh));
    const rLer2Dh = await esperarResultado(enfileirar(30, { type: 'modo_verificacao', acao: 'ler' }));
    checar('credencial dahua: modo_verificacao ler depois do ajuste', rLer2Dh?.ok === true && rLer2Dh?.aceitaSenhaCartao === true, JSON.stringify(rLer2Dh));

    // --- Control iD ---
    const cCredCid = enfileirar(20, {
      type: 'enroll', externalId: PIN_CID, nome: 'Visitante CID', fotoBase64: fotoCred,
      credencial: { senha: PIN_CID, cartao: QR_CID, modo: 'id_e_senha', nova: true },
    });
    const rCredCid = await esperarResultado(cCredCid);
    checar('credencial cid: enroll OK', rCredCid?.ok === true, JSON.stringify(rCredCid));
    const idCredCid = String(rCredCid?.faceId);
    checar('credencial cid: matrícula = PIN', estado.cid.usuarios.get(idCredCid)?.registration === PIN_CID);
    checar('credencial cid: pin criado para o usuário',
      [...estado.cid.pins.values()].some((p) => String(p.user_id) === idCredCid && String(p.value) === PIN_CID));
    checar('credencial cid: card criado para o usuário',
      [...estado.cid.cards.values()].some((c) => String(c.user_id) === idCredCid && String(c.value) === QR_CID));
    const rConfCid = await esperarResultado(
      enfileirar(20, { type: 'enroll', externalId: PIN_CID, nome: 'Outro', credencial: { senha: PIN_CID, modo: 'id_e_senha', nova: true } }),
    );
    checar('credencial cid: matrícula que já existe → conflito, sem criar outro usuário',
      rConfCid?.ok === false && rConfCid?.conflito === true
        && [...estado.cid.usuarios.values()].filter((u) => u.registration === PIN_CID).length === 1, JSON.stringify(rConfCid));
    registrarAcessoPorSenhaControlId(9101, idCredCid, PIN_CID);
    // O poller do Control iD é por polling (3 s): o driver traduz o user_id
    // interno do log para a matrícula (= PIN), que a nuvem resolve pela Facial_Credenciais.
    const evSenhaCid = await esperarEvento((e) => e.external_id === PIN_CID && e.metodo === 'senha', 15000);
    checar('credencial cid: abertura por senha (pin_value) chega com metodo=senha e external_id=PIN (matrícula, não o id interno)', !!evSenhaCid, JSON.stringify(eventos.slice(-3)));
    const rModoCid = await esperarResultado(enfileirar(20, { type: 'modo_verificacao', acao: 'ler' }));
    checar('credencial cid: modo_verificacao é por usuário', rModoCid?.ok === true && rModoCid?.porUsuario === true && rModoCid?.aceitaSenhaCartao === true, JSON.stringify(rModoCid));

    // PIN e número do QR nunca aparecem no log do agente.
    const logTudo = logAgente.join('');
    const vazou = [PIN_HIK, PIN_DAHUA, PIN_CID, QR_HIK, QR_DAHUA, QR_CID].filter((v) => logTudo.includes(v));
    checar('credencial: PIN/QR nunca no log do agente', vazou.length === 0, `${vazou.length} valor(es) no log`);

    // ===== Telemetria (tarefa 7) =====
    // TELEMETRIA_INTERVAL_MS=1000 no spawn do agente — não precisa esperar o
    // 1min de produção para o cenário confirmar que a telemetria chegou.
    checar('telemetria: chegou ao menos uma vez', telemetrias.length > 0, JSON.stringify(telemetrias.slice(0, 1)));
    const ultimaTelemetria = telemetrias[telemetrias.length - 1];
    checar('telemetria: traz a versão do agente', typeof ultimaTelemetria?.versao === 'string' && ultimaTelemetria.versao.length > 0, JSON.stringify(ultimaTelemetria));
    checar('telemetria: traz o SO (os.platform()+release())', typeof ultimaTelemetria?.so === 'string' && ultimaTelemetria.so.length > 0, ultimaTelemetria?.so);
    checar('telemetria: traz iniciado_em', typeof ultimaTelemetria?.iniciado_em === 'string' && ultimaTelemetria.iniciado_em.length > 0, ultimaTelemetria?.iniciado_em);
    checar(
      'telemetria: traz os dispositivos com saúde (id/driver/online/ouvinte_ativo)',
      Array.isArray(ultimaTelemetria?.dispositivos) &&
        ultimaTelemetria.dispositivos.some(
          (d) => d.id === 10 && d.driver === 'hikvision-facial' && d.online === true && d.ouvinte_ativo === true,
        ),
      JSON.stringify(ultimaTelemetria?.dispositivos),
    );
    // I8 da revisão final: `online` vem do heartbeat — a catraca (sem
    // ouvinte facial) responde ao ping e tem de aparecer online.
    checar(
      'telemetria: online vem do heartbeat (catraca sem ouvinte aparece online)',
      ultimaTelemetria?.dispositivos?.some((d) => d.id === 50 && d.online === true && d.ouvinte_ativo === false),
      JSON.stringify(ultimaTelemetria?.dispositivos?.find((d) => d.id === 50)),
    );
    checar(
      'telemetria: Guarita com driver linear-guarita, ouvinte ativo e online',
      ultimaTelemetria?.dispositivos?.some((d) => d.id === 60 && d.driver === 'linear-guarita' && d.ouvinte_ativo === true && d.online === true),
      JSON.stringify(ultimaTelemetria?.dispositivos?.find((d) => d.id === 60)),
    );
    checar(
      'telemetria: número (não string) de eventos_pendentes',
      typeof ultimaTelemetria?.eventos_pendentes === 'number',
      String(ultimaTelemetria?.eventos_pendentes),
    );
  } finally {
    agente.kill();
    void nuvem.fecharAgora();
    void hik.fecharAgora();
    void dahua.fecharAgora();
    void cid.fecharAgora();
    void lprMock.fecharAgora();
    void guaritaSim.fechar();
    respondedorDhip.close();
    try {
      if (streamRes) streamRes.end();
    } catch {
      /* stream já fechada */
    }
    fs.writeFileSync(path.join(__dirname, '.tmp-agent', 'agent-log.txt'), logAgente.join(''), 'utf8');
  }

  console.log('\n===== RESULTADO =====');
  for (const p of passes) console.log('  PASS  ' + p);
  for (const f of falhas) console.log('  FALHA ' + f);
  console.log(`\n${passes.length} passaram, ${falhas.length} falharam`);
  process.exit(falhas.length ? 1 : 0);
}

main().catch((e) => {
  console.error('harness quebrou:', e);
  process.exit(2);
});
