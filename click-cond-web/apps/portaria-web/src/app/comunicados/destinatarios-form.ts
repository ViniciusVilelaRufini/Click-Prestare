// Regras puras do formulário de comunicado (destinatários e anexos), sem Angular.

export type AlvoComunicado = 'todos' | 'blocos' | 'unidades';

export const MAX_ANEXOS = 5;
export const MAX_BYTES_ANEXO = 10 * 1024 * 1024;
/** O corpo da API comporta ~26 MB de arquivos em base64: a soma dos novos por envio fica em 25 MB. */
export const MAX_BYTES_ENVIO = 25 * 1024 * 1024;
/** Mesmo teto da API. */
export const MAX_UNIDADES = 2000;

export const MSG_MAX_ANEXOS = `Anexe no máximo ${MAX_ANEXOS} arquivos.`;
export const MSG_TIPO_ANEXO = 'Anexo deve ser PDF ou imagem.';
export const MSG_TAMANHO_ANEXO = 'Anexo acima de 10 MB.';
export const MSG_SOMA_ANEXOS = 'Os anexos juntos passam de 25 MB.';

const TIPOS: Record<string, string> = {
  'application/pdf': 'application/pdf',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
};
const POR_EXTENSAO: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Tipo aceito do arquivo (pelo tipo do navegador ou, sem ele, pela extensão); null = recusado. */
export function tipoDoAnexo(arquivo: { name: string; type: string }): string | null {
  const tipo = (arquivo.type ?? '').trim().toLowerCase();
  if (tipo) return TIPOS[tipo] ?? null;
  const ext = (arquivo.name ?? '').split('.').pop()?.toLowerCase() ?? '';
  return POR_EXTENSAO[ext] ?? null;
}

/**
 * Confere os arquivos escolhidos antes de ler/enviar. `jaNaLista` = anexos que
 * já estão no formulário (gravados + novos); `bytesNovos` = soma dos novos já
 * escolhidos (os gravados não sobem de novo). Devolve a mensagem do primeiro
 * problema ou null.
 */
export function conferirArquivos(
  arquivos: { name: string; type: string; size: number }[],
  jaNaLista: number,
  bytesNovos: number,
): string | null {
  if (jaNaLista + arquivos.length > MAX_ANEXOS) return MSG_MAX_ANEXOS;
  let soma = bytesNovos;
  for (const a of arquivos) {
    if (!tipoDoAnexo(a)) return MSG_TIPO_ANEXO;
    if (a.size > MAX_BYTES_ANEXO) return MSG_TAMANHO_ANEXO;
    soma += a.size;
  }
  if (soma > MAX_BYTES_ENVIO) return MSG_SOMA_ANEXOS;
  return null;
}

/** Destinatários do corpo: só os do alvo escolhido. */
export function montarDestinatarios(
  alvo: AlvoComunicado,
  blocos: string[],
  unidades: number[],
): { alvo: AlvoComunicado; blocos?: string[]; unidades?: number[] } {
  if (alvo === 'blocos') return { alvo, blocos: [...blocos] };
  if (alvo === 'unidades') return { alvo, unidades: [...unidades] };
  return { alvo: 'todos' };
}

/** Mesmas mensagens da API, antes de enviar. */
export function conferirDestinatarios(alvo: AlvoComunicado, blocos: string[], unidades: number[]): string | null {
  if (alvo === 'blocos' && blocos.length === 0) return 'Escolha pelo menos um bloco.';
  if (alvo === 'unidades' && unidades.length === 0) return 'Escolha pelo menos uma unidade.';
  if (alvo === 'unidades' && unidades.length > MAX_UNIDADES) return `Escolha no máximo ${MAX_UNIDADES} unidades.`;
  return null;
}

/** URLs da coluna `anexos` (separadas por ';'). Ausente/vazia = nenhuma. */
export function anexosDaString(anexos: string | null | undefined): string[] {
  return (anexos ?? '')
    .split(';')
    .map((p) => p.trim())
    .filter((p) => p !== '');
}

/** Nome legível do anexo: último trecho do caminho, sem a assinatura. */
export function nomeDoAnexo(url: string, indice = 0): string {
  const caminho = url.split('?')[0].split('#')[0];
  const ultimo = caminho.split('/').pop() ?? '';
  let nome = ultimo;
  try {
    nome = decodeURIComponent(ultimo);
  } catch {
    /* mantém cru */
  }
  return nome.trim() || `Anexo ${indice + 1}`;
}

/** Alvo vindo da API; ausente (API antiga) ou desconhecido = 'todos'. */
export function alvoDaApi(alvo: unknown): AlvoComunicado {
  return alvo === 'blocos' || alvo === 'unidades' ? alvo : 'todos';
}
