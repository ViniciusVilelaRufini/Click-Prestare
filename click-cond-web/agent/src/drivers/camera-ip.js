'use strict';

/**
 * agent/src/drivers/camera-ip.js — câmera IP do Monitoramento (Intelbras/Dahua e Hikvision).
 *
 * A detecção de pessoa é da própria câmera; aqui só se lê o aviso dela pela rede e se tira a foto. A conexão de
 * eventos fica aberta: a câmera manda um batimento de tempos em tempos, e silêncio longo é câmera fora.
 */

const http = require('http');
const https = require('https');
const { buildDigestHeader } = require('../lib/digest');
const { lanRequest } = require('../lib/http');

const DESAFIO_MS = 8000;
/** Dahua bate a cada 5 s (pedido na URL); a Hikvision, a cada 10 s ou menos. */
const SEM_BATIMENTO_MS = 45000;
const BUFFER_MAX = 1000000;

// Dahua: regras de vídeo (IVS) com pessoa e o "SMD". Cruzou a linha = passou alguém.
const DAHUA_PESSOA = new Set(['CrossRegionDetection', 'SmartMotionHuman', 'WanderDetection', 'StayDetection', 'RioterDetection']);
const DAHUA_CODIGOS = [...DAHUA_PESSOA, 'CrossLineDetection'].join(',');
// Hikvision: intrusão, entrada na área, vadiagem, e movimento quando o alvo é humano.
const HIK_PESSOA = new Set(['fielddetection', 'regionentrance', 'loitering', 'vmd']);

function caminhoEventos(camera) {
  return camera.fabricante === 'hikvision'
    ? '/ISAPI/Event/notification/alertStream'
    : `/cgi-bin/eventManager.cgi?action=attach&codes=[${DAHUA_CODIGOS}]&heartbeat=5`;
}

function caminhoFoto(camera) {
  const canal = Number(camera.canal) || 1;
  return camera.fabricante === 'hikvision'
    ? `/ISAPI/Streaming/channels/${canal}01/picture`
    : `/cgi-bin/snapshot.cgi?channel=${canal}`;
}

/** Fim do objeto JSON que começa em `i` (respeita texto entre aspas); -1 = ainda não chegou inteiro. */
function fimDoObjeto(s, i) {
  let nivel = 0;
  let aspas = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (aspas) {
      if (c === '\\') k++;
      else if (c === '"') aspas = false;
    } else if (c === '"') aspas = true;
    else if (c === '{') nivel++;
    else if (c === '}' && --nivel === 0) return k + 1;
  }
  return -1;
}

/** Tipo do alvo dito pela câmera: true pessoa, false outra coisa, null não disse. */
function humanoDahua(dados) {
  const tipos = [dados && dados.Object, ...((dados && Array.isArray(dados.Objects) && dados.Objects) || [])]
    .map((o) => o && o.ObjectType)
    .filter(Boolean);
  return tipos.length ? tipos.some((t) => /human|person/i.test(t)) : null;
}

/** "Code=X;action=Start;index=0;data={...}" */
function lerDahua(buf, canal) {
  const eventos = [];
  let resto = buf;
  for (;;) {
    const m = /Code=(\w+);action=(\w+);index=(\d+)(;data=)?/.exec(resto);
    if (!m) return { eventos, resto: resto.slice(-200) };
    const depois = m.index + m[0].length;
    let fim = depois;
    let dados = null;
    // O começo do próximo pedaço ainda pode ser o ";data=" deste evento.
    if (!m[4] && ';data='.startsWith(resto.slice(depois, depois + 6))) return { eventos, resto: resto.slice(m.index) };
    if (m[4]) {
      const abre = /^\s*\{/.exec(resto.slice(depois));
      if (abre) {
        fim = fimDoObjeto(resto, depois + abre[0].length - 1);
        if (fim < 0) return { eventos, resto: resto.slice(m.index) };
        try {
          dados = JSON.parse(resto.slice(depois, fim));
        } catch {
          /* dados tortos: vale só o código do evento */
        }
      } else if (!resto.slice(depois).trim()) return { eventos, resto: resto.slice(m.index) };
    }
    resto = resto.slice(fim);
    if (Number(m[3]) !== canal - 1) continue;
    const humano = m[1] === 'SmartMotionHuman' ? true : humanoDahua(dados);
    if (humano === false) continue;
    if (m[1] === 'CrossLineDetection') {
      // Linha sem dizer o alvo pode ser carro ou folha: carona só conta pessoa confirmada.
      if (humano && m[2] !== 'Stop') eventos.push({ tipo: 'cruzou' });
    } else if (DAHUA_PESSOA.has(m[1])) eventos.push({ tipo: 'pessoa', ativo: m[2] === 'Start' ? true : m[2] === 'Stop' ? false : null });
  }
}

/** "<EventNotificationAlert>...</EventNotificationAlert>" */
function lerHikvision(buf, canal) {
  const eventos = [];
  let resto = buf;
  const FIM = '</EventNotificationAlert>';
  for (;;) {
    const ate = resto.indexOf(FIM);
    if (ate < 0) {
      const ini = resto.lastIndexOf('<EventNotificationAlert');
      return { eventos, resto: ini >= 0 ? resto.slice(ini) : resto.slice(-200) };
    }
    const bloco = resto.slice(0, ate);
    resto = resto.slice(ate + FIM.length);
    const campo = (n) => (new RegExp(`<${n}>\\s*([^<]*?)\\s*</${n}>`, 'i').exec(bloco) || [])[1];
    const tipo = String(campo('eventType') || '').toLowerCase();
    const canalDoEvento = campo('channelID') || campo('dynChannelID');
    if (canalDoEvento && Number(canalDoEvento) !== canal) continue;
    const alvo = campo('targetType');
    const humano = alvo ? /human/i.test(alvo) : null;
    if (humano === false) continue;
    // A Hikvision repete "active" enquanto dura e nem sempre manda o "inactive".
    const inativo = campo('eventState') === 'inactive';
    if (tipo === 'linedetection') {
      if (humano && !inativo) eventos.push({ tipo: 'cruzou' });
    } else if (HIK_PESSOA.has(tipo) && (tipo !== 'vmd' || humano)) {
      eventos.push({ tipo: 'pessoa', ativo: inativo ? false : null });
    }
  }
}

function lerEventos(fabricante, buf, canal = 1) {
  return fabricante === 'hikvision' ? lerHikvision(buf, canal) : lerDahua(buf, canal);
}

/**
 * Abre UMA conexão de eventos. `aoEvento({ tipo, ativo })`; `aoVivo()` a cada dado recebido. Resolve/rejeita quando a
 * conexão acaba. `controle.fechar()` encerra por fora. `caminho` e `ler` trocam o assunto (placas: lpr-camera.js).
 */
function escutarUmaVez(camera, { aoEvento, aoVivo, controle = {}, semBatimentoMs = SEM_BATIMENTO_MS, caminho, ler }) {
  return new Promise((resolve, reject) => {
    const lib = Number(camera.porta) === 443 ? https : http;
    const path = caminho || caminhoEventos(camera);
    const lerBuffer = ler || ((texto) => lerEventos(camera.fabricante, texto, Number(camera.canal) || 1));
    const base = { host: camera.ip, port: camera.porta, path, method: 'GET', rejectUnauthorized: false };
    let atual = null;
    controle.fechar = () => atual && atual.destroy(new Error('encerrado'));
    const ouvir = (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(Object.assign(new Error(`eventos: HTTP ${res.statusCode}`), { acessoRecusado: res.statusCode === 401 || res.statusCode === 403 }));
      }
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (pedaco) => {
        aoVivo();
        const lido = lerBuffer(buf + pedaco);
        buf = lido.resto.length > BUFFER_MAX ? '' : lido.resto;
        lido.eventos.forEach(aoEvento);
      });
      res.on('end', resolve);
      res.on('error', reject);
      res.on('close', () => reject(new Error('conexão fechada')));
    };
    const pedir = (headers, aoResponder, prazo) => {
      const req = lib.request({ ...base, headers }, aoResponder);
      atual = req;
      req.on('error', reject);
      req.setTimeout(prazo, () => req.destroy(new Error('sem resposta')));
      req.end();
    };
    pedir({}, (res) => {
      if (res.statusCode !== 401) return ouvir(res);
      res.resume();
      const wa = String(res.headers['www-authenticate'] || '');
      // Só Digest: Basic mandaria a senha aberta a quem estiver naquele IP.
      if (!/digest/i.test(wa) || !camera.api_user) return reject(Object.assign(new Error('eventos: a câmera recusou o acesso'), { acessoRecusado: true }));
      const auth = buildDigestHeader(camera.api_user, camera.api_password || '', 'GET', path, wa);
      pedir({ Authorization: auth }, ouvir, semBatimentoMs);
    }, DESAFIO_MS);
  });
}

/** Um quadro JPEG. Lança se a câmera não responder com imagem. */
async function foto(camera, prazoMs = DESAFIO_MS) {
  const r = await lanRequest(camera, 'GET', caminhoFoto(camera), { headers: { Accept: '*/*' } }, prazoMs);
  const b = r.buffer;
  if (r.status !== 200 || !b || b.length < 500 || b[0] !== 0xff || b[1] !== 0xd8) throw new Error(`foto: HTTP ${r.status}`);
  return b;
}

module.exports = { fimDoObjeto, lerEventos, escutarUmaVez, foto };
