import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/**
 * Segurança 11/12 (A2/P2): o token do agente/leitor viajava só no CAMINHO da URL
 * (`/facial/agent/condo/:token/...`, `/facial/webhook/:token`) e ficava em log de acesso (nginx,
 * ALB, CloudFront) e no X-Ray. Agora o token também é aceito no cabeçalho `X-Prestare-Token`, que
 * vale mais que o do caminho. O caminho continua aceito: o agente atual e os aparelhos que postam
 * direto (push nativo, sem cabeçalho configurável) mandam assim.
 *
 * Com o cabeçalho, o caminho pode levar um marcador qualquer (ex.: `_`) no lugar do token.
 */
export const CABECALHO_TOKEN_AGENTE = 'x-prestare-token';

export function tokenDaRequisicao(req: { headers?: Record<string, unknown>; params?: Record<string, unknown> } | null | undefined): string {
  const h = req?.headers?.[CABECALHO_TOKEN_AGENTE];
  const doCabecalho = (Array.isArray(h) ? h[0] : h) as unknown;
  if (typeof doCabecalho === 'string' && doCabecalho.trim()) return doCabecalho.trim();
  const doCaminho = req?.params?.['token'];
  return typeof doCaminho === 'string' ? doCaminho : '';
}

export const TokenAgente = createParamDecorator((_data: unknown, ctx: ExecutionContext): string =>
  tokenDaRequisicao(ctx.switchToHttp().getRequest()),
);

/** Máscara para log/trace: `/condo/<token>/` e `/webhook/<token>` viram `***`. */
export function mascararTokenNoCaminho(url: string): string {
  if (!url) return url;
  return url
    .replace(/(\/facial\/agent\/condo\/)[^/?#]+/gi, '$1***')
    .replace(/(\/facial\/agent\/)(?!condo\/|saude\b)[^/?#]+(?=\/(?:poll|result)\b)/gi, '$1***')
    .replace(/(\/facial\/webhook\/)[^/?#]+/gi, '$1***')
    .replace(/(\/facial\/simulator\/)[^/?#]+/gi, '$1***')
    .replace(/(\/convites\/publico\/)[^/?#]+/gi, '$1***')
    .replace(/(\/entrega\/publico\/)[^/?#]+/gi, '$1***');
}
