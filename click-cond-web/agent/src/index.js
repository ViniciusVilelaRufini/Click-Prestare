#!/usr/bin/env node
/* eslint-disable no-console */
'use strict';

/**
 * Agente Local — Click Portaria
 * =============================
 *
 * Roda numa máquina sempre-ligada DENTRO da rede do condomínio (Raspberry Pi,
 * mini PC, etc.). Faz a ponte entre a nuvem e os aparelhos da LAN:
 *
 *   - Conecta PARA FORA (nuvem) → não precisa liberar porta no roteador.
 *   - Faz polling de comandos pendentes de cada device que gerencia.
 *   - Executa o comando no aparelho da LAN (abrir porta, cadastrar rosto, ping).
 *   - Devolve o resultado para a nuvem.
 *
 * Sem dependências externas: usa só módulos nativos do Node 18+.
 *
 * Configuração (variáveis de ambiente ou arquivo .env ao lado deste arquivo):
 *   API_URL        Base da API na nuvem. Ex.: https://api.prestarecondominios.com.br
 *   DEVICE_TOKENS  Tokens dos devices (o webhook_token de cada um), separados
 *                  por vírgula. Copie do portal: botão "Copiar URL Webhook" —
 *                  o token é o trecho final da URL.
 *   POLL_INTERVAL_MS  (opcional) intervalo de polling. Default vem da nuvem.
 *   LAN_TIMEOUT_MS    (opcional) timeout das chamadas ao aparelho. Default 8000.
 *
 * Uso:
 *   node index.js
 */

// Buffer dos console.* para o suporte remoto (agente.registros): instalado antes
// de qualquer log; `bufferInstalado()` o devolve a quem atende o pedido.
require('./core/registros').instalarBuffer();

const http = require('http');
const fs = require('fs');
const path = require('path');
const { AGENT_VERSION } = require('./versao');
const {
  lanRequest: lanRequestComTimeout,
  okFrom,
  sleep,
  classificarFalha,
} = require('./lib/http');
const { normalizarFabricante } = require('./lib/fabricante');
const { criarDespachante, criarCicloDePing, PING_TIMEOUT_MS } = require('./core/despacho');
const { criarMemoriaDeEco, avancarMarcaCobrindoEco } = require('./core/eco-replay');
const { corpoDoEventoDeAcesso } = require('./core/evento-acesso');
const { mascararId, mascararTexto } = require('./lib/mascara-credencial');
const {
  intervaloDePoll,
  entradasValidas,
  avaliarRespostaDoPoll,
  POLL_MIN_MS,
} = require('./core/entrada-nuvem');
const { criarExclusivoPorChave } = require('./core/exclusivo');
const { criarBarreiraDeCadastro } = require('./core/barreira-cadastro');
const {
  configDir,
  deviceBaselines,
  loadBaselines,
  setBaseline,
} = require('./core/estado');
const {
  enqueueOfflineEvent,
  flushOfflineEvents,
  flushEmCurso: flushOfflineEmCurso,
  pendentes,
  estadoDaFila,
  respostaTransitoria,
} = require('./core/fila-offline');
const { criarSuporte } = require('./core/suporte');
const { criarCameras } = require('./core/cameras');
const cameraIp = require('./drivers/camera-ip');
const { isSeaReal, temLacoDeReinicio } = require('./core/atualizador');
const { montarRegistros, bufferInstalado } = require('./core/registros');
const {
  configurar: configurarNuvem,
  cloudRequest,
  agoraDaNuvem,
} = require('./core/nuvem');
const { Supervisor } = require('./core/supervisor');
const { iniciarTelemetria, enviarTelemetria, criarEnvioSemRajada } = require('./core/telemetria');
const { criarAtualizador } = require('./core/atualizador');
const { criarVerificacaoForcada } = require('./core/verificacao-forcada');
const { descobrir } = require('./descoberta');
const { criarAgendador } = require('./descoberta/agendador');
const { lerTabelaArp } = require('./descoberta/arp');
const {
  resolverDriver,
  resolverDriverDeEventos,
  resolverOuvinte,
  replayEmTodaReconexao,
  TIPO_GUARITA,
} = require('./drivers/registro');
const { urlComCapacidades, capacidadesDoAgente } = require('./core/capacidades');
const { criarTela } = require('./core/tela');
const { identificarProcesso, executarPadrao } = require('./core/tela-processo');
const { novoTokenDoPoll, gravarTokenNoEnv } = require('./core/rotacao-token');
const dahuaFacial = require('./drivers/dahua-facial');
const hikvisionFacial = require('./drivers/hikvision-facial');
const controlidFacial = require('./drivers/controlid-facial');
const linearGuarita = require('./drivers/linear-guarita');
const lprCamera = require('./drivers/lpr-camera');
const { avaliarAcessoLiveView, origensLiveView } = require('./core/liveview-acesso');

/**
 * Fabricantes que NÃO falam HTTP para comandos. Usam protocolo binário em
 * porta própria / SDK — não dá para acionar por requisição HTTP. Validado
 * contra documentação pública (jun/2026). Use botoeira/relé HTTP genérico ou
 * um bridge SDK para esses casos.
 */
const SEM_COMANDO_HTTP = {
  zkteco: 'protocolo TCP/UDP na porta 4370 (PULL/PUSH SDK)',
  topdata: 'protocolo TCP na porta 3570 (SDK Inner)',
  henry: 'protocolo proprietário (SDK Henry)',
};

// ---------- Config ----------

loadDotEnv();

let API_URL = (process.env.API_URL || '').replace(/\/+$/, '');
// core/nuvem.js não lê API_URL global — recebe a config explicitamente.
configurarNuvem({ apiUrl: API_URL });
// Modo condomínio: UM token gerencia todos os dispositivos do condomínio.
let AGENT_TOKEN = (process.env.AGENT_TOKEN || '').trim();
// Modo legado (opcional): um token por dispositivo, separados por vírgula.
let DEVICE_TOKENS = (process.env.DEVICE_TOKENS || '')
  .split(',')
  .map((t) => t.trim())
  .filter(Boolean);
// Piso do intervalo de polling (ver core/entrada-nuvem.js): nem o .env nem a
// nuvem conseguem baixar disto — `poll_interval_ms` torto ou minúsculo virava
// laço apertado. POLL_INTERVAL_MIN_MS só existe para o harness (que roda com
// 300 ms de propósito); em produção fica no padrão de 1000 ms.
const POLL_MIN = intervaloDePoll(process.env.POLL_INTERVAL_MIN_MS, POLL_MIN_MS, 1);
const DEFAULT_POLL_MS = intervaloDePoll(process.env.POLL_INTERVAL_MS, 2000, POLL_MIN);
const LAN_TIMEOUT_MS = Number(process.env.LAN_TIMEOUT_MS || 8000);
// lib/http.js não conhece LAN_TIMEOUT_MS (é config de módulo, carregada do
// .env aqui). Este wrapper fecha sobre o valor configurado e mantém todas as
// chamadas a lanRequest(...) espalhadas pelo arquivo inalteradas.
//
// `permitirBasic`: este wrapper só é usado pelo fallback REST GENÉRICO
// (fabricante sem driver: botoeira/relé HTTP comum), o único caminho em que
// um aparelho pode legitimamente pedir Basic. Os drivers Dahua/Intelbras,
// Hikvision e Control iD têm o próprio lanRequest, sem a opção — a senha
// deles nunca sai em Basic (ver request() em lib/http.js).
function lanRequest(device, method, pathname, opts) {
  return lanRequestComTimeout(
    device,
    method,
    pathname,
    { permitirBasic: true, ...opts },
    LAN_TIMEOUT_MS,
  );
}
// Os drivers também falam LAN e não leem `process.env` (ficam testáveis
// isolados) — recebem o mesmo timeout por configurar(), assim como
// core/nuvem.js recebe apiUrl.
dahuaFacial.configurar({ lanTimeoutMs: LAN_TIMEOUT_MS });
hikvisionFacial.configurar({ lanTimeoutMs: LAN_TIMEOUT_MS });
controlidFacial.configurar({ lanTimeoutMs: LAN_TIMEOUT_MS });
// Intervalo do heartbeat de status do aparelho (online/offline no portal).
const DEVICE_STATUS_INTERVAL_MS = Number(
  process.env.DEVICE_STATUS_INTERVAL_MS || 5000,
);
// Prazo do ping do heartbeat, por aparelho. Curto de propósito e separado do
// LAN_TIMEOUT_MS (8 s, que vale para os COMANDOS): o heartbeat só responde
// "está vivo?", e um aparelho mudo não pode segurar o status dos outros.
const DEVICE_PING_TIMEOUT_MS = Number(process.env.DEVICE_PING_TIMEOUT_MS) > 0
  ? Number(process.env.DEVICE_PING_TIMEOUT_MS)
  : PING_TIMEOUT_MS;
// Intervalo da telemetria (versão + saúde por device + fila offline) —
// produção usa o default de 60s; o harness passa um valor curto via env
// para não esperar um minuto inteiro pelo cenário (ver core/telemetria.js).
const TELEMETRIA_INTERVAL_MS = Number(
  process.env.TELEMETRIA_INTERVAL_MS || 60000,
);
// Só para o harness/testes: substitui o multicast real por destinos unicast
// ("dhip@127.0.0.1:47810,sadp@127.0.0.1:47020"). Vazio em produção.
const DESCOBERTA_DESTINOS = String(process.env.DESCOBERTA_DESTINOS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
  .map((s) => {
    const [protocolo, resto] = s.split('@');
    const [host, porta] = String(resto || '').split(':');
    return { protocolo, host, porta: Number(porta) };
  })
  .filter((d) => d.host && d.porta);
// Só para o harness/testes: substitui a varredura HTTP real (254 GETs por
// /24 em cada interface) por uma lista fixa de "host:porta" — senão o
// cenário "Procurar na rede" varreria a LAN de verdade da máquina que roda
// o harness. Vazio em produção.
const DESCOBERTA_HOSTS_VARREDURA = String(process.env.DESCOBERTA_HOSTS_VARREDURA || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
// Hora de início do processo — vai na telemetria (`iniciado_em`) para o
// portal saber há quanto tempo o agente está de pé, sem depender do relógio
// desta máquina (que pode estar desviado — ver core/nuvem.js).
const INICIADO_EM = new Date().toISOString();
// Auto-atualização (tarefa 8): só age rodando como executável SEA (senão só
// loga — ver core/atualizador.js). Uma instância só, com as dependências
// reais (produção); os testes usam `criarAtualizador` com tudo injetado.
// `apiUrl` é uma função (não a string direto) porque API_URL pode mudar
// depois de firstRunSetup() (configuração interativa na 1ª execução), que
// roda depois deste `criarAtualizador()`.
// `aoMudarEstado`: cada mudança do estado da atualização (verificando →
// baixando → instalando…) dispara uma telemetria imediata, para a tela ver em
// segundos. Quem sabe enviar telemetria é o laço do condomínio (tem o token e
// o supervisor), que nasce depois — por isso passa por esta variável, que
// `runCondoLoop` preenche; até lá (e no modo legado) é um no-op.
let aoMudarEstadoDaAtualizacao = () => {};
const atualizador = criarAtualizador({
  apiUrl: () => API_URL,
  aoMudarEstado: () => aoMudarEstadoDaAtualizacao(),
});
// "Atualizar agora" (flag `verificar_atualizacao` do poll): dispara a mesma
// verificação das 6 h, uma por vez e no máximo uma forçada por minuto (ver
// core/verificacao-forcada.js).
const verificacaoForcada = criarVerificacaoForcada({
  verificar: (token) => atualizador.verificar(token),
  emAndamento: () => atualizador.verificacaoEmAndamento(),
});
// deviceId → último status online reportado (loga só na mudança).
const lastDeviceOnline = new Map();
const offlineDesde = new Map(); // deviceId → quando ficou offline (ms)
// Ciclo de vida do ouvinte de eventos por device (assina uma vez, reconecta
// com espera crescente se `escutar` falhar, para quando o device sai da
// lista) fica em `supervisor` (criado dentro de `runCondoLoop`, ver
// src/core/supervisor.js) — substitui o antigo Set `driverListenersAtivos`.
// deviceId → maior RecNo/serialNo/ID de log de acesso já processado no
// dispositivo (Map + funções de leitura/gravação em core/estado.js).
loadBaselines();
// Devices com recuperação de log offline em curso — evita corrida entre a
// recuperação (syncDeviceOfflineLogs) e o avanço de baseline do heartbeat
// (advanceBaselineWhileOnline), e entre dois gatilhos de recuperação
// concorrentes (heartbeat vs. `aoConectar` do stream). Genérico por device
// id: não pertence a driver nenhum, para tarefas 5/6 usarem sem mudança.
const offlineSyncBusy = new Set();
// O replay do log offline roda em TODA reconexão do stream e também na
// transição offline→online do heartbeat. Por aparelho, nunca dois ao mesmo
// tempo; um pedido que chega com um replay em curso vira uma execução a mais
// quando ele terminar (ver core/exclusivo.js) — não é descartado, senão a
// janela da reconexão que acabou de acontecer ficaria sem cobertura.
const replayOffline = criarExclusivoPorChave();
// N5 (core/barreira-cadastro.js): cadastro de um aparelho espera o replay do
// log offline dele (e o reenvio da fila offline) terminar — a nuvem precisa
// saber da passagem offline antes de o re-sync regravar o aparelho.
const barreiraDeCadastro = criarBarreiraDeCadastro({
  ocupado: (id) => replayOffline.ocupado(id) || offlineSyncBusy.has(id) || flushOfflineEmCurso(),
});
function agendarReplayOffline(token, device) {
  return replayOffline
    .rodar(device.id, () => syncDeviceOfflineLogs(token, device))
    .catch((e) =>
      console.error(`[agente] ${device.nome}: erro ao sincronizar acessos offline:`, e.message || e),
    );
}

// Eco do replay (core/eco-replay.js): eventos AO VIVO recentes por aparelho,
// para o replay não reenviar como backlog a passagem que o stream já
// entregou. O instante é o relógio desta máquina CORRIGIDO pela nuvem
// (`agoraDaNuvem`), não o `Date.now()` cru: é com essa mesma hora que o
// agente acerta o relógio do aparelho (`acertarRelogio`), então é ela que se
// compara com o `CreateTime` do log — o PC da portaria pode estar minutos
// fora, e a janela do eco é de 15 s.
const ecoReplay = criarMemoriaDeEco();
function instanteDoEco() {
  return agoraDaNuvem().getTime();
}

/**
 * Avança a marca d'água de um aparelho online (só driver que tem
 * `advanceBaselineWhileOnline`). Se a marca andou, tudo o que chegou ao vivo
 * até o FIM da busca já está abaixo dela e nunca volta num replay — sai da
 * memória de eco, senão consumiria uma passagem nova da mesma pessoa. A
 * regra (instante do fim, não do início; replay em curso não limpa) mora e é
 * testada em core/eco-replay.js (`avancarMarcaCobrindoEco`). Nunca rejeita.
 */
function avancarMarcaOnline(device, force) {
  const driver = resolverDriverDeEventos(device);
  if (!driver || typeof driver.advanceBaselineWhileOnline !== 'function') return;
  void avancarMarcaCobrindoEco({
    eco: ecoReplay,
    deviceId: device.id,
    lerMarca: () => deviceBaselines.get(device.id),
    avancar: () => driver.advanceBaselineWhileOnline(device, force),
    agora: instanteDoEco,
    ocupado: () => offlineSyncBusy.has(device.id) || replayOffline.ocupado(device.id),
  });
}

/**
 * Bancada 13/12 (SS 3530): a abertura por SENHA/cartão/QR fica no log do
 * aparelho (Method 21, Status 1), mas o evento ao vivo `AccessControl` não
 * chega pelo stream — e com o aparelho online a marca d'água só ANDA (nunca
 * reenvia), então a passagem sumia. Antes de avançar a marca, lê o log acima
 * dela e envia as aberturas por credencial (nunca rosto: esse vem pelo
 * `_DoorFace_` ao vivo) que não foram eco do stream nem já enviadas por aqui.
 * Só driver com `buscarDesde` + `advanceBaselineWhileOnline` (Dahua/Intelbras).
 * Nunca rejeita.
 */
const CREDENCIAL_ONLINE_INTERVALO_MS = 30 * 1000;
const ultimaVarreduraCredencial = new Map(); // deviceId → ms
const credenciaisJaEnviadas = new Map(); // deviceId → Set de marcas (RecNo)

async function repassarCredenciaisOnline(token, device, force = false) {
  const driver = resolverDriverDeEventos(device);
  if (!driver || typeof driver.buscarDesde !== 'function' || typeof driver.advanceBaselineWhileOnline !== 'function') return;
  const agora = Date.now();
  if (!force && agora - (ultimaVarreduraCredencial.get(device.id) || 0) < CREDENCIAL_ONLINE_INTERVALO_MS) return;
  if (offlineSyncBusy.has(device.id) || replayOffline.ocupado(device.id)) return;
  const baseline = deviceBaselines.get(device.id);
  if (baseline === undefined) return;
  ultimaVarreduraCredencial.set(device.id, agora);
  offlineSyncBusy.add(device.id);
  try {
    const { eventos } = await driver.buscarDesde(device, baseline);
    const enviadas = credenciaisJaEnviadas.get(device.id) || new Set();
    credenciaisJaEnviadas.set(device.id, enviadas);
    const novas = (eventos || []).filter(
      (ev) => ev && ev.metodo && ev.metodo !== 'face' && !enviadas.has(ev._marca),
    );
    if (novas.length === 0) return;
    const separados = ecoReplay.separarEcos(
      device.id,
      novas.map((ev) => ({ pessoa: ev.UserID, instanteMs: Date.parse(ev.timestamp), marca: ev._marca, ev })),
      instanteDoEco(),
    );
    const ecos = new Set(separados.ecos.map((r) => r.ev));
    for (const ev of novas) {
      enviadas.add(ev._marca);
      if (ecos.has(ev)) continue;
      console.log(
        `[agente] ${device.nome}: abertura por ${ev.metodo} no log (marca ${ev._marca}, ${mascararId(ev.UserID)}) — enviando`,
      );
      await forwardAccessEvent(token, device, ev, { backlog: true });
    }
    if (enviadas.size > 2000) {
      credenciaisJaEnviadas.set(device.id, new Set([...enviadas].slice(-1000)));
    }
  } catch (err) {
    console.error(`[agente] ${device.nome}: falha ao conferir aberturas por credencial no log: ${(err && err.message) || err}`);
  } finally {
    offlineSyncBusy.delete(device.id);
  }
}

/** Online: confere as aberturas por credencial no log e só DEPOIS avança a marca. */
function manterMarcaOnline(token, device, force) {
  void repassarCredenciaisOnline(token, device, force)
    .catch(() => {})
    .finally(() => avancarMarcaOnline(device, force));
}

// Devices do último poll (p/ o servidor de live view achar IP/credencial).
// Vigia das câmeras IP do condomínio (null no modo por dispositivo); o servidor local mostra a imagem delas.
let cameras = null;
let lastDevices = [];
// Porta local do preview ao vivo (só localhost; o navegador da portaria acessa).
const LIVEVIEW_PORT = Number(process.env.LIVEVIEW_PORT || 8788);

const temConfig = () => API_URL && (AGENT_TOKEN || DEVICE_TOKENS.length > 0);

main();

async function main() {
  // Rotação do log de serviço (tarefa 9): NÃO acontece aqui — o próprio
  // processo herda o handle de escrita do ">>" que o run-agent-service.cmd
  // usou pra lançá-lo (o cmd abre o arquivo ANTES de lançar o exe, e o
  // handle fica em uso durante toda a execução). Tentar renomear esse
  // arquivo de dentro do processo que está escrevendo nele falha com EBUSY
  // no Windows (silenciosamente, se o erro for só logado) — por isso a
  // rotação é feita no PRÓPRIO .cmd, dentro do laço, ANTES de lançar o exe
  // (nenhum processo segura o arquivo nesse momento). Ver run-agent-service.cmd.

  // Auto-atualização (tarefa 8): confere ANTES de tudo, mesmo sem config —
  // se esta é uma versão que acabou de ser trocada e já falhou 3 vezes
  // seguidas em completar um poll, reverte para a anterior e sai, em vez de
  // insistir numa versão quebrada. Roda uma vez por partida do processo.
  atualizador.verificarInicializacao();
  // Vigia (Important 3 da revisão): se ficou uma atualização pendente sem
  // confirmar nenhum poll 2xx, força a saída em 10min — sem isso, uma
  // versão que conecta mas nunca fecha um poll de verdade ficaria presa
  // pra sempre sem o contador de tentativas avançar.
  atualizador.iniciarVigiaDeConfirmacao();

  // Sem config? Se houver console (rodando manualmente), pergunta e salva o
  // .env sozinho — o operador não precisa abrir editor de texto. Rodando como
  // serviço (sem console), apenas avisa o que falta.
  if (!temConfig() && process.stdin.isTTY) {
    await firstRunSetup();
  }
  if (!temConfig()) {
    console.error(
      'Configuração faltando. Crie um .env com API_URL e AGENT_TOKEN (veja .env.example),',
    );
    console.error('ou rode o executável uma vez por uma janela de terminal para configurar.');
    process.exit(1);
  }

  console.log(`[agente] iniciando — versão ${AGENT_VERSION} — API: ${API_URL}`);
  startLiveViewServer(); // preview ao vivo da câmera (localhost) p/ o cadastro
  if (AGENT_TOKEN) {
    console.log('[agente] modo condomínio: 1 token gerencia todos os dispositivos');
    runCondoLoop(AGENT_TOKEN).catch((err) =>
      console.error('[agente] loop do condomínio morreu:', err),
    );
  } else {
    console.log(`[agente] gerenciando ${DEVICE_TOKENS.length} device(s)`);
    for (const token of DEVICE_TOKENS) {
      runDeviceLoop(token).catch((err) =>
        console.error(`[agente] loop do token ...${token.slice(-6)} morreu:`, err),
      );
    }
  }
}

/** Pergunta a config no terminal na primeira vez e grava o .env. */
async function firstRunSetup() {
  const readline = require('node:readline');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((res) => rl.question(q, (a) => res(a.trim())));

  console.log('\n=== Configuração inicial do Agente Local ===');
  console.log('(você só faz isso uma vez; depois é automático)\n');
  const urlIn = await ask('1) URL da API na nuvem (ex.: https://api.prestarecondominios.com.br): ');
  console.log('\n2) No portal, em Terminais de Dispositivos, clique "Copiar URL Webhook"');
  console.log('   em QUALQUER dispositivo e cole aqui (pode colar a URL inteira):');
  const tokenIn = await ask('   Token/URL: ');
  rl.close();

  API_URL = urlIn.replace(/\/+$/, '');
  AGENT_TOKEN = extractToken(tokenIn);
  configurarNuvem({ apiUrl: API_URL });

  const envPath = path.join(configDir(), '.env');
  fs.writeFileSync(envPath, `API_URL=${API_URL}\nAGENT_TOKEN=${AGENT_TOKEN}\n`, 'utf8');
  console.log(`\nConfiguração salva em: ${envPath}`);
  console.log('Iniciando o agente...\n');
}

/** Aceita o token puro ou a URL inteira do webhook e extrai só o token. */
function extractToken(input) {
  const m = String(input).match(/\/webhook\/([^/?#]+)/i);
  return (m ? m[1] : String(input)).trim();
}

// ---------- Loop modo condomínio (1 token → todos os dispositivos) ----------

async function runCondoLoop(token) {
  let pollMs = DEFAULT_POLL_MS;
  let errBackoff = 0;
  let lastStatusAt = 0; // throttle do heartbeat de status do aparelho
  // Auto-atualização (tarefa 8): só agenda depois do 1º poll bem-sucedido —
  // confirma que a versão atual fala com a nuvem (apaga atualizacao.json, se
  // havia uma pendente) antes de sequer considerar buscar outra.
  let atualizadorAgendado = false;

  // Um SupervisorDispositivo por device: resolve o driver, assina `escutar`
  // (uma vez) e reconecta sozinho (espera crescente) se a assinatura falhar.
  // `aoRecuperarOffline` é chamado pelo Supervisor toda vez que o driver
  // conecta. Dahua/Intelbras (`replayEmTodaReconexao`): o replay do log
  // interno roda em TODA reconexão — não só quando o heartbeat já tinha
  // marcado o device como offline. Entre o stream fechar e reabrir (o
  // aparelho fecha periodicamente por conta própria, e uma queda curta de
  // rede nem chega a virar "offline" no heartbeat de 5 s) existe uma janela
  // em que um acesso só fica no log do aparelho; sem o replay aqui essa
  // passagem nunca chegava à nuvem (e o próximo evento ao vivo ainda
  // empurrava a marca d'água por cima dela). O que o stream já tinha mandado
  // e reaparece no replay vai como `backlog` e a nuvem deduplica (runWebhook:
  // "Dedup de backlog" ±5 s + guardas de eco). Demais marcas: como antes, só
  // quando o heartbeat tinha marcado offline (ver `replayEmTodaReconexao`).
  // `agendarReplayOffline` garante um replay por vez por aparelho.
  // Ouvinte de eventos: tipo 'facial' (`resolverDriverDeEventos`) — uma
  // câmera LPR ou catraca da mesma marca não assina o stream de rostos — e o
  // laço de serviço do Módulo Guarita, tipo 'guarita' (`resolverOuvinte`).
  // O Guarita fala com a nuvem pelas rotas próprias, sob este token; o
  // evento dele NÃO passa por forwardAccessEvent (só registra, nunca abre).
  linearGuarita.configurar({
    requisitarNuvem: (metodo, caminho, corpo) =>
      cloudRequest(metodo, `/api/facial/agent/condo/${token}${caminho}`, corpo),
    agora: () => agoraDaNuvem().getTime(),
  });
  const supervisor = new Supervisor({
    resolverDriver: resolverOuvinte,
    aoEvento: (device, data) =>
      device.tipo === 'lpr' ? encaminharPlaca(token, device, data) : forwardAccessEvent(token, device, data),
    aoRecuperarOffline: (device) => {
      const estavaOffline = lastDeviceOnline.get(device.id) === false;
      if (estavaOffline) {
        lastDeviceOnline.set(device.id, true);
        offlineDesde.delete(device.id);
        console.log(
          `[agente] ${device.nome}: aparelho ONLINE (stream reconectou) — recuperando acessos offline`,
        );
      }
      if (estavaOffline || replayEmTodaReconexao(device)) agendarReplayOffline(token, device);
    },
  });

  // Comandos: uma fila por aparelho, aparelhos em paralelo (core/despacho.js).
  // Um facial desligado (8 s de timeout por chamada) não segura mais a
  // abertura do portão ao lado nem o próximo poll.
  const despachante = criarDespachante({
    executar: executeOnDevice,
    postarResultado: (device, cmd, result) =>
      cloudRequest('POST', `/api/facial/agent/condo/${token}/result`, {
        commandId: cmd.id,
        ...result,
      }),
  });

  // Heartbeat: pings em paralelo, prazo curto próprio, fora do caminho dos
  // comandos e sem empilhar ping no mesmo aparelho (core/despacho.js).
  const cicloDePing = criarCicloDePing({ pingar: doPing, timeoutMs: DEVICE_PING_TIMEOUT_MS });

  /** Um ciclo do heartbeat de status: pinga, aplica as transições
   *  online/offline e reporta à nuvem. Roda solto (não é aguardado pelo laço
   *  do poll); nunca rejeita. */
  async function rodarHeartbeat(devices) {
    try {
      const resultados = await cicloDePing.rodar(devices);
      const statuses = [];
      for (const { device, online, motivo } of resultados) {
        // `motivo` (credencial | sem_resposta | recusado | protocolo_inesperado
        // | null): campo a mais no corpo — a API atual lê só deviceId/online
        // (reportDeviceStatuses) e ignora o resto sem erro.
        statuses.push({ deviceId: device.id, online, motivo });
        // Loga só na MUDANÇA de estado (evita spam a cada ciclo).
        if (lastDeviceOnline.get(device.id) !== online) {
          lastDeviceOnline.set(device.id, online);
          console.log(
            `[agente] ${device.nome}: aparelho ${online ? 'ONLINE' : `OFFLINE (${motivo})`}`,
          );
          if (online) {
            // Voltou: some do mapa (a descoberta olha `offlineDesde` para
            // saber quem está caído há muito tempo — ver descoberta/agendador.js).
            offlineDesde.delete(device.id);
            // Transição offline→online: recupera a janela que a stream perdeu
            // e acerta o relógio (ele deriva; ver dahuaFacial.acertarRelogio).
            agendarReplayOffline(token, device);
            resolverDriverDeEventos(device)?.acertarRelogio?.(device, true)?.catch(() => {});
          } else {
            // Ficou offline agora: marca o instante para o agendador de
            // descoberta considerar varredura se persistir por muito tempo.
            offlineDesde.set(device.id, Date.now());
          }
        } else if (online) {
          // Online estável: só mantém a marca d'água atual (a stream já cobre
          // os eventos); assim o próximo reconnect só reprocessa a janela real.
          // Fora da janela de recovery em curso (evita corrida com ela).
          const driverDoDevice = resolverDriverDeEventos(device);
          if (!offlineSyncBusy.has(device.id) && !replayOffline.ocupado(device.id)) {
            manterMarcaOnline(token, device);
          }
          driverDoDevice?.acertarRelogio?.(device)?.catch(() => {});
        }
      }
      if (statuses.length > 0) {
        await cloudRequest(
          'POST',
          `/api/facial/agent/condo/${token}/device-status`,
          { statuses },
        ).catch(() => {});
      }
    } catch (err) {
      console.error(`[agente] erro no heartbeat de status: ${err.message || err}`);
    }
  }

  // Telemetria (tarefa 7): versão + SO + saúde por device (supervisor.saudeTodos()
  // + `online` do heartbeat)
  // + fila offline pendente, a cada TELEMETRIA_INTERVAL_MS — alimenta o card do
  // agente no portal (GET facial/agent/saude). Modo condomínio só: é o único que
  // tem `supervisor` (o modo legado por device não o usa). Guardamos o handle
  // do timer (mesma simetria de `_reconnectTimer`/`_clockSyncTimer` no
  // Supervisor) em vez de descartar o retorno — o loop do condomínio não para
  // sozinho hoje, mas o handle fica disponível para quem precisar (ex.: um
  // futuro shutdown gracioso), em vez de um `setInterval` solto e inacessível.
  // Tela inteira do PC (forma B, core/tela.js): pasta tela\, tarefa de logon,
  // canal local conferido e entrega do início. Tudo fora do laço; falha só loga.
  // A capacidade `tela` só é declarada com Windows + exe SEA + o nativo embutido.
  const tela = criarTelaSemFalha();
  const capacidades = capacidadesDoAgente({ tela: tela.telaDisponivel() });
  const opcoesTelemetria = {
    capacidades,
    tela: () => (tela.telaDisponivel() ? { ajudantes: tela.ajudantes() } : undefined),
    supervisor,
    pendentes,
    iniciadoEm: INICIADO_EM,
    // `online` por device = último heartbeat (ping), não o estado do ouvinte.
    onlineDoDispositivo: (id) => lastDeviceOnline.get(id) === true,
    // Estado da atualização (campo `atualizacao`), lido na hora de cada envio.
    atualizacao: () => atualizador.estadoDaAtualizacao(),
  };
  const telemetriaTimer = iniciarTelemetria(() => token, { ...opcoesTelemetria, intervaloMs: TELEMETRIA_INTERVAL_MS });
  // Mudou o estado da atualização → telemetria na hora (no máximo uma por
  // segundo; o último estado sempre sai). Falha de envio só loga.
  const telemetriaImediata = criarEnvioSemRajada(() => enviarTelemetria(token, opcoesTelemetria));
  aoMudarEstadoDaAtualizacao = () => telemetriaImediata.pedir();
  // Ajudante de tela entrou, saiu ou mudou (livre/bloqueada): o CRM vê na hora.
  tela.aoMudar(() => telemetriaImediata.pedir());

  // Etapa 3: descoberta na rede. Só lê (sem senha). O MAC dos devices
  // cadastrados que estão online vai junto: é assim que a nuvem aprende o MAC
  // de quem foi cadastrado antes desta versão, para reencontrá-lo se o IP mudar.
  const agendadorDescoberta = criarAgendador({
    descobrir: (o) =>
      descobrir({
        ...o,
        destinos: DESCOBERTA_DESTINOS.length ? DESCOBERTA_DESTINOS : undefined,
        hostsVarredura: DESCOBERTA_HOSTS_VARREDURA.length ? DESCOBERTA_HOSTS_VARREDURA : undefined,
      }),
    enviar: async (achados) => {
      const arp = await lerTabelaArp();
      const macs_cadastrados = lastDevices
        .filter((d) => lastDeviceOnline.get(d.id) === true && arp.has(d.ip))
        .map((d) => ({ id: d.id, mac: arp.get(d.ip) }));
      await cloudRequest('POST', `/api/facial/agent/condo/${token}/descobertos`, {
        achados,
        macs_cadastrados,
      }).catch((e) => console.error(`[agente] falha ao enviar descobertos: ${e.message || e}`));
    },
  });

  // Suporte remoto (core/suporte.js): pedidos da nuvem rodam numa cadeia
  // própria, fora do laço do poll e do despachante de comandos.
  let tokenAnterior = null; // token substituído na última rotação (também é segredo a mascarar)
  const suporte = criarSuporte({
    podeReiniciar: () => isSeaReal() && temLacoDeReinicio(configDir()),
    executores: {
      'agente.registros': async (args) => {
        const segredos = [
          token,
          tokenAnterior,
          ...lastDevices.map((d) => d && d.api_password),
        ].filter((x) => typeof x === 'string' && x);
        const r = montarRegistros({
          dir: configDir(),
          buffer: bufferInstalado(),
          n: args && args.linhas,
          nivel: args && args.nivel,
          texto: args && args.texto,
          segredos,
        });
        return { ok: true, dados: r };
      },
      'agente.fila_ver': async () => ({ ok: true, dados: estadoDaFila() }),
    },
    // 404 = pedido não é mais válido: só registra e segue.
    postarResultado: async (id, resultado) => {
      const res = await cloudRequest(
        'POST',
        `/api/facial/agent/condo/${token}/suporte/${encodeURIComponent(id)}/resultado`,
        resultado,
      );
      if (res.status === 404) console.log(`[agente] suporte: pedido ${id} não é mais válido (404)`);
      else if (res.status >= 400) console.error(`[agente] suporte: resultado de ${id} recusado (HTTP ${res.status})`);
    },
    log: console,
  });

  // Câmeras IP do Monitoramento (core/cameras.js): vigia própria, fora do laço e das filas de comando.
  const enviarDaCamera = async (caminho, corpo) => {
    const res = await cloudRequest('POST', `/api/facial/agent/condo/${token}${caminho}`, corpo);
    if (res.status < 200 || res.status >= 300) throw new Error(`nuvem recusou (HTTP ${res.status})`);
    return res.data;
  };
  cameras = criarCameras({
    driver: cameraIp,
    enviarLeitura: (id, leitura) => enviarDaCamera(`/cameras/${id}/leitura`, leitura),
    enviarFoto: (aviso, jpeg) => enviarDaCamera(`/avisos/${aviso}/foto`, { foto: `data:image/jpeg;base64,${jpeg.toString('base64')}` }),
  });

  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      // Declara o que este agente sabe operar (capacidades=guarita): a API só
      // entrega o Módulo Guarita a agente que fala o protocolo dele.
      const res = await cloudRequest('GET', urlComCapacidades(`/api/facial/agent/condo/${token}/poll`, capacidades));
      if (res.status === 401 || res.status === 404) {
        errBackoff = 0;
        console.error(
          `[agente] token inválido/inativo (HTTP ${res.status}). Nova tentativa em 30s (confira o token no portal).`,
        );
        await sleep(30000);
        continue;
      }
      // 2xx de verdade (Important 3 da revisão) — não só "diferente de
      // 401/404": um 5xx repetido nunca deveria confirmar a atualização
      // nem disparar a checagem de versão nova.
      if (!atualizadorAgendado && res.status >= 200 && res.status < 300) {
        atualizadorAgendado = true;
        atualizador.confirmarSucesso();
        atualizador.agendarVerificacaoPeriodica(() => token);
      }
      // Resposta que não é 2xx (5xx, 429, HTML do balanceador) ou cujo corpo
      // não é o JSON esperado NÃO é "nenhum aparelho": vira erro do laço — o
      // catch abaixo loga e aplica o backoff — e o resto da iteração é
      // pulado, sem tocar em supervisor, `lastDevices`, `offlineDesde`,
      // comandos ou heartbeat. Antes o corpo ruim virava `{}` → lista vazia →
      // TODOS os ouvintes eram derrubados (ver core/entrada-nuvem.js).
      const avaliacao = avaliarRespostaDoPoll(res);
      if (!avaliacao.ok) throw new Error(avaliacao.motivo);
      errBackoff = 0;
      const body = avaliacao.body;
      // Intervalo vindo da nuvem: inválido mantém o atual; nunca abaixo do piso.
      pollMs = intervaloDePoll(body.poll_interval_ms, pollMs, POLL_MIN);
      // "Atualizar agora" (botão do portal): verificação de atualização
      // imediata, solta do laço (não é aguardada). Flag repetida ou
      // verificação já em curso não empilham (core/verificacao-forcada.js).
      if (body.verificar_atualizacao === true) verificacaoForcada.pedir(token);
      // Pedidos de suporte remoto: só enfileira (síncrono, nunca lança).
      suporte.receber(body.suporte);
      // Tela inteira (forma B): instalar/remover e entregar inícios. Síncrono,
      // nunca lança; o trabalho roda solto (core/tela.js).
      tela.aplicarPoll(body.tela);
      cameras.atualizar(body.cameras);
      // Rotação do AGENT_TOKEN (core/rotacao-token.js): grava o novo no .env
      // (atômico) e só então passa a usá-lo — o próximo poll já sai com ele e a
      // API, ao ver o novo em uso, aposenta o antigo. Falha aqui nunca derruba o laço.
      try {
        const novo = novoTokenDoPoll(body, token);
        if (novo && gravarTokenNoEnv(configDir(), novo)) {
          tokenAnterior = token;
          token = novo;
          AGENT_TOKEN = novo;
          console.log(`[agente] token do agente trocado (rotação automática): ...${novo.slice(-6)}`);
        }
      } catch (e) {
        console.error(`[agente] falha ao aplicar o token novo: ${(e && e.message) || e}`);
      }
      // Só entradas com device e id (o corpo vem de fora: uma entrada torta
      // derrubava a iteração inteira ao ler o id do device — nenhum comando
      // de nenhum aparelho era executado naquele poll).
      const entradas = entradasValidas(body);
      const devicesAtuais = entradas.map((e) => e.device);
      // Cache p/ o servidor de live view (localhost) saber IP/credenciais.
      lastDevices = devicesAtuais;

      // Poll respondeu = nuvem alcançável → reenvia eventos guardados durante
      // a queda de internet (store-and-forward). Roda em background.
      void flushOfflineEvents(token);

      // Mantém um SupervisorDispositivo por device da lista atual — cria o
      // que é novo (resolve driver, assina `escutar`), para (`parar()`) o
      // que saiu da lista (removido/desativado no portal).
      supervisor.atualizar(devicesAtuais);

      // offlineDesde: tira os ids que saíram da lista atual (device removido/
      // desativado no portal) — senão ficariam presos como "offline há muito
      // tempo" para sempre e continuariam empurrando varredura na descoberta.
      const idsAtuais = new Set(devicesAtuais.map((d) => d.id));
      for (const id of offlineDesde.keys()) if (!idsAtuais.has(id)) offlineDesde.delete(id);

      // Descoberta na rede (etapa 3): dispara sem bloquear o laço do poll —
      // o agendador decide sozinho se é hora (leve periódica, pedido do
      // portal ou device offline há muito tempo — ver descoberta/agendador.js).
      void agendadorDescoberta
        .tick({ pedidoDaNuvem: body.descobrir === true, offlineDesde })
        // Defesa extra: tick() já não deveria rejeitar (ver agendador.js),
        // mas sem isso qualquer furo viraria rejeição não tratada e
        // derrubaria o processo inteiro (poll, comandos, heartbeat).
        .catch((err) => console.error(`[agente] descoberta: ${err.message || err}`));

      // Comandos: enfileira e SEGUE (não espera). Cada aparelho tem a sua
      // fila — ordem estrita dentro do aparelho, paralelo entre aparelhos —
      // e a falha de um comando (ao executar ou ao devolver o resultado) não
      // descarta os demais. O log "◂ tipo → OK/FALHA" sai do despachante.
      void despachante.despachar(entradas);

      // Heartbeat de status do aparelho (a cada DEVICE_STATUS_INTERVAL_MS):
      // pinga cada device na LAN e reporta, para o portal mostrar
      // online/offline automaticamente. Roda solto: não segura os comandos
      // nem o próximo poll (`rodarHeartbeat` nunca rejeita).
      if (Date.now() - lastStatusAt >= DEVICE_STATUS_INTERVAL_MS) {
        lastStatusAt = Date.now();
        void rodarHeartbeat(devicesAtuais);
      }
    } catch (err) {
      errBackoff = Math.min(errBackoff + 1, 10);
      console.error('[agente] erro no poll do condomínio:', err.message || err);
    }
    // Auto-atualização: `verificar` roda em paralelo a este laço e, se trocou
    // o exe, NÃO sai na hora (cortaria um enroll/remoção em curso) — a
    // saída acontece aqui, no fim da iteração, e só com as filas de comando
    // vazias (os comandos agora rodam soltos do laço: sem esta checagem a
    // saída poderia cortar um cadastro no meio). O teto de segurança do
    // atualizador continua valendo se as filas nunca esvaziarem.
    if (despachante.ocioso()) atualizador.sairSeReinicioPendente();
    suporte.sairSeReinicioPendente(despachante.ocioso(), (c) => process.exit(c));
    await sleep(errBackoff > 0 ? pollMs * (1 + errBackoff) : pollMs);
  }
}

async function runDeviceLoop(token) {
  let pollMs = DEFAULT_POLL_MS;
  let guaritaAvisado = false;
  // backoff simples quando a nuvem está inacessível, pra não martelar
  let errBackoff = 0;
  // Mesmo despacho do modo condomínio (core/despacho.js). Aqui há um device
  // só e o laço ESPERA o lote, então a execução segue em série como antes; o
  // que muda é que falhar ao devolver o resultado de um comando não descarta
  // mais os comandos seguintes do lote.
  const despachante = criarDespachante({
    executar: executeOnDevice,
    postarResultado: (device, cmd, result) =>
      cloudRequest('POST', `/api/facial/agent/${token}/result`, {
        commandId: cmd.id,
        ...result,
      }),
  });

  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      const res = await cloudRequest('GET', `/api/facial/agent/${token}/poll`);
      errBackoff = 0;
      if (res.status === 401 || res.status === 404) {
        // Token inválido OU device inativo no portal. NÃO encerra o loop: o
        // síndico pode reativar o device depois. Espera mais e tenta de novo,
        // assim o agente se recupera sozinho sem precisar reiniciar.
        console.error(
          `[agente] token ...${token.slice(-6)} inválido/inativo (HTTP ${res.status}). Nova tentativa em 30s (reative o device no portal para retomar).`,
        );
        await sleep(30000);
        continue;
      }
      const body = res.data && typeof res.data === 'object' ? res.data : {};
      pollMs = intervaloDePoll(body.poll_interval_ms, pollMs, POLL_MIN);

      if (body.device && body.device.tipo === TIPO_GUARITA) {
        // O Módulo Guarita precisa do laço de serviço (Supervisor), que só
        // existe no modo condomínio. Nunca cai no REST genérico daqui.
        if (!guaritaAvisado) {
          guaritaAvisado = true;
          console.error(
            `[agente] ${body.device.nome || 'Módulo Guarita'}: o Módulo Guarita não é suportado no modo legado (token por aparelho) — configure o AGENT_TOKEN do condomínio. Ignorado.`,
          );
        }
      } else {
        // Entrada sem device/id é ignorada pelo despachante (não lança).
        await despachante.despachar([{ device: body.device, commands: body.commands }]);
      }
    } catch (err) {
      errBackoff = Math.min(errBackoff + 1, 10);
      console.error(
        `[agente] erro no poll (...${token.slice(-6)}):`,
        err.message || err,
      );
    }
    await sleep(errBackoff > 0 ? pollMs * (1 + errBackoff) : pollMs);
  }
}

// ---------- Tradução comando lógico → protocolo do fabricante ----------

/**
 * Executa um comando no aparelho da LAN e devolve { ok, statusCode?, error?, faceId? }.
 *
 * ATENÇÃO: os endpoints por fabricante seguem documentação pública e podem
 * mudar entre firmwares. Valide com o manual do modelo antes do go-live.
 * Mantenha em sincronia com facial-device-client.service.ts (modo direto).
 */
async function executeOnDevice(device, cmd) {
  // Módulo Guarita (TCP binário): sempre pelo driver dele, antes de qualquer
  // outra regra — nunca pelo REST genérico, qualquer que seja o fabricante.
  if (device && device.tipo === TIPO_GUARITA) {
    try {
      return comMotivoDoPing(cmd, await linearGuarita.executar(device, cmd));
    } catch (err) {
      return falhaDeComando(cmd, err);
    }
  }
  // Mesma normalização do registro de drivers ("ZKTeco" = "zkteco").
  const fabricante = normalizarFabricante(device.fabricante);
  if (Object.prototype.hasOwnProperty.call(SEM_COMANDO_HTTP, fabricante)) {
    return {
      ok: false,
      error: `${device.fabricante} usa ${SEM_COMANDO_HTTP[fabricante]} — não aceita comando via HTTP. Use uma botoeira/relé HTTP genérico ou um bridge SDK.`,
    };
  }
  // Dahua/Intelbras, Hikvision e Control iD já falam pelo contrato de driver
  // (src/drivers) — o switch abaixo só sobra pra fabricante sem driver
  // conhecido (fallback REST genérico).
  const driver = resolverDriver(device);
  if (driver) {
    try {
      const espera = await barreiraDeCadastro.antesDoComando(device, cmd);
      if (espera.estourou) {
        console.warn(`[agente] ${device.nome}: cadastro seguiu sem esperar o fim do replay offline (${espera.esperouMs} ms).`);
      }
      return comMotivoDoPing(cmd, await driver.executar(device, cmd));
    } catch (err) {
      return falhaDeComando(cmd, err);
    }
  }
  try {
    switch (cmd.type) {
      case 'ping':
        return comMotivoDoPing(cmd, await doPing(device));
      case 'info':
      case 'relogio_acertar':
      case 'reiniciar':
      case 'diag_listagem':
        // Suporte remoto só existe nos drivers das três marcas (diag_listagem: só Dahua).
        return { ok: false, error: 'não suportado por este aparelho' };
      case 'open_door':
        return await doOpenDoor(device);
      case 'enroll':
      case 'update':
        return await doEnroll(device, cmd);
      case 'remove':
        return await doRemove(device, cmd);
      case 'snapshot':
        return await doSnapshot(device);
      case 'list_users':
        return await doListUsers(device);
      case 'remove_users':
        return await doRemoveUsers(device, cmd);
      default:
        return { ok: false, error: `comando desconhecido: ${cmd.type}` };
    }
  } catch (err) {
    return falhaDeComando(cmd, err);
  }
}

// Comandos cuja falha leva o `motivo` (ping e os de suporte remoto: o CRM
// mostra "credencial", "sem resposta"...).
const TIPOS_COM_MOTIVO = new Set(['ping', 'info', 'relogio_acertar', 'reiniciar', 'diag_listagem']);

/**
 * Resultado `ok:false` de um comando que LANÇOU. No `ping` vai junto o
 * `motivo` (ver `classificarFalha` em lib/http.js) — classificado a partir
 * do erro original, porque depois de virar `{ statusCode, error }` o código
 * de rede (ECONNREFUSED, ETIMEDOUT...) já se perdeu. Campo a mais no
 * resultado: a nuvem guarda o resultado inteiro e lê `motivo` se existir.
 */
function falhaDeComando(cmd, err) {
  const falha = {
    ok: false,
    statusCode: err && err.statusCode,
    error: (err && err.message) || String(err),
  };
  if (cmd && TIPOS_COM_MOTIVO.has(cmd.type)) falha.motivo = classificarFalha(err);
  return falha;
}

/** Ping que voltou `ok:false` SEM lançar (ex.: HTTP 401): acrescenta o motivo. */
function comMotivoDoPing(cmd, result) {
  if (!cmd || !TIPOS_COM_MOTIVO.has(cmd.type) || !result || result.ok || result.motivo) return result;
  return { ...result, motivo: classificarFalha(result) };
}

/** Captura um quadro (JPEG) da câmera do facial e devolve em base64. Dahua,
 *  Hikvision e Control iD já saem por `executeOnDevice` (via driver) antes de
 *  chegar aqui; esta função só sobra pra fabricante sem driver conhecido. */
async function doSnapshot(device) {
  return {
    ok: false,
    error: `Captura por câmera não suportada para ${device.fabricante}.`,
  };
}

// ---------- Preview ao vivo (servidor local MJPEG por snapshots) ----------
//
// O aparelho NÃO expõe MJPEG (só RTSP H.264, que o browser não toca nativo).
// Então montamos um multipart/x-mixed-replace a partir de snapshots rápidos.
// Roda só em localhost: o navegador do PC da portaria (mesma rede da câmera)
// consome direto — sem a latência da nuvem. ~3 fps (teto do snapshot).
//
// O protocolo por trás (iluminação, snapshot com Digest) é só Dahua/Intelbras
// e mora no driver (`dahuaFacial.setDeviceLightingMode`/`snapshotComDigest`)
// — aqui só orquestramos o servidor HTTP local e o loop de quadros.

/**
 * Tela inteira do PC (forma B): `core/tela.js` com as dependências reais. A URL
 * que vai ao ajudante é o API_URL do .env (nunca a do poll). Se algo der errado
 * ao montar, devolve um objeto inerte — a forma B nunca derruba o agente.
 */
function criarTelaSemFalha() {
  try {
    return criarTela({
      dirAgente: configDir(),
      apiUrl: () => API_URL,
      versao: AGENT_VERSION,
      executar: executarPadrao,
      identificarProcesso,
      log: console,
    });
  } catch (err) {
    console.error(`[tela] desligada: ${(err && err.message) || err}`);
    return {
      telaDisponivel: () => false,
      aplicarPoll: () => {},
      ajudantes: () => [],
      aoMudar: () => {},
      parar: async () => {},
    };
  }
}


function startLiveViewServer() {
  // Só o portaria-web lê o preview: Host local + Origin da lista (ver core/liveview-acesso.js).
  const origensPreview = origensLiveView(process.env);
  const server = http.createServer((req, res) => {
    const acesso = avaliarAcessoLiveView(req.headers, LIVEVIEW_PORT, origensPreview);
    if (!acesso.permitido) {
      res.writeHead(403);
      return res.end('origem nao autorizada');
    }
    res.setHeader('Vary', 'Origin');
    if (acesso.origem) res.setHeader('Access-Control-Allow-Origin', acesso.origem);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    const reqPath = (req.url || '').split('?')[0];
    if (reqPath !== '/liveview' && reqPath !== '/snapshot') {
      res.writeHead(404);
      return res.end('not found');
    }
    const idCamera = new URLSearchParams(String(req.url || '').split('?')[1] || '').get('camera');
    let capturar;
    if (idCamera !== null) {
      const camera = cameras && cameras.achar(Number(idCamera));
      if (!camera) {
        res.writeHead(503);
        return res.end('camera nao encontrada neste agente');
      }
      capturar = () => cameraIp.foto(camera);
    } else {
      const device = lastDevices.find((d) => resolverDriverDeEventos(d) === dahuaFacial);
      if (!device) {
        res.writeHead(503);
        return res.end('nenhum terminal facial conectado');
      }
      const st = {}; // estado do Digest (reusa o nonce entre quadros = mais fps)
      capturar = () => dahuaFacial.snapshotComDigest(device, st);
    }
    if (reqPath === '/snapshot') {
      capturar()
        .then((jpeg) => {
          res.writeHead(200, {
            'Content-Type': 'image/jpeg',
            'Cache-Control': 'no-store',
          });
          res.end(jpeg);
        })
        .catch(() => {
          res.writeHead(502);
          res.end('falha ao capturar');
        });
      return;
    }
    streamLiveView(capturar, res);
  });
  server.on('error', (e) =>
    console.error(
      `[agente] preview ao vivo não subiu (porta ${LIVEVIEW_PORT}): ${e.message}`,
    ),
  );
  server.listen(LIVEVIEW_PORT, '127.0.0.1', () =>
    console.log(
      `[agente] preview ao vivo em http://localhost:${LIVEVIEW_PORT}/liveview`,
    ),
  );
}

async function streamLiveView(capturar, res) {
  const boundary = 'liveviewframe';
  res.writeHead(200, {
    'Content-Type': `multipart/x-mixed-replace; boundary=${boundary}`,
    'Cache-Control': 'no-cache, no-store',
    Pragma: 'no-cache',
    Connection: 'close',
  });
  let alive = true;
  res.on('close', () => {
    alive = false;
  });

  // O preview NÃO mexe no LED do aparelho: reforçar "ligado" a cada 800 ms e
  // voltar ao automático ao fechar fazia o LED piscar o tempo todo.
  while (alive) {
    let jpeg = null;
    try {
      jpeg = await capturar();
    } catch {
      /* tenta no próximo ciclo */
    }
    if (!alive) break;
    if (jpeg && jpeg.length > 500) {
      try {
        res.write(
          `--${boundary}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`,
        );
        res.write(jpeg);
        res.write('\r\n');
      } catch {
        break;
      }
    } else {
      await sleep(150);
    }
  }

  try {
    res.end();
  } catch {
    /* já fechou */
  }
}

async function doPing(device) {
  // Guarita: estado da sessão TCP, nunca GET /status.
  if (device && device.tipo === TIPO_GUARITA) return linearGuarita.testar(device);
  const driver = resolverDriver(device);
  if (driver) {
    // Dahua/Intelbras: ver `testar` no driver (não usa login RPC2 — estouraria
    // o limite de sessões do aparelho com o heartbeat repetindo a cada 20s).
    return driver.testar(device);
  }
  const res = await lanRequest(device, 'GET', '/status');
  return { ok: res.status >= 200 && res.status < 300, statusCode: res.status };
}

async function doOpenDoor(device) {
  // Dahua/Intelbras, Hikvision e Control iD abrem pelo driver
  // (executeOnDevice já delegou antes de chegar aqui; este ponto só existe
  // para fabricante sem driver conhecido — fallback REST genérico).
  const res = await lanRequest(device, 'POST', '/open_door', { json: {} });
  return okFrom(res);
}

async function doEnroll(device, cmd) {
  // Dahua/Intelbras, Hikvision e Control iD cadastram pelo driver
  // (executeOnDevice já delegou antes de chegar aqui). Fallback REST
  // genérico: POST /persons (cadastro) ou PUT /persons/:id (update)
  if (cmd.type === 'update' && cmd.faceId) {
    const body = {};
    if (cmd.nome !== undefined) body.name = cmd.nome;
    if (cmd.fotoBase64 !== undefined) body.image_base64 = cmd.fotoBase64;
    const res = await lanRequest(device, 'PUT', `/persons/${cmd.faceId}`, {
      json: body,
    });
    return {
      ok: res.status >= 200 && res.status < 300,
      statusCode: res.status,
      faceId: cmd.faceId,
    };
  }
  const res = await lanRequest(device, 'POST', '/persons', {
    json: {
      external_id: cmd.externalId,
      name: cmd.nome,
      image_base64: cmd.fotoBase64,
    },
  });
  const faceId =
    (res.data && (res.data.id || res.data.face_id)) || cmd.externalId;
  return {
    ok: res.status >= 200 && res.status < 300,
    statusCode: res.status,
    faceId: String(faceId),
  };
}

/** Fallback REST genérico (fabricante sem driver conhecido). Dahua/Intelbras,
 *  Hikvision e Control iD removem pelo driver (executeOnDevice já delegou
 *  antes de chegar aqui). */
async function doRemove(device, cmd) {
  const res = await lanRequest(device, 'DELETE', `/persons/${cmd.faceId}`);
  if (res.status === 404) return { ok: true }; // já não existia
  return okFrom(res);
}

/** Fallback REST genérico (fabricante sem driver conhecido). Dahua/Intelbras,
 *  Hikvision e Control iD listam usuários pelo driver (executeOnDevice já
 *  delegou antes de chegar aqui). */
async function doListUsers(device) {
  return { ok: false, error: `list_users não suportado para ${device.fabricante}` };
}

/** Fallback REST genérico (fabricante sem driver conhecido). Dahua/Intelbras,
 *  Hikvision e Control iD removem em lote pelo driver (executeOnDevice já
 *  delegou antes de chegar aqui). */
async function doRemoveUsers(device, cmd) {
  return { ok: false, error: `remove_users não suportado para ${device.fabricante}` };
}

// Login e enroll Dahua/Intelbras (RPC2, AccessUser/AccessFace) moveram para
// src/drivers/dahua-facial.js. Hikvision (ISAPI) moveu para
// src/drivers/hikvision-facial.js. Control iD (.fcgi com sessão) moveu para
// src/drivers/controlid-facial.js.

// ---------- Dahua/Hikvision/Control iD: eventos de acesso -> nuvem ----------
//
// O protocolo de cada marca (attach multipart Dahua, alertStream Hikvision,
// polling de access_logs Control iD) mora no respectivo driver (`escutar`)
// -- ver o dispatch genérico em runCondoLoop, que chama
// driver.escutar(device, (data) => forwardAccessEvent(token, device, data), opcoes).

// Debounce na ORIGEM: o aparelho dispara vários _DoorFace_ por aproximação
// (múltiplos frames). Sem isso, vários POSTs concorrentes chegariam à nuvem e
// poderiam embaralhar a alternância entrada/saída. Guardamos o último envio por
// (device, UserID) e ignoramos repetições dentro da janela. O check+set é
// síncrono (antes de qualquer await), então é seguro contra a rajada.
const AGENT_EVENT_DEBOUNCE_MS = 8000;
const lastAccessForwardedAt = new Map(); // "deviceId:userId" -> epoch ms

// ---------- Store-and-forward: fila em disco para eventos offline ----------
// `enqueueOfflineEvent`/`flushOfflineEvents` moveram para core/fila-offline.js.

/**
 * Repassa um reconhecimento facial para a nuvem (ignora não-reconhecidos).
 * opts.backlog = replay de evento antigo (log do aparelho / fila offline):
 * vai marcado para a nuvem só auditar (sem acionar abertura/push) e NÃO
 * passa pelo debounce — registros históricos do mesmo usuário chegam em
 * rajada e são todos legítimos.
 */
async function forwardAccessEvent(token, device, data, opts = {}) {
  const userId = data && data.UserID;
  // FFFFFF = rosto não reconhecido; não vira evento de pessoa.
  if (!userId || userId === 'FFFFFF') return;
  // Reconhecimento NEGADO pelo próprio aparelho (ex.: sem saldo de usos,
  // fora da validade): o rosto foi identificado mas a porta NÃO abriu.
  // Encaminhar isso como acesso viraria entrada/saída falsa na auditoria.
  if (data.ErrorCode != null && String(data.ErrorCode).trim() !== '0') {
    console.log(
      `[agente] ${device.nome}: reconhecimento NEGADO no aparelho ignorado (${mascararId(userId)}, ErrorCode ${data.ErrorCode})`,
    );
    return;
  }

  // Debounce por (device, UserID): colapsa a rajada de frames de uma aproximação
  // num único evento. Síncrono antes do await → imune à corrida da rajada.
  // `recebidoEm`: instante da CHEGADA do evento ao vivo, para a memória de eco
  // (o registro nela só acontece depois do desfecho do envio — ver abaixo).
  let recebidoEm;
  if (!opts.backlog) {
    const key = `${device.id}:${userId}`;
    const agora = Date.now();
    const ultimo = lastAccessForwardedAt.get(key) || 0;
    if (agora - ultimo < AGENT_EVENT_DEBOUNCE_MS) return;
    lastAccessForwardedAt.set(key, agora);
    recebidoEm = instanteDoEco();
  }

  // Sem timestamp do aparelho, carimba com a hora da NUVEM — não a desta
  // máquina, que pode estar minutos fora (ver `agoraDaNuvem`).
  const eventTimestamp = data.timestamp
    ? new Date(data.timestamp).toISOString()
    : agoraDaNuvem().toISOString();

  // Corpo em core/evento-acesso.js (testável): leva `metodo` (face/senha/
  // cartao/qr) quando o driver informou — PIN/QR no facial.
  const body = corpoDoEventoDeAcesso(device, data, eventTimestamp, opts);

  try {
    const res = await cloudRequest('POST', `/api/facial/agent/condo/${token}/event`, body);
    const ok = res.status >= 200 && res.status < 300;
    console.log(
      `[agente] ${device.nome} ◂ acesso ${mascararId(userId)} (${data.metodo && data.metodo !== 'face' ? data.metodo : `${data.Similarity ?? '?'}%`}) [${eventTimestamp}] → ${
        ok
          ? 'OK'
          : // Sem o CORPO da resposta, "HTTP 400" não diz qual validação falhou e
            // o diagnóstico vira adivinhação. Alguém passou pela porta: se a
            // nuvem recusou, o motivo precisa estar no log.
            `nuvem recusou HTTP ${res.status}: ${mascararTexto(String(res.raw || '').slice(0, 200))}`
      }`,
    );
    // 5xx = nuvem fora do ar. 401/404 = token piscando (device reativando no
    // portal). 408/429 = timeout e throttle. Todos transitórios: guarda para
    // reenvio. Só o 4xx de validação (400/403/422) é definitivo — reenviar daria
    // o mesmo erro para sempre, e o log acima já registra o motivo. O critério
    // é o MESMO do flush da fila (`respostaTransitoria`, core/fila-offline.js).
    const valeReenviar = respostaTransitoria(res.status);
    if (valeReenviar) enqueueOfflineEvent(body, device.nome);
    // Memória de eco (ver core/eco-replay.js): se o stream reabrir antes de a
    // marca d'água cobrir este acesso, o replay o encontra no log e NÃO
    // reenvia. Só entra DEPOIS do desfecho, e só com a entrega garantida — a
    // nuvem aceitou ou o evento foi para a fila offline. Recusado de vez não
    // entra: o replay tem de tratá-lo como passagem real e tentar de novo
    // (antes ele virava "eco", a marca passava por cima e o evento se perdia
    // duas vezes).
    if (!opts.backlog) {
      ecoReplay.registrarAposEnvio(device.id, userId, recebidoEm, { aceito: ok, enfileirado: valeReenviar });
    }
    // Evento AO VIVO (não backlog): avança a marca d'água para incluir o RecNo
    // deste acesso ANTES de um eventual offline. Assim a recuperação reenviará
    // só os eventos realmente perdidos, sem sobrepor os que a stream já pegou.
    //
    // Só avança se a nuvem ACEITOU. Avançar após uma recusa apagava o evento
    // duas vezes: ele não entrou na nuvem e a marca d'água passava por cima
    // dele, então o replay do próximo reconnect também não o veria.
    if (!opts.backlog && ok && !offlineSyncBusy.has(device.id) && !replayOffline.ocupado(device.id)) {
      manterMarcaOnline(token, device, true);
    }
    return ok;
  } catch (err) {
    console.error(
      `[agente] ${device.nome}: falha ao enviar acesso ${mascararId(userId)}: ${err.message || err}`,
    );
    // Sem internet: guarda em disco e reenvia quando a nuvem voltar.
    enqueueOfflineEvent(body, device.nome);
    if (!opts.backlog) {
      ecoReplay.registrarAposEnvio(device.id, userId, recebidoEm, { aceito: false, enfileirado: true });
    }
    return false;
  }
}

/** Placa lida pela câmera LPR → nuvem, que decide se abre. A câmera relê o carro parado: um envio por placa a cada 8 s. */
async function encaminharPlaca(token, device, leitura) {
  const chave = `${device.id}:placa:${leitura.placa}`;
  const agora = Date.now();
  if (agora - (lastAccessForwardedAt.get(chave) || 0) < AGENT_EVENT_DEBOUNCE_MS) return;
  lastAccessForwardedAt.set(chave, agora);
  const body = lprCamera.corpoDaPlaca(device, leitura, agoraDaNuvem());
  try {
    const res = await cloudRequest('POST', `/api/facial/agent/condo/${token}/event`, body);
    // 400 = placa sem acesso: é a resposta normal para carro desconhecido, já registrada na nuvem.
    console.log(`[agente] ${device.nome} ◂ placa ${mascararId(leitura.placa)} → ${res.status < 300 ? 'OK' : `HTTP ${res.status}`}`);
    if (respostaTransitoria(res.status)) enqueueOfflineEvent(body, device.nome);
  } catch (err) {
    console.error(`[agente] ${device.nome}: falha ao enviar placa: ${err.message || err}`);
    enqueueOfflineEvent(body, device.nome);
  }
}

// O poller de eventos ao vivo do Control iD (sem stream nativo utilizável:
// o push exige internet configurada no terminal, nem sempre presente na
// instalação) e a assinatura do alertStream da Hikvision moveram para os
// respectivos drivers (`escutar` em hikvision-facial.js/controlid-facial.js)
// — ver o dispatch genérico em runCondoLoop.

// ---------- HTTP helpers ----------
// Skew do relógio da nuvem (`registrarSkewDaNuvem`/`agoraDaNuvem`) e
// `cloudRequest` moveram para core/nuvem.js. `configDir` moveu para
// core/estado.js.

// ---------- Utils ----------

/** .env minimalista: KEY=VALUE por linha, ignora # e linhas vazias. */
function loadDotEnv() {
  const file = path.join(configDir(), '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m) continue;
    const key = m[1];
    let val = m[2];
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

/**
 * Recupera acessos que ocorreram enquanto o agente estava sem alcançar o
 * aparelho (ex.: internet/energia do facial caiu, ou o agente ficou
 * parado). A stream/poller ao vivo não os viu; eles ficaram só no log
 * interno do terminal.
 *
 * Genérico por driver (Dahua/Intelbras, Hikvision, Control iD todos
 * implementam `buscarDesde` — o laço usa só o registro, ver `registro.js`).
 * O protocolo de cada marca (recordFinder.cgi/INI na Dahua, AcsEvent com
 * janela de tempo na Hikvision, access_logs por id no Control iD) mora no
 * driver — `buscarDesde` só lê e devolve; quem manda para a nuvem e decide
 * até onde persistir a marca d'água (represar no primeiro envio que falhar)
 * é este orquestrador.
 */
async function syncDeviceOfflineLogs(token, device) {
  const driver = resolverDriverDeEventos(device);
  if (!driver || !driver.buscarDesde) return;
  if (offlineSyncBusy.has(device.id)) return;
  offlineSyncBusy.add(device.id);
  // Rótulo usado em TODO log desta função: a orquestração é genérica (um só
  // driver.buscarDesde para as três marcas — ver comentário acima), então o
  // texto perdeu a menção "(Hikvision)"/"(Control iD)" que os blocos antigos
  // tinham; incluir o id do driver aqui devolve essa pista sem reintroduzir
  // um bloco por fabricante.
  const rotulo = `${device.nome} (${driver.id})`;
  try {
    const baseline = deviceBaselines.get(device.id);
    // Instante desta leitura do log: o que chegou AO VIVO até aqui ou está
    // na lista abaixo (e casa como eco) ou já estava sob a marca d'água.
    const lidoEm = instanteDoEco();
    const { eventos, novaMarca, logVazio } = await driver.buscarDesde(device, baseline);

    if (logVazio) {
      console.log(`[agente] ${rotulo}: log de acesso vazio.`);
      return;
    }
    if (baseline === undefined) {
      // Primeira vez: estabelece a marca d'água SEM reprocessar o histórico.
      setBaseline(device.id, novaMarca);
      ecoReplay.cobrirAte(device.id, lidoEm);
      console.log(`[agente] ${rotulo}: baseline de acessos inicializada em ${novaMarca}.`);
      return;
    }
    if (novaMarca <= baseline) {
      ecoReplay.cobrirAte(device.id, lidoEm);
      console.log(
        `[agente] ${rotulo}: recovery sem novidade (marca atual ${novaMarca} <= baseline ${baseline}).`,
      );
      return;
    }

    let enviados = 0;
    let falhas = 0;
    let ecos = 0;
    // Até onde é seguro avançar a marca d'água: a última marca confirmada
    // pela nuvem antes do primeiro envio que falhar (esses não voltam mesmo,
    // não adianta represá-los).
    let ultimoConfirmado = baseline;
    // Ecos decididos sobre a LISTA inteira, antes de enviar qualquer coisa:
    // cada evento ao vivo casa com o registro da mesma pessoa mais próximo no
    // tempo (ver `separarEcos`). Decidir registro a registro deixava um
    // registro antigo REAL casar com um evento ao vivo posterior.
    const separados = ecoReplay.separarEcos(
      device.id,
      eventos.map((ev) => ({ pessoa: ev.UserID, instanteMs: Date.parse(ev.timestamp), marca: ev._marca, ev })),
      instanteDoEco(),
    );
    const ecosDoReplay = new Set(separados.ecos.map((r) => r.ev));
    for (const ev of eventos) {
      console.log(
        `[agente] ${rotulo}: replay marca ${ev._marca} UserID ${mascararId(ev.UserID)}${ev.metodo && ev.metodo !== 'face' ? ` (${ev.metodo})` : ''} timestamp ${ev.timestamp}`,
      );
      // Eco: o stream já entregou esta passagem ao vivo (a marca d'água ainda
      // não tinha andado). Não reenvia, mas CONTA como confirmado — a marca
      // avança por cima dele, senão seria relido para sempre.
      if (ecosDoReplay.has(ev)) {
        ecos++;
        if (falhas === 0) ultimoConfirmado = ev._marca;
        console.log(
          `[agente] ${rotulo}: marca ${ev._marca} UserID ${mascararId(ev.UserID)} já enviada ao vivo — eco do replay descartado.`,
        );
        continue;
      }
      const ok = await forwardAccessEvent(token, device, ev, { backlog: true });
      if (ok) {
        enviados++;
        if (falhas === 0) ultimoConfirmado = ev._marca;
      } else {
        falhas++;
      }
    }

    // A marca d'água só avança até o último acesso que a nuvem CONFIRMOU.
    // Antes ela ia direto para `novaMarca` mesmo com envios falhando — o
    // próximo ciclo via "sem novidade" e as passagens recusadas sumiam do
    // histórico para sempre. Represar o watermark faz o próximo ciclo tentar
    // de novo; o `backlog: true` e a deduplicação na nuvem cuidam de reenvio
    // repetido.
    const sufixoEcos = ecos > 0 ? `, ${ecos} eco(s) do stream descartado(s)` : '';
    if (falhas > 0) {
      setBaseline(device.id, ultimoConfirmado);
      // Marca represada: os registros serão relidos. Quem já casou como eco
      // fica na memória (o mesmo registro continua eco); o resto do que
      // chegou até a leitura não tem registro acima da marca — sai.
      ecoReplay.cobrirAte(device.id, lidoEm, { manterConsumidos: true });
      console.error(
        `[agente] ${rotulo}: recuperados ${enviados} acesso(s)${sufixoEcos}, ${falhas} FALHARAM. ` +
        `Baseline represada em ${ultimoConfirmado} (não avançou até ${novaMarca}) — ` +
        `nova tentativa no próximo ciclo.`,
      );
    } else {
      // Sem falhas: avança até a maior marca lida (`buscarDesde` já excluiu
      // do array `eventos` o que foi filtrado por UserID vazio/negado, mas
      // `novaMarca` cobre esses registros também — nunca virariam evento).
      setBaseline(device.id, novaMarca);
      ecoReplay.cobrirAte(device.id, lidoEm);
      console.log(
        `[agente] ${rotulo}: recuperados ${enviados} acesso(s) offline${sufixoEcos} (${baseline}→${novaMarca}).`,
      );
    }
  } catch (err) {
    console.error(`[agente] ${rotulo}: falha ao ler log de acesso offline:`, err.message || err);
  } finally {
    offlineSyncBusy.delete(device.id);
  }
}

process.on('SIGINT', () => {
  console.log('\n[agente] encerrando.');
  process.exit(0);
});

// Rede de segurança: sem este handler, QUALQUER Promise rejeitada sem catch
// (uma chamada com `void`, um `.then` esquecido) encerra o processo — no
// Node 15+ rejeição não tratada é fatal. Este processo abre portas; um bug
// lateral (ex.: disco cheio ao gravar a fila offline) não pode desligar o
// controle de acesso. Só loga: quem rejeitou continua com defeito e o log
// diz onde. Exceção SÍNCRONA não capturada continua fatal (estado
// imprevisível) — o laço de serviço reinicia o agente.
process.on('unhandledRejection', (motivo) => {
  console.error(
    '[agente] rejeição não tratada (o agente segue rodando):',
    motivo && motivo.stack ? motivo.stack : motivo,
  );
});
