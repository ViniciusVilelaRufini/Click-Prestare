import { Logger } from '@nestjs/common';

/**
 * Segurança 11/12 (A5/P9): as rotas internas da voz (`/api/interno/*`) e do sync interno
 * (`/api/facial/internal/*`) ficavam abertas na internet, protegidas só por um token estático
 * (`x-voz-token` / `x-internal-token`). Além do token, passam a aceitar só os IPs listados em
 * `VOZ_IPS_PERMITIDOS` (separados por vírgula; IPv4 exato ou CIDR, ex.: `54.1.2.3,10.0.0.0/16`).
 *
 * Env vazia = não filtra (não derruba produção antes de o dono configurar). O IP é o `req.ip`
 * (trust proxy 3: CloudFront → ALB → nginx). Recusa responde 404, como rota inexistente.
 */
const ROTAS_INTERNAS = /^\/api\/(interno\/|facial\/internal\/)/i;
const logger = new Logger('IpInterno');
const avisadoEm = new Map<string, number>();
/** Env vazia: IP visto nas rotas internas, registrado no máximo 1 vez por hora por IP (F12). */
const vistoEm = new Map<string, number>();
const UMA_HORA_MS = 60 * 60_000;

function ipv4ParaNumero(ip: string): number | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  if (p.some((x) => x > 255)) return null;
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3];
}

/** Normaliza `::ffff:1.2.3.4` → `1.2.3.4`. */
export function normalizarIp(ip: string | undefined | null): string {
  const s = String(ip ?? '').trim();
  return s.toLowerCase().startsWith('::ffff:') ? s.slice(7) : s;
}

export function ipPermitido(ip: string, lista: string): boolean {
  const alvo = normalizarIp(ip);
  for (const bruto of lista.split(',').map((x) => x.trim()).filter(Boolean)) {
    if (!bruto.includes('/')) {
      if (normalizarIp(bruto) === alvo) return true;
      continue;
    }
    const [base, bitsTxt] = bruto.split('/');
    const bits = Number(bitsTxt);
    const nBase = ipv4ParaNumero(base);
    const nAlvo = ipv4ParaNumero(alvo);
    if (nBase === null || nAlvo === null || !Number.isInteger(bits) || bits < 0 || bits > 32) continue;
    const mascara = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    if (((nBase & mascara) >>> 0) === ((nAlvo & mascara) >>> 0)) return true;
  }
  return false;
}

export function rotaInterna(caminho: string): boolean {
  return ROTAS_INTERNAS.test(caminho);
}

export function filtroIpInterno(env: NodeJS.ProcessEnv = process.env) {
  return (req: any, res: any, next: () => void): void => {
    const lista = String(env['VOZ_IPS_PERMITIDOS'] ?? '').trim();
    const caminho = String(req?.originalUrl ?? req?.url ?? '').split('?')[0];
    if (!rotaInterna(caminho)) return next();
    const ip = normalizarIp(req?.ip);
    if (!lista) {
      // F12: sem a env o filtro não age, mas o IP real fica no log para o dono preencher VOZ_IPS_PERMITIDOS.
      const agora = Date.now();
      const ultimo = vistoEm.get(ip);
      if (ultimo === undefined || ultimo + UMA_HORA_MS <= agora) {
        if (vistoEm.size > 1000) vistoEm.clear();
        vistoEm.set(ip, agora);
        logger.log(`VOZ_IPS_PERMITIDOS vazia: rota interna chamada pelo IP ${ip} (${req?.method} ${caminho})`);
      }
      return next();
    }
    if (ipPermitido(ip, lista)) return next();
    const agora = Date.now();
    if ((avisadoEm.get(ip) ?? 0) + 60_000 < agora) {
      avisadoEm.set(ip, agora);
      if (avisadoEm.size > 1000) avisadoEm.clear();
      logger.warn(`Rota interna recusada para o IP ${ip} (fora de VOZ_IPS_PERMITIDOS): ${req?.method} ${caminho}`);
    }
    res.status(404).end();
  };
}
