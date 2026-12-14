// Controle HTTPS do serviço (API → voz), em https://voz.prestarecondominios.com.br/controle
//   POST /controle/chamadas/:id/portaria | /dtmf {digitos} | /encerrar   (x-voz-token)
//   POST /controle/chamadas/:id/ia | /ia-aviso {texto}  (portaria virtual)  (x-voz-token)
//   POST /controle/chamadas/:id/escuta-parar  (porteiro desliga a escuta da IA)  (x-voz-token)
//   GET  /controle/saude  { ok, ari, drenando, ia:{ativa,max}, escuta:{ativa,max} }  (sem token)
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

const ROTA = /^\/controle\/chamadas\/(\d{1,12})\/(portaria|dtmf|encerrar|ia|ia-aviso|escuta-parar|assumir)$/;
const DIGITOS = /^[0-9*#]{1,10}$/;
const MAX_AVISO_IA = 300;
const LIMITE_CORPO = 4096;

/** Métodos do serviço que o controle chama (conferido contra este arquivo em controle-servico-adiado.test.js). */
export const METODOS_DO_SERVICO = Object.freeze(['forcarPortaria', 'dtmf', 'encerrar', 'forcarIa', 'avisoIa', 'pararEscuta', 'assumir']);

/**
 * O controle sobe antes da ARI: este repasse chama o serviço quando ele existir (antes disso, false). Gerado da
 * lista acima — a versão à mão no index.js esqueceu o `assumir` (teste real 14/12: 500 e o morador mudo).
 */
export function servicoAdiado(obter) {
  return Object.fromEntries(
    METODOS_DO_SERVICO.map((m) => [m, (...args) => {
      const s = obter();
      return s ? s[m](...args) : false;
    }]),
  );
}

const resumo = (s) => createHash('sha256').update(String(s)).digest();

function tokenConfere(recebido, esperado) {
  if (!esperado || typeof recebido !== 'string' || !recebido) return false;
  // Compara os resumos (mesmo tamanho) para não vazar o tamanho do token.
  return timingSafeEqual(resumo(recebido), resumo(esperado));
}

function responder(res, status, corpo) {
  const texto = JSON.stringify(corpo);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(texto);
}

function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let tamanho = 0;
    const partes = [];
    req.on('data', (p) => {
      tamanho += p.length;
      if (tamanho > LIMITE_CORPO) {
        reject(Object.assign(new Error('corpo grande demais'), { status: 413 }));
        req.destroy();
        return;
      }
      partes.push(p);
    });
    req.on('end', () => {
      const texto = Buffer.concat(partes).toString('utf8').trim();
      if (!texto) return resolve({});
      try {
        resolve(JSON.parse(texto));
      } catch {
        reject(Object.assign(new Error('JSON inválido'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

// `saude` (opcional): campos extras do GET /controle/saude (ciclo-de-vida.js montarSaude), que já traz `ari`.
export function criarControle({ vozToken, servico, saudeAri = () => false, saude = null, log = console }) {
  if (!vozToken) throw new Error('VOZ_INTERNAL_TOKEN ausente');

  return async function controle(req, res) {
    try {
      const caminho = new URL(req.url, 'http://x').pathname;

      if (req.method === 'GET' && caminho === '/controle/saude') {
        return responder(res, 200, saude ? { ok: true, ...saude() } : { ok: true, ari: Boolean(saudeAri()) });
      }

      const m = req.method === 'POST' ? ROTA.exec(caminho) : null;
      if (!m) return responder(res, 404, { ok: false });
      if (!tokenConfere(req.headers['x-voz-token'], vozToken)) return responder(res, 401, { ok: false });

      const id = Number(m[1]);
      const acao = m[2];
      let ok;
      if (acao === 'dtmf') {
        const corpo = await lerCorpo(req);
        const digitos = corpo?.digitos;
        if (typeof digitos !== 'string' || !DIGITOS.test(digitos)) return responder(res, 400, { ok: false });
        ok = await servico.dtmf(id, digitos);
      } else if (acao === 'assumir') {
        // Observador da portaria virtual (14/12): o morador toma a conversa. 409 = não assumiu.
        const corpo = await lerCorpo(req);
        const uid = corpo?.uid;
        if (!Number.isInteger(uid) || uid <= 0) return responder(res, 400, { ok: false });
        const assumiu = await servico.assumir(id, uid);
        return responder(res, assumiu ? 200 : 409, { ok: Boolean(assumiu) });
      } else if (acao === 'ia-aviso') {
        const corpo = await lerCorpo(req);
        const texto = corpo?.texto;
        if (typeof texto !== 'string' || !texto.trim() || texto.length > MAX_AVISO_IA) return responder(res, 400, { ok: false });
        ok = await servico.avisoIa(id, texto);
      } else {
        req.resume();
        if (acao === 'portaria') ok = await servico.forcarPortaria(id);
        else if (acao === 'ia') ok = await servico.forcarIa(id);
        else if (acao === 'escuta-parar') ok = await servico.pararEscuta(id);
        else ok = await servico.encerrar(id);
      }
      return responder(res, ok ? 200 : 404, { ok: Boolean(ok) });
    } catch (e) {
      if (e?.status) return responder(res, e.status, { ok: false });
      log.error(`[controle] ${e?.stack ?? e}`);
      return responder(res, 500, { ok: false });
    }
  };
}

function lerCertificado(certDir) {
  return {
    cert: readFileSync(path.join(certDir, 'fullchain.pem')),
    key: readFileSync(path.join(certDir, 'privkey.pem')),
  };
}

/**
 * Sobe o HTTPS com o certificado do Let's Encrypt (cópia do hook de renovação
 * em /etc/prestare-voz/tls). Sem certificado, tenta de novo a cada minuto;
 * SIGHUP relê o certificado sem derrubar o processo.
 */
export function iniciarControleHttps({ handler, porta, certDir, log = console }) {
  let servidor = null;

  const subir = () => {
    let tls;
    try {
      tls = lerCertificado(certDir);
    } catch (e) {
      log.error(`[controle] sem certificado em ${certDir} (${e.message}); nova tentativa em 60 s`);
      setTimeout(subir, 60_000).unref();
      return;
    }
    servidor = https.createServer({ ...tls, minVersion: 'TLSv1.2' }, handler);
    servidor.requestTimeout = 10_000;
    servidor.headersTimeout = 5_000;
    servidor.on('error', (e) => {
      log.error(`[controle] HTTPS na porta ${porta} falhou: ${e.message}`);
      process.exit(1);
    });
    servidor.listen(porta, () => log.info(`[controle] HTTPS na porta ${porta}`));
  };

  process.on('SIGHUP', () => {
    if (!servidor) return;
    try {
      servidor.setSecureContext(lerCertificado(certDir));
      log.info('[controle] certificado relido');
    } catch (e) {
      log.error(`[controle] não reli o certificado: ${e.message}`);
    }
  });

  subir();
  return () => servidor?.close();
}
