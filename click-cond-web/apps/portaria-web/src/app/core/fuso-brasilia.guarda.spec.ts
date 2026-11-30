import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative, sep } from 'path';

/**
 * Regra de lint simples: hora e data exibidas no console são sempre de Brasília (o relógio do PC da portaria
 * costuma estar em outro fuso). Use `core/sao-paulo-time.ts` em vez de getHours/getMinutes/toLocale*String sem fuso.
 */
const RAIZ = join(__dirname, '..');
const IGNORAR = new Set(['core/sao-paulo-time.ts']);

function arquivos(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return arquivos(p);
    return /\.ts$/.test(n) && !/\.(spec|fixture|testing)\.ts$/.test(n) ? [p] : [];
  });
}

describe('fuso de Brasília nas telas do console', () => {
  it('nenhum getHours/getMinutes nem toLocale*String de data sem timeZone', () => {
    const achados: string[] = [];
    for (const arq of arquivos(RAIZ)) {
      const rel = relative(RAIZ, arq).split(sep).join('/');
      if (IGNORAR.has(rel)) continue;
      const linhas = readFileSync(arq, 'utf8').split('\n');
      linhas.forEach((l, i) => {
        if (/\.(getHours|getMinutes)\(/.test(l)) achados.push(`${rel}:${i + 1} ${l.trim()}`);
        const m = /\.toLocale(Date|Time)?String\(/.exec(l);
        if (m) {
          const trecho = linhas.slice(i, i + 6).join(' ');
          const chamada = trecho.slice(trecho.indexOf(m[0]), trecho.indexOf(m[0]) + 220);
          if (!/timeZone/.test(chamada) && !/style:\s*'(currency|decimal|percent)'/.test(chamada)) {
            achados.push(`${rel}:${i + 1} ${l.trim()}`);
          }
        }
      });
    }
    expect(achados).toEqual([]);
  });
});
