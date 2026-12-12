// Guarda do handshake do WSS (nginx auth_request → http://127.0.0.1:8090/ws-auth).
//
// Segurança 12/12 (C20, revisão): os limites do nginx no /ws (150 no total, 10 por IP) seguravam a
// ARI, mas uns 15 IPs sem conta nenhuma ainda lotavam as 150 vagas com sockets ociosos (um CRLF de
// vez em quando segura cada um) e todo app e console de todos os condomínios recebia 503. O token
// de voz só era conferido no INVITE, depois da vaga ocupada. Agora o nginx pergunta aqui antes do
// proxy_pass: a API devolve o wss com ?t=<token> (token-voz.ts), e app e console abrem a URL como
// vem, então todas as versões passam a mandar o token sem atualizar.
//
// Transição: sem VOZ_WS_TOKEN_OBRIGATORIO=1, handshake SEM token ainda passa (API antiga no ar ou
// cliente que monte a URL por conta própria). Token presente e inválido é sempre recusado.
import http from 'node:http';
import { verificarTokenVoz } from './token.js';

// O socket pode cair e voltar no meio da chamada com o token já vencido (120 s). A chamada mais
// longa (toques + IA 305 s + conversa 180 s) cabe em 15 min, o mesmo prazo do proxy_read_timeout.
export const FOLGA_RECONEXAO_S = 900;
const INTERVALO_LOG_MS = 60_000;

export function criarGuardaWs({ segredo, obrigatorio, log = console, agora = () => Math.floor(Date.now() / 1000) }) {
  if (!segredo) throw new Error('VOZ_TOKEN_SECRET ausente');
  // Log agregado por minuto: um ataque não enche o journal, e nunca vai o token nem o nome.
  const contagem = { semToken: 0, recusados: 0 };
  let ultimoLog = 0;
  const registrar = (campo) => {
    contagem[campo] += 1;
    const ms = Date.now();
    if (ms - ultimoLog < INTERVALO_LOG_MS) return;
    ultimoLog = ms;
    log.warn(`[ws-guarda] último minuto: ${contagem.recusados} handshake(s) recusado(s), ${contagem.semToken} sem token${obrigatorio ? '' : ' (aceitos: transição)'}`);
    contagem.semToken = 0;
    contagem.recusados = 0;
  };

  return function guarda(req, res) {
    const fim = (status) => {
      res.writeHead(status, { 'cache-control': 'no-store', 'content-length': '0' });
      res.end();
    };
    let caminho;
    try {
      caminho = new URL(req.url, 'http://x').pathname;
    } catch {
      return fim(404);
    }
    if (caminho !== '/ws-auth') return fim(404);

    let original;
    try {
      original = new URL(String(req.headers['x-original-uri'] ?? ''), 'http://x');
    } catch {
      original = null;
    }
    if (!original || original.pathname !== '/ws' || !req.headers['x-original-uri']) {
      registrar('recusados');
      return fim(401);
    }
    const t = original.searchParams.get('t');
    if (!t) {
      registrar('semToken');
      if (obrigatorio) {
        registrar('recusados');
        return fim(401);
      }
      return fim(204);
    }
    if (!verificarTokenVoz(t, segredo, agora(), { folgaExpiradoS: FOLGA_RECONEXAO_S })) {
      registrar('recusados');
      return fim(401);
    }
    return fim(204);
  };
}

/** HTTP só no loopback: o nginx é o único cliente. `aoEscutar(porta)` é para os testes (porta 0). */
export function iniciarGuardaWs({ handler, porta, log = console, aoEscutar = () => {} }) {
  const servidor = http.createServer(handler);
  servidor.requestTimeout = 5_000;
  servidor.headersTimeout = 3_000;
  servidor.on('error', (e) => {
    log.error(`[ws-guarda] HTTP 127.0.0.1:${porta} falhou: ${e.message}`);
    process.exit(1);
  });
  servidor.listen(porta, '127.0.0.1', () => {
    log.info(`[ws-guarda] HTTP 127.0.0.1:${servidor.address().port}`);
    aoEscutar(servidor.address().port);
  });
  return () => servidor.close();
}
