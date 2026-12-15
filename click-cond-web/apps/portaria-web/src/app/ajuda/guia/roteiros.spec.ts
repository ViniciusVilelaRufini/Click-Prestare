import * as fs from 'fs';
import * as path from 'path';
import { ROTEIROS_GUIA } from './roteiros';
import { ANCORAS_MENU } from '../../shell/sidebar.component';

const RAIZ_APP = path.resolve(__dirname, '../..');
/**
 * Catálogo da API lido como texto (e não importado): um import entre apps faria o Nx ver o portaria-web
 * dependendo do api e o build pararia com "workspace out of sync" (referência de tsconfig).
 */
const PASTA_API = path.resolve(
  __dirname,
  '../../../../../api/src/app/suporte-ia',
);

/** Ids dos arquivos `roteiros-<grupo>.ts` da API (o `roteiros.ts` só junta os grupos). */
function idsDaApi(): string[] {
  return fs
    .readdirSync(PASTA_API)
    .filter((f) => /^roteiros-(?!tipos)[a-z]+\.ts$/.test(f))
    .flatMap((f) =>
      Array.from(
        fs
          .readFileSync(path.join(PASTA_API, f), 'utf8')
          .matchAll(/\bid:\s*'([a-z0-9-]+)'/g),
        (m) => m[1],
      ),
    );
}

function arquivos(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return arquivos(p);
    return /\.(html|ts)$/.test(e.name) && !/\.(spec|testing)\.ts$/.test(e.name)
      ? [p]
      : [];
  });
}

/** Todas as âncoras `data-guia="…"` escritas nos templates (.html e `template:` inline) do portaria-web. */
function ancorasNosTemplates(): Set<string> {
  const achadas = new Set<string>();
  for (const f of arquivos(RAIZ_APP)) {
    if (f.includes(`${path.sep}ajuda${path.sep}guia${path.sep}`)) continue; // os roteiros não contam como tela
    const txt = fs.readFileSync(f, 'utf8');
    for (const m of txt.matchAll(/(?<![\w[.])data-guia="([a-z0-9-]+)"/g))
      achadas.add(m[1]);
  }
  return achadas;
}

describe('Roteiros do passo a passo (estático)', () => {
  it('os ids do console são os mesmos do catálogo da API (apps/api/src/app/suporte-ia/roteiros.ts)', () => {
    const daApi = idsDaApi();
    expect(daApi.length).toBeGreaterThan(0);
    expect(ROTEIROS_GUIA.map((r) => r.id).sort()).toEqual([...daApi].sort());
    expect(new Set(ROTEIROS_GUIA.map((r) => r.id)).size).toBe(
      ROTEIROS_GUIA.length,
    );
  });

  it('toda âncora usada existe como data-guia em algum template (ou no menu lateral)', () => {
    const nasTelas = ancorasNosTemplates();
    const doMenu = new Set(Object.values(ANCORAS_MENU));
    const faltando = ROTEIROS_GUIA.flatMap((r) =>
      r.passos
        .filter((p) => !nasTelas.has(p.ancora) && !doMenu.has(p.ancora))
        .map((p) => `${r.id}: ${p.ancora}`),
    );
    expect(faltando).toEqual([]);
  });

  it('o menu lateral põe a âncora no link (data-guia vem de ANCORAS_MENU)', () => {
    const html = fs.readFileSync(
      path.join(RAIZ_APP, 'shell/sidebar.component.html'),
      'utf8',
    );
    expect(html).toContain('[attr.data-guia]="ancoraMenu(item.path)"');
    const ts = fs.readFileSync(
      path.join(RAIZ_APP, 'shell/sidebar.component.ts'),
      'utf8',
    );
    for (const rota of Object.keys(ANCORAS_MENU))
      expect(ts).toContain(`path: '${rota}'`);
  });

  it('todo item do menu lateral tem âncora (o guia sempre consegue apontar a tela)', () => {
    const ts = fs.readFileSync(
      path.join(RAIZ_APP, 'shell/sidebar.component.ts'),
      'utf8',
    );
    const rotas = Array.from(ts.matchAll(/path: '(\/[a-z/-]+)'/g), (m) => m[1]);
    expect(rotas.length).toBeGreaterThan(10);
    expect(rotas.filter((r) => !ANCORAS_MENU[r])).toEqual([]);
  });

  it('cada roteiro termina num passo informativo ("nada") e só o último é "nada"; passos "rota" têm rota', () => {
    for (const r of ROTEIROS_GUIA) {
      expect(r.passos.length).toBeGreaterThan(1);
      expect(r.tela.trim()).not.toBe('');
      expect(r.passos.at(-1)!.espera).toBe('nada');
      expect(r.passos.slice(0, -1).every((p) => p.espera !== 'nada')).toBe(
        true,
      );
      for (const p of r.passos) {
        expect(p.ancora).toMatch(/^[a-z0-9-]+$/);
        expect(p.texto.trim()).not.toBe('');
        if (p.espera === 'rota') expect(p.rota).toMatch(/^\//);
      }
    }
  });
});
