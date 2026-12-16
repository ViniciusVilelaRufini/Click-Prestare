'use strict';

/**
 * agent/src/core/tela.js — tela inteira do PC (forma B), lado do agente (SYSTEM, sessão 0).
 *
 * O agente não captura nada: ele prepara o ajudante que roda na sessão de cada usuário e repassa a ele o
 * pedido de início que veio no poll (`tela.iniciar`, com o token curto da sessão).
 *
 * INSTALAÇÃO (D1) — com `tela.habilitada === true` no poll, uma vez por partida do processo (o instalador do
 * agente zera a ACL dos filhos com `icacls /reset`, então vale refazer), fora do laço e uma operação por vez:
 *   1. sobe o servidor local (abaixo) para saber a porta;
 *   2. `mkdir <dir>\tela` e `icacls /inheritance:r` com SYSTEM F, Administradores F e Usuários RX (a pasta
 *      do agente é só SYSTEM/Administradores e o `.env` continua ilegível);
 *   3. cópias `click-agent-tela.exe` (o próprio exe) e `prestare-tela.exe` (asset do SEA), trocadas por
 *      rename (`<nome>.<n>.old.exe`) quando o sha256 muda — um exe em uso pode ser renomeado, não sobrescrito;
 *   4. `porta.txt`, `api.txt` (a URL do `.env`: o ajudante só aceita `iniciar` com ela) e `tarefa.xml`
 *      (UTF-16 com BOM, como o schtasks exige);
 *   5. `schtasks /Create /TN PrestareTela /XML ... /F`; na primeira criação, `schtasks /Run`;
 *   6. apaga os `.old.exe` que não estão mais em uso (erro ignorado).
 * REMOÇÃO — 3 polls 2xx seguidos com `habilitada === false` (o interruptor do CRM, D9): `{t:'sair',
 * remover:true}` aos ajudantes (saem com o código 3 e o lançador para), fecha o servidor e
 * `schtasks /Delete /F`. Poll sem a chave `tela` não conta nem zera. Os arquivos ficam. Com o agente
 * reiniciado (servidor desta partida nunca subiu) e a pasta `tela\` de uma instalação anterior, sobe o
 * servidor só para isso: grava o `porta.txt`, espera os ajudantes religarem (8 s, eles tentam a cada 5 s) e
 * manda o mesmo `sair` a quem for aceito; só então remove a tarefa e fecha. Sem a pasta, não faz nada.
 *
 * CANAL LOCAL (D2) — TCP em 127.0.0.1 (TELA_PORTA ou 8789; ocupada → 8790..8799, gravada no porta.txt),
 * JSON por linha (≤ 64 KB), no máximo 8 conexões. A primeira linha tem de ser `{t:'ola', pid, versao}` em
 * até 5 s (um navegador manda HTTP e cai na hora). O agente pergunta ao SISTEMA quem é o dono da conexão
 * (`identificarProcesso`, netstat + CIM) e só aceita o exe da `tela\` (ou o `.old.exe` da troca) com o
 * mesmo PID do `ola`. Sessão do Windows e usuário vêm do sistema, nunca do ajudante. No máximo 2
 * conferências ao mesmo tempo (as outras esperam a vez); 3 recusas da mesma origem (PID do `ola` e o que o
 * sistema disse) pausam a origem por 30 s (fecha sem conferir); o aviso de recusa sai no máximo 1 por minuto.
 * Ajudante aceito de versão diferente da do agente (com a cópia desta partida instalada) recebe `sair` na
 * aceitação e de novo quando fica livre, e nunca recebe `iniciar`: o lançador sobe a cópia nova em 5 s.
 *   ajudante → agente: {t:'ola', pid, versao} | {t:'estado', livre, bloqueada, sid} | {t:'log', nivel, msg}
 *   agente → ajudante: {t:'aceito', sessao, usuario} | {t:'iniciar', sid, token, url, operadora, controle}
 *                      | {t:'sair', remover?}
 *
 * ENTREGA — cada item de `tela.iniciar` vai ao ajudante LIVRE daquela sessão do Windows, com a URL do
 * `.env` do agente (nunca a do poll: um poll adulterado não desvia a tela para outro host). Sem ajudante,
 * só loga: a API encerra a sessão em 90 s. O token nunca é logado (o log usa sid e sessão) e qualquer
 * token entregue é mascarado nas linhas que o ajudante manda para o log.
 *
 * Nada aqui atrasa o laço do poll: `aplicarPoll` é síncrono e nunca lança; o resto roda em promessas
 * soltas, e qualquer falha só loga.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const crypto = require('crypto');
const { isSeaReal } = require('./atualizador');

const PASTA = 'tela';
const NOME_TAREFA = 'PrestareTela';
const EXE_AJUDANTE = 'click-agent-tela.exe';
const EXE_NATIVO = 'prestare-tela.exe';
const ASSET_NATIVO = 'prestare-tela.exe';
const PORTA_PADRAO = 8789;
const PORTAS_RESERVA = [8790, 8791, 8792, 8793, 8794, 8795, 8796, 8797, 8798, 8799];
const MAX_CONEXOES = 8;
const MAX_LINHA = 64 * 1024;
const PRAZO_OLA_MS = 5000;
const DESLIGADOS_PARA_REMOVER = 3;
const NOVA_TENTATIVA_MS = 10 * 60 * 1000;
const MAX_LOG_AJUDANTE = 500;
const MAX_TOKENS_LEMBRADOS = 32;
const CODIGO_SAIR_REMOVIDO = 3;
const MAX_CONFERENCIAS = 2;
const RECUSAS_PARA_PAUSAR = 3;
const PAUSA_ORIGEM_MS = 30 * 1000;
const LOG_RECUSA_A_CADA_MS = 60 * 1000;
const ESPERA_REMOVER_MS = 8000;

const RE_TOKEN = /^[A-Za-z0-9_-]{20,128}$/;
const RE_OLD = /^click-agent-tela(\.\d+)?\.old\.exe$/i;

function escaparXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** XML da tarefa "PrestareTela": logon de qualquer usuário, grupo Usuários, sem elevação, uma por sessão. */
function xmlDaTarefa(dirTela) {
  const nativo = path.join(dirTela, EXE_NATIVO);
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    '  <RegistrationInfo>',
    '    <Description>Prestare: ajudante da tela inteira do suporte remoto. Fica parado até o suporte pedir e sempre mostra a faixa com o botão Encerrar.</Description>',
    '  </RegistrationInfo>',
    '  <Triggers>',
    '    <LogonTrigger>',
    '      <Enabled>true</Enabled>',
    '    </LogonTrigger>',
    '  </Triggers>',
    '  <Principals>',
    '    <Principal id="Usuarios">',
    '      <GroupId>S-1-5-32-545</GroupId>',
    '      <RunLevel>LeastPrivilege</RunLevel>',
    '    </Principal>',
    '  </Principals>',
    '  <Settings>',
    '    <MultipleInstancesPolicy>Parallel</MultipleInstancesPolicy>',
    '    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>',
    '    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>',
    '    <AllowHardTerminate>true</AllowHardTerminate>',
    '    <StartWhenAvailable>false</StartWhenAvailable>',
    '    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>',
    '    <IdleSettings>',
    '      <StopOnIdleEnd>false</StopOnIdleEnd>',
    '      <RestartOnIdle>false</RestartOnIdle>',
    '    </IdleSettings>',
    '    <AllowStartOnDemand>true</AllowStartOnDemand>',
    '    <Enabled>true</Enabled>',
    '    <Hidden>false</Hidden>',
    '    <RunOnlyIfIdle>false</RunOnlyIfIdle>',
    '    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>',
    '    <Priority>7</Priority>',
    '  </Settings>',
    '  <Actions Context="Usuarios">',
    '    <Exec>',
    `      <Command>"${escaparXml(nativo)}"</Command>`,
    '      <Arguments>--lancador</Arguments>',
    `      <WorkingDirectory>${escaparXml(dirTela)}</WorkingDirectory>`,
    '    </Exec>',
    '  </Actions>',
    '</Task>',
    '',
  ].join('\r\n');
}

function lerAssetPadrao() {
  // eslint-disable-next-line global-require
  const sea = require('node:sea');
  return Buffer.from(sea.getAsset(ASSET_NATIVO));
}

function portasPadrao(env = process.env) {
  const n = Number(env.TELA_PORTA);
  const primeira = Number.isInteger(n) && n > 0 && n < 65536 ? n : PORTA_PADRAO;
  return [primeira, ...PORTAS_RESERVA.filter((p) => p !== primeira)];
}

function sha256DoBuffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** sha256 por stream (o exe do agente tem dezenas de MB: nada de ler tudo de uma vez no laço). */
function sha256DoArquivo(arquivo) {
  return new Promise((resolve) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(arquivo);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
    s.on('error', () => resolve(null));
  });
}

function textoLimpo(s, max) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);
}

function criarTela({
  dirAgente,
  apiUrl,
  versao = '',
  lerAsset = lerAssetPadrao,
  executar,
  identificarProcesso,
  log = console,
  agora = Date.now,
  plataforma = process.platform,
  isSea = isSeaReal,
  exeAgente = process.execPath,
  portas = portasPadrao(),
  prazoOlaMs = PRAZO_OLA_MS,
  maquina = os.hostname(),
  esperaRemoverMs = ESPERA_REMOVER_MS,
} = {}) {
  const dirTela = path.join(dirAgente || '.', PASTA);
  const conexoes = new Set();
  const ouvintes = [];
  const tokensLembrados = [];
  let disponivel = null;
  let servidor = null;
  let portaEscolhida = null;
  let subindo = null;
  let instalado = false;
  let proximaTentativa = 0;
  let desligados = 0;
  let removido = false;
  let fila = Promise.resolve();
  let parado = false;
  let removendo = false;
  let apiGravada = null;
  // Conferências do sistema (netstat + PowerShell): no máximo MAX_CONFERENCIAS de uma vez.
  let conferindo = 0;
  const esperandoVez = [];
  // origem (pid) → { recusas, ate }
  const origens = new Map();
  let logRecusaEm = Number.NEGATIVE_INFINITY;
  let recusasSemLog = 0;

  const info = (m) => {
    try { log.log(`[tela] ${mascarar(m)}`); } catch { /* log nunca derruba */ }
  };
  const aviso = (m) => {
    try { (log.warn || log.log)(`[tela] ${mascarar(m)}`); } catch { /* idem */ }
  };
  const erro = (m) => {
    try { (log.error || log.log)(`[tela] ${mascarar(m)}`); } catch { /* idem */ }
  };

  function mascarar(texto) {
    let s = String(texto);
    for (const t of tokensLembrados) if (t && s.includes(t)) s = s.split(t).join('…');
    return s;
  }

  function lembrarToken(t) {
    tokensLembrados.push(t);
    if (tokensLembrados.length > MAX_TOKENS_LEMBRADOS) tokensLembrados.shift();
  }

  function mudou() {
    for (const cb of ouvintes) {
      try {
        cb();
      } catch {
        /* telemetria imediata é extra */
      }
    }
  }

  function telaDisponivel() {
    if (disponivel !== null) return disponivel;
    try {
      const asset = plataforma === 'win32' && isSea() ? lerAsset() : null;
      disponivel = Boolean(asset && asset.length > 0);
    } catch {
      disponivel = false;
    }
    return disponivel;
  }

  /** Enfileira uma operação de disco/sistema (uma por vez, fora do laço). Nunca rejeita. */
  function agendar(nome, fn) {
    fila = fila.then(fn).catch((e) => erro(`${nome} falhou: ${(e && e.message) || e}`));
    return fila;
  }

  // ------------------------------------------------------------ instalação

  async function exec(cmd, args) {
    const r = await executar(cmd, args);
    return r || { codigo: 1, stdout: '', stderr: '' };
  }

  async function trocarArquivo(destino, { buffer, origem }) {
    const novoHash = buffer ? sha256DoBuffer(buffer) : await sha256DoArquivo(origem);
    if (!novoHash) throw new Error(`não li ${path.basename(origem || destino)}`);
    if (fs.existsSync(destino) && (await sha256DoArquivo(destino)) === novoHash) return false;
    const base = path.basename(destino, '.exe');
    const tmp = path.join(path.dirname(destino), `${base}.new.exe`);
    if (buffer) await fs.promises.writeFile(tmp, buffer);
    else await fs.promises.copyFile(origem, tmp);
    if (fs.existsSync(destino)) {
      // Em uso pelo ajudante/lançador: renomear pode, sobrescrever não.
      await fs.promises.rename(destino, path.join(path.dirname(destino), `${base}.${agora()}.old.exe`));
    }
    await fs.promises.rename(tmp, destino);
    return true;
  }

  async function limparOld() {
    let nomes = [];
    try {
      nomes = await fs.promises.readdir(dirTela);
    } catch {
      return;
    }
    for (const n of nomes) {
      if (!/\.old\.exe$/i.test(n)) continue;
      await fs.promises.unlink(path.join(dirTela, n)).catch(() => {}); // em uso: fica para a próxima
    }
  }

  async function instalar() {
    if (parado) return;
    const porta = await iniciarServidor();
    await fs.promises.mkdir(dirTela, { recursive: true });
    const acl = await exec('icacls', [
      dirTela,
      '/inheritance:r',
      '/grant:r',
      '*S-1-5-18:(OI)(CI)F',
      '*S-1-5-32-544:(OI)(CI)F',
      '*S-1-5-32-545:(OI)(CI)RX',
    ]);
    if (acl.codigo !== 0) throw new Error(`icacls devolveu ${acl.codigo}`);
    const trocouAjudante = await trocarArquivo(path.join(dirTela, EXE_AJUDANTE), { origem: exeAgente });
    const trocouNativo = await trocarArquivo(path.join(dirTela, EXE_NATIVO), { buffer: lerAsset() });
    await fs.promises.writeFile(path.join(dirTela, 'porta.txt'), `${porta}\r\n`);
    const url = urlDaApi();
    if (url) {
      await fs.promises.writeFile(path.join(dirTela, 'api.txt'), `${url}\r\n`);
      apiGravada = url;
    }
    const xml = path.join(dirTela, 'tarefa.xml');
    await fs.promises.writeFile(xml, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xmlDaTarefa(dirTela), 'utf16le')]));
    const existia = (await exec('schtasks', ['/Query', '/TN', NOME_TAREFA])).codigo === 0;
    const criou = await exec('schtasks', ['/Create', '/TN', NOME_TAREFA, '/XML', xml, '/F']);
    if (criou.codigo !== 0) throw new Error(`schtasks /Create devolveu ${criou.codigo}`);
    if (!existia) await exec('schtasks', ['/Run', '/TN', NOME_TAREFA]);
    instalado = true;
    removido = false;
    info(
      `pasta e tarefa prontas (porta ${porta}${trocouAjudante || trocouNativo ? ', programas atualizados' : ''}${existia ? '' : ', tarefa criada'})`,
    );
    // Cópia nova do ajudante: os ociosos saem e o lançador sobe a versão nova em 5 s.
    if (trocouAjudante) for (const c of conexoes) if (c.aceito && c.livre) enviar(c, { t: 'sair' });
    for (const c of conexoes) if (c.aceito) trocarSeVelho(c);
    await limparOld();
  }

  async function remover() {
    if (removido) return;
    removido = true;
    const estavaInstalado = instalado;
    instalado = false;
    if (!servidor && !estavaInstalado) {
      // Agente reiniciado: os ajudantes de uma instalação anterior ficam religando numa porta sem ninguém.
      if (!fs.existsSync(path.join(dirTela, EXE_AJUDANTE))) return; // nunca instalado aqui
      removendo = true;
      const porta = await iniciarServidor();
      await fs.promises.writeFile(path.join(dirTela, 'porta.txt'), `${porta}\r\n`).catch(() => {});
      info(`tela inteira desligada pela Prestare: avisando os ajudantes na porta ${porta}`);
      await new Promise((r) => setTimeout(r, esperaRemoverMs));
    } else {
      removendo = true;
      for (const c of conexoes) if (c.aceito) enviar(c, { t: 'sair', remover: true });
      // Dá tempo de a mensagem sair antes de fechar.
      await new Promise((r) => setTimeout(r, 200));
    }
    removendo = false;
    fecharServidor();
    const r = await exec('schtasks', ['/Delete', '/TN', NOME_TAREFA, '/F']);
    info(`tela inteira desligada pela Prestare: tarefa removida (schtasks ${r.codigo})`);
  }

  // ------------------------------------------------------------ servidor local

  function escutar(porta) {
    return new Promise((resolve) => {
      const s = net.createServer(aoConectar);
      s.maxConnections = MAX_CONEXOES + 1; // o 9º é aceito e fechado com aviso abaixo
      const falhou = (e) => {
        s.close();
        resolve({ erro: e });
      };
      s.once('error', falhou);
      s.listen(porta, '127.0.0.1', () => {
        s.removeListener('error', falhou);
        s.on('error', (e) => erro(`servidor local: ${e.message}`));
        resolve({ servidor: s });
      });
    });
  }

  async function iniciarServidor() {
    if (servidor) return portaEscolhida;
    if (subindo) return subindo;
    subindo = (async () => {
      let ultimo = null;
      for (const p of portas) {
        const r = await escutar(p);
        if (r.servidor) {
          if (parado) {
            r.servidor.close(); // parar() chegou enquanto subia
            throw new Error('tela parada');
          }
          servidor = r.servidor;
          portaEscolhida = servidor.address().port;
          return portaEscolhida;
        }
        ultimo = r.erro;
      }
      throw new Error(`nenhuma porta local livre (${(ultimo && ultimo.code) || ultimo})`);
    })();
    try {
      return await subindo;
    } finally {
      subindo = null;
    }
  }

  function fecharServidor() {
    if (servidor) {
      try {
        servidor.close();
      } catch {
        /* já fechado */
      }
    }
    servidor = null;
    for (const c of [...conexoes]) fechar(c);
  }

  function enviar(c, msg) {
    try {
      if (!c.sock.destroyed) c.sock.write(`${JSON.stringify(msg)}\n`);
    } catch {
      /* conexão caiu: o close limpa */
    }
  }

  function fechar(c) {
    clearTimeout(c.prazo);
    try {
      c.sock.destroy();
    } catch {
      /* já fechado */
    }
  }

  function caminhoPermitido(caminho) {
    if (typeof caminho !== 'string' || !caminho) return false;
    const norm = path.win32.normalize(caminho).toLowerCase();
    const pasta = path.win32.normalize(dirTela).toLowerCase();
    if (path.win32.dirname(norm) !== pasta) return false;
    const nome = path.win32.basename(norm);
    return nome === EXE_AJUDANTE || RE_OLD.test(nome);
  }

  function aoConectar(sock) {
    if (conexoes.size >= MAX_CONEXOES || parado) {
      sock.destroy();
      return;
    }
    const c = { sock, buf: '', ola: null, aceito: false, livre: true, bloqueada: false, sid: null };
    conexoes.add(c);
    sock.setEncoding('utf8');
    sock.setNoDelay(true);
    c.prazo = setTimeout(() => fechar(c), prazoOlaMs);
    c.prazo.unref?.();
    sock.on('data', (d) => {
      c.buf += d;
      let i;
      while ((i = c.buf.indexOf('\n')) >= 0) {
        const linha = c.buf.slice(0, i);
        c.buf = c.buf.slice(i + 1);
        if (Buffer.byteLength(linha) > MAX_LINHA) return fechar(c);
        linhaDe(c, linha.trim());
        if (sock.destroyed) return;
      }
      if (Buffer.byteLength(c.buf) > MAX_LINHA) fechar(c);
    });
    sock.on('error', () => {});
    sock.on('close', () => {
      clearTimeout(c.prazo);
      conexoes.delete(c);
      if (c.aceito) {
        info(`ajudante da sessão ${c.sessao} desconectou`);
        mudou();
      }
    });
  }

  function linhaDe(c, linha) {
    if (!linha) return;
    let m;
    try {
      m = JSON.parse(linha);
    } catch {
      m = null;
    }
    if (!c.ola) {
      // A primeira linha tem de ser o ola: HTTP, lixo ou outra coisa fecham na hora.
      if (!m || typeof m !== 'object' || m.t !== 'ola' || !Number.isInteger(m.pid) || m.pid <= 0) return fechar(c);
      clearTimeout(c.prazo);
      c.ola = { pid: m.pid, versao: textoLimpo(m.versao, 32) || null };
      if (pausada(m.pid)) {
        avisarRecusa('conexão local recusada: origem pausada por recusas seguidas');
        return fechar(c);
      }
      void conferir(c);
      return;
    }
    if (!c.aceito || !m || typeof m !== 'object') return; // nada antes do aceito
    if (m.t === 'estado') {
      let alterou = false;
      let ficouLivre = false;
      if (typeof m.livre === 'boolean' && m.livre !== c.livre) {
        c.livre = m.livre;
        ficouLivre = m.livre;
        alterou = true;
      }
      if (typeof m.bloqueada === 'boolean' && m.bloqueada !== c.bloqueada) {
        c.bloqueada = m.bloqueada;
        alterou = true;
      }
      c.sid = c.livre ? null : Number.isInteger(m.sid) ? m.sid : c.sid;
      if (c.livre) c.bloqueada = false;
      if (ficouLivre) trocarSeVelho(c);
      if (alterou) mudou();
      return;
    }
    if (m.t === 'log') {
      const msg = textoLimpo(m.msg, MAX_LOG_AJUDANTE);
      if (!msg) return;
      const texto = `sessão do Windows ${c.sessao}: ${msg}`;
      if (m.nivel === 'erro') erro(texto);
      else if (m.nivel === 'aviso') aviso(texto);
      else info(texto);
    }
  }

  function pausada(pid) {
    const o = origens.get(pid);
    return Boolean(o && o.ate > agora());
  }

  function contarRecusa(pid) {
    if (!Number.isInteger(pid)) return;
    if (origens.size > 100) origens.clear();
    const o = origens.get(pid) || { recusas: 0, ate: 0 };
    o.recusas += 1;
    if (o.recusas >= RECUSAS_PARA_PAUSAR) {
      o.recusas = 0;
      o.ate = agora() + PAUSA_ORIGEM_MS;
    }
    origens.set(pid, o);
  }

  function avisarRecusa(texto) {
    const t = agora();
    if (t - logRecusaEm < LOG_RECUSA_A_CADA_MS) {
      recusasSemLog += 1;
      return;
    }
    logRecusaEm = t;
    const extra = recusasSemLog > 0 ? ` (+${recusasSemLog} desde o último aviso)` : '';
    recusasSemLog = 0;
    aviso(`${texto}${extra}`);
  }

  async function vez() {
    if (conferindo < MAX_CONFERENCIAS) {
      conferindo += 1;
      return;
    }
    await new Promise((r) => esperandoVez.push(r)); // a vaga passa direto de quem terminou
  }

  function liberarVez() {
    const prox = esperandoVez.shift();
    if (prox) prox();
    else conferindo -= 1;
  }

  /** A cópia da tela\ desta partida já é a versão do agente: ajudante de outra versão sai (livre) e volta novo. */
  function trocarSeVelho(c) {
    if (!instalado || !versao || c.ola.versao === versao) return;
    c.saindo = true;
    if (c.livre) enviar(c, { t: 'sair' });
  }

  async function conferir(c) {
    let quem = null;
    await vez();
    try {
      if (c.sock.destroyed) return;
      quem = await identificarProcesso(c.sock.remotePort, portaEscolhida);
    } catch {
      quem = null;
    } finally {
      liberarVez();
    }
    if (c.sock.destroyed) return;
    if (!quem || quem.pid !== c.ola.pid || !caminhoPermitido(quem.caminho)) {
      contarRecusa(c.ola.pid);
      if (quem && quem.pid !== c.ola.pid) contarRecusa(quem.pid);
      avisarRecusa('conexão local recusada: o processo não é o ajudante da pasta tela');
      return fechar(c);
    }
    c.aceito = true;
    c.sessao = quem.sessao;
    c.usuario = textoLimpo(quem.usuario, 64);
    c.desde = new Date(agora()).toISOString();
    enviar(c, { t: 'aceito', sessao: c.sessao, usuario: c.usuario });
    info(`ajudante da sessão ${c.sessao} conectado`);
    if (removendo) enviar(c, { t: 'sair', remover: true });
    else trocarSeVelho(c);
    mudou();
  }

  // ------------------------------------------------------------ entrega

  function inicioValido(it) {
    return (
      it &&
      typeof it === 'object' &&
      Number.isInteger(it.sid) &&
      it.sid > 0 &&
      Number.isInteger(it.sessao) &&
      it.sessao >= 0 &&
      it.sessao <= 65535 &&
      typeof it.token === 'string' &&
      RE_TOKEN.test(it.token) &&
      typeof it.controle === 'boolean' &&
      (it.operadora === undefined || it.operadora === null || typeof it.operadora === 'string')
    );
  }

  function entregar(lista) {
    if (!Array.isArray(lista)) return;
    for (const it of lista.slice(0, MAX_CONEXOES)) {
      if (!inicioValido(it)) {
        aviso('pedido de início inválido ignorado');
        continue;
      }
      lembrarToken(it.token);
      const candidatos = [...conexoes].filter((c) => c.aceito && c.livre && !c.saindo && c.sessao === it.sessao);
      const alvo = candidatos[candidatos.length - 1]; // o mais novo (depois de uma troca de versão)
      if (!alvo) {
        aviso(`sessão ${it.sid}: nenhum ajudante livre na sessão do Windows ${it.sessao}`);
        continue;
      }
      const url = urlDaApi();
      if (!url) {
        aviso(`sessão ${it.sid}: agente sem API_URL`);
        continue;
      }
      gravarApiSeMudou(url);
      enviar(alvo, {
        t: 'iniciar',
        sid: it.sid,
        token: it.token,
        url,
        operadora: textoLimpo(it.operadora || '', 80),
        controle: it.controle,
      });
      alvo.livre = false;
      alvo.sid = it.sid;
      info(`sessão ${it.sid}: início entregue ao ajudante da sessão do Windows ${it.sessao}`);
      mudou();
    }
  }

  function urlDaApi() {
    const u = typeof apiUrl === 'function' ? apiUrl() : '';
    return typeof u === 'string' ? u.trim().replace(/\/+$/, '') : '';
  }

  /** API_URL mudou depois da instalação (configuração pelo console): o ajudante relê o api.txt no iniciar. */
  function gravarApiSeMudou(url) {
    if (url === apiGravada || !instalado) return;
    try {
      fs.writeFileSync(path.join(dirTela, 'api.txt'), `${url}\r\n`);
      apiGravada = url;
    } catch (e) {
      aviso(`não gravei o api.txt: ${(e && e.message) || e}`);
    }
  }

  // ------------------------------------------------------------ interface

  function aplicarPoll(campo) {
    try {
      if (parado || !campo || typeof campo !== 'object' || Array.isArray(campo)) return;
      if (!telaDisponivel()) return;
      if (campo.habilitada === true) {
        desligados = 0;
        if (!instalado && agora() >= proximaTentativa) {
          proximaTentativa = Number.POSITIVE_INFINITY; // uma por vez
          void agendar('instalação da tela', async () => {
            try {
              await instalar();
              proximaTentativa = 0;
            } catch (e) {
              proximaTentativa = agora() + NOVA_TENTATIVA_MS;
              throw e;
            }
          });
        }
        entregar(campo.iniciar);
      } else if (campo.habilitada === false) {
        desligados += 1;
        if (desligados >= DESLIGADOS_PARA_REMOVER && !removido) {
          void agendar('remoção da tela', remover);
        }
      }
    } catch (e) {
      erro(`poll: ${(e && e.message) || e}`);
    }
  }

  function ajudantes() {
    const porSessao = new Map();
    for (const c of conexoes) {
      if (!c.aceito) continue;
      const atual = porSessao.get(c.sessao);
      // Duas conexões na mesma sessão (troca de versão): vale a ocupada, senão a mais nova.
      if (!atual || (atual.livre && !c.livre) || atual.livre === c.livre) porSessao.set(c.sessao, c);
    }
    return [...porSessao.values()].slice(0, MAX_CONEXOES).map((c) => ({
      sessao: c.sessao,
      usuario: c.usuario,
      maquina: textoLimpo(maquina, 64) || 'PC',
      livre: c.livre,
      bloqueada: c.bloqueada,
      desde: c.desde || null,
      versao: c.ola.versao,
    }));
  }

  function aoMudar(cb) {
    if (typeof cb === 'function') ouvintes.push(cb);
  }

  async function parar() {
    parado = true;
    fecharServidor();
    await fila.catch(() => {});
  }

  return {
    telaDisponivel,
    aplicarPoll,
    ajudantes,
    aoMudar,
    parar,
    // para os testes e o diagnóstico
    aguardarOperacoes: () => fila.then(() => {}, () => {}),
    porta: () => portaEscolhida,
    versao,
  };
}

module.exports = {
  criarTela,
  xmlDaTarefa,
  portasPadrao,
  PASTA,
  NOME_TAREFA,
  EXE_AJUDANTE,
  EXE_NATIVO,
  CODIGO_SAIR_REMOVIDO,
};
