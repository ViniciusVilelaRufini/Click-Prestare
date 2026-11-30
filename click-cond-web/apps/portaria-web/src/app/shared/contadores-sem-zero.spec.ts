import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

/**
 * Contadores dos painéis sem zero à esquerda: Visitantes mostrava "1/8" e Encomendas/Delivery/Ocorrências
 * "01/04". O padrão é o de Visitantes; este guarda impede que um template volte a preencher com '0'.
 */
function arquivos(dir: string, acc: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome);
    if (statSync(caminho).isDirectory()) arquivos(caminho, acc);
    else if (/\.html$/.test(nome)) acc.push(caminho);
  }
  return acc;
}

describe('contadores dos painéis', () => {
  it('nenhum template completa o número com zero à esquerda', () => {
    const raiz = join(__dirname, '..');
    const achados = arquivos(raiz).filter((f) => /<\s*10\s*\?\s*'0'\s*\+/.test(readFileSync(f, 'utf8')));
    expect(achados.map((f) => f.slice(raiz.length))).toEqual([]);
  });
});
