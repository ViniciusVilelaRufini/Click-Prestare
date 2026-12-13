// Ponto de entrada (systemd: prestare-voz.service). Sobe o controle HTTPS,
// conecta na ARI (tenta a cada 5 s), sincroniza as contas SIP e informa à API
// quais faciais/monitores estão registrados.
import { readFile, writeFile } from 'node:fs/promises';
import { lerConfig } from './config.js';
import { criarApi } from './api.js';
import { criarSincronizador } from './contas.js';
import { criarVigiaContatos, criarInformeRegistros } from './contatos.js';
import { conectarAri, adaptarAri, APP_STASIS } from './ari.js';
import { criarServico } from './servico.js';
import { criarControle, iniciarControleHttps } from './controle.js';
import { criarGuardaWs, iniciarGuardaWs } from './guarda-ws.js';
import { lerProva, criarProva } from './ia/prova.js';
import { abrirMidiaExterna } from './ia/midia-externa.js';
import { criarMotorNovaSonic, criarClienteBedrock, aquecerCliente } from './ia/motor-nova-sonic.js';
import { lerPrecos } from './ia/custo.js';
import { criarAgente } from './ia/agente.js';
import { criarEscuta } from './escuta/escuta.js';
import { criarTranscritor, criarClienteTranscribe } from './escuta/transcribe.js';
import { drenarEsair, instalarRedeDeSeguranca, montarSaude } from './ciclo-de-vida.js';
import { criarBatimento, diasDoCertificado } from './batimento.js';

const log = console;
const cfg = lerConfig(process.env);
const api = criarApi({ apiBase: cfg.apiBase, vozToken: cfg.vozToken });

let servico = null;
let ariConectada = false;

// Erro não tratado em qualquer ponto: encerra as chamadas pelo caminho de falha e sai (systemd reinicia).
instalarRedeDeSeguranca({ obterServico: () => servico, log });

// O controle sobe antes da ARI: /controle/saude mostra ari:false enquanto isso.
const controle = criarControle({
  vozToken: cfg.vozToken,
  servico: {
    forcarPortaria: (id) => (servico ? servico.forcarPortaria(id) : false),
    dtmf: (id, d) => (servico ? servico.dtmf(id, d) : false),
    encerrar: (id) => (servico ? servico.encerrar(id) : false),
    forcarIa: (id) => (servico ? servico.forcarIa(id) : false),
    avisoIa: (id, texto) => (servico ? servico.avisoIa(id, texto) : false),
    pararEscuta: (id) => (servico ? servico.pararEscuta(id) : false),
  },
  saude: montarSaude({ ari: () => ariConectada, servico: () => servico, ia: cfg.ia, escuta: cfg.escuta }),
  log,
});
iniciarControleHttps({ handler: controle, porta: cfg.controlePorta, certDir: cfg.certDir, log });

// C20 (12/12): o nginx consulta o guarda em todo handshake do /ws; sobe antes da ARI para o app e o
// console não ficarem sem WSS enquanto ela conecta.
iniciarGuardaWs({
  handler: criarGuardaWs({ segredo: cfg.tokenSecret, obrigatorio: cfg.wsTokenObrigatorio, log }),
  porta: cfg.wsGuardaPorta,
  log,
});
log.info(cfg.wsTokenObrigatorio ? '[ws-guarda] token de voz obrigatório no handshake' : '[ws-guarda] transição: handshake sem token ainda aceito (VOZ_WS_TOKEN_OBRIGATORIO)');

const client = await conectarAri({ url: cfg.ariUrl, usuario: cfg.ariUser, senha: cfg.ariPass, log });
const ari = adaptarAri(client);

// Um cliente Bedrock para todas as sessões (não um por chamada): a credencial do papel da EC2 é
// resolvida no boot e renovada antes de vencer, fora do caminho da chamada. (O stream bidirecional
// abre a própria conexão HTTP/2 por sessão: isso o handler do SDK não deixa reaproveitar.)
const clienteBedrock = criarClienteBedrock(cfg.ia.regiao);
const motorPara = (modelo) => criarMotorNovaSonic({ regiao: cfg.ia.regiao, modelo, cliente: clienteBedrock, log });
const abrirMidia = () => abrirMidiaExterna({ log, formato: 'ulaw', silencioAposFalaMs: cfg.ia.ecoMs, resgateEco: cfg.ia.ecoResgate, guardaEcoMs: cfg.ia.ecoGuardaMs });
const precos = lerPrecos(cfg.ia.precos, log);

// Prova da portaria virtual: só com VOZ_IA_PROVA_NUMEROS e VOZ_IA_PROVA_CONTAS.
const confProva = lerProva(cfg);
if (confProva || cfg.ia.ativa) {
  aquecerCliente(clienteBedrock, log);
  setInterval(() => aquecerCliente(clienteBedrock, { info() {}, warn: log.warn }), 240_000).unref();
}
const prova = confProva && criarProva({
  ...confProva,
  ari,
  motorPara,
  abrirMidia,
  registrarCanal: (canal, aoCair) => servico?.registrarCanalIa(canal, aoCair),
  log,
  voz: cfg.ia.voz,
  sensibilidade: cfg.ia.sensibilidade,
  precos,
});
if (prova) {
  log.info(`[ia-prova] ligada: contas ${[...confProva.contas].join(',')}; números ${[...confProva.numeros].map(([n, m]) => `${n}=${m}`).join(',')}; região ${cfg.ia.regiao}, voz ${cfg.ia.voz}, sensibilidade ${cfg.ia.sensibilidade}`);
}

// Portaria virtual nas chamadas reais: só com VOZ_IA_ATIVA=1 (a API tem as próprias travas).
const ia = {
  ativa: cfg.ia.ativa,
  maxSessoes: cfg.ia.maxSessoes,
  maxPorCondominio: cfg.ia.maxPorCondominio, // C27 (12/12): um prédio não lota o pool dos outros
  // modo 'emergencia' (R-emerg): a vaga reservada, com a IA só para emergência.
  criarAgente: ({ registrarCanal, modo }) => criarAgente({
    ari,
    api,
    motorPara,
    abrirMidia,
    log,
    config: { modelo: cfg.ia.modelo, voz: cfg.ia.voz, sensibilidade: cfg.ia.sensibilidade, precos, vigia: cfg.ia.vigia, conferirNome: cfg.ia.conferirNome, soletracao: cfg.ia.soletracao, avisoSom: cfg.ia.avisoSom, modo },
    registrarCanal,
  }),
};
log.info(cfg.ia.ativa
  ? `[ia] portaria virtual ligada: até ${cfg.ia.maxSessoes} sessões; ${cfg.ia.modelo}, voz ${cfg.ia.voz}, região ${cfg.ia.regiao}, vigia de mídia ${cfg.ia.vigia}, conferência do nome ${cfg.ia.conferirNome}, soletração ${cfg.ia.soletracao}, aviso ${cfg.ia.avisoSom ? 'em som' : 'pela IA'}`
  : '[ia] portaria virtual desligada (VOZ_IA_ATIVA)');

// Escuta do porteiro (a IA transcreve a voz do visitante no painel): só com VOZ_ESCUTA_ATIVA=1.
// Um cliente do Transcribe para todas as escutas; a sessão de streaming é aberta por escuta.
const clienteTranscribe = criarClienteTranscribe(cfg.escuta.regiao);
const escuta = {
  ativa: cfg.escuta.ativa,
  max: cfg.escuta.max,
  criarEscuta: ({ registrarCanal }) => criarEscuta({
    ari,
    api,
    abrirMidia: () => abrirMidiaExterna({ log, formato: 'ulaw' }),
    transcritor: criarTranscritor({ cliente: clienteTranscribe, log }),
    registrarCanal,
    tetoMs: cfg.escuta.tetoS * 1000,
    log,
  }),
};
log.info(cfg.escuta.ativa
  ? `[escuta] ligada: até ${cfg.escuta.max} escutas, teto ${cfg.escuta.tetoS} s, região ${cfg.escuta.regiao}`
  : '[escuta] desligada (VOZ_ESCUTA_ATIVA)');

servico = criarServico({ ari, api, segredo: cfg.tokenSecret, log, prova, ia, escuta });

// C23 (12/12): contatos SIP dos faciais/monitores (IP de origem de cada registro). A assinatura dos
// eventos dos endpoints é refeita a cada conexão da ARI; falhar só perde a vigia, nunca a chamada.
const vigiaContatos = criarVigiaContatos({ log });
ari.aoContato((ev) => vigiaContatos.contato(ev));
const assinarContatos = () =>
  Promise.resolve()
    .then(() => ari.assinarContatos())
    .catch((e) => log.warn(`[contatos] não assinei os eventos dos endpoints: ${e.message}`));

client.on('WebSocketConnected', async () => {
  ariConectada = true;
  log.info('[ari] conectada');
  assinarContatos();
  // Na queda os StasisEnd se perdem: encerra como falha o que morreu no meio.
  try {
    const marco = servico.marco(); // chamadas criadas durante a consulta não entram
    const n = servico.conferirCanais(await ari.canaisExistentes(), marco);
    if (n) log.warn(`[ari] ${n} chamada(s) encerrada(s) como falha depois da reconexão`);
    // Canais da IA cujo hangup se perdeu na queda (ou que nasceram depois do fim da conversa).
    await servico.derrubarCanaisIaOrfaos(await ari.canaisNoStasis());
  } catch (e) {
    log.warn(`[ari] não conferi os canais depois da reconexão: ${e.message}`);
  }
});
client.on('WebSocketReconnecting', () => { ariConectada = false; log.warn('[ari] reconectando'); });
client.on('WebSocketMaxRetries', () => {
  log.error('[ari] desisti de reconectar; saindo para o systemd reiniciar');
  process.exit(1);
});
client.start(APP_STASIS);
ariConectada = true;
// O app só existe no Asterisk depois do start: assina um pouco depois (idempotente com a do WebSocketConnected).
setTimeout(assinarContatos, 2000).unref();

// Canais que ficaram no Stasis de uma execução anterior não têm dono: derruba.
try {
  for (const canal of await ari.canaisNoStasis()) {
    log.warn(`[ari] derrubando canal órfão ${canal}`);
    await ari.hangup(canal).catch(() => {});
  }
} catch (e) {
  log.warn(`[ari] não listei canais órfãos: ${e.message}`);
}

const sync = criarSincronizador({
  api,
  ler: () => readFile(cfg.pjsipArquivo, 'utf8'),
  // Escrita no lugar: mantém dono/permissão (root:asterisk 640) criados pelo instalar.sh.
  escrever: (texto) => writeFile(cfg.pjsipArquivo, texto, 'utf8'),
  recarregar: () => ari.recarregarPjsip(),
  log,
});
sync.iniciar(60_000);

// C23 (12/12): registro de conta que passa a vir de outro IP vai à API com os registros (auditoria).
const informarRegistros = criarInformeRegistros({ ari, api, vigia: vigiaContatos, conectada: () => ariConectada, log });
setInterval(informarRegistros, 60_000).unref();
setTimeout(informarRegistros, 15_000).unref();

// Batimento por minuto (ativas, sessões de IA, escutas, ARI, IA lotada, escuta com erro, dias do certificado) → API → EMF.
criarBatimento({ api, servico: () => servico, ari: () => ariConectada, certDias: () => diasDoCertificado(cfg.certDir), log }).iniciar(60_000);

let saindo = false;
for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.on(sinal, async () => {
    if (saindo) return;
    saindo = true;
    log.info(`[voz] ${sinal}: drenando (${servico?.emCurso() ?? 0} chamada(s) em curso; até ${cfg.drenarMaxS} s)`);
    // Recusa chamadas novas e espera as em curso; o que sobrar vira "encerrada falha" na API.
    if (servico) await drenarEsair({ servico, tetoMs: cfg.drenarMaxS * 1000, log }).catch(() => {});
    process.exit(0);
  });
}
log.info('[voz] pronto');
