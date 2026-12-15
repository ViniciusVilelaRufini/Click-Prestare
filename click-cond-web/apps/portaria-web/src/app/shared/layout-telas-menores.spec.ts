import { readFileSync } from 'fs';
import { join } from 'path';

// Specs de template: conferem as classes e os breakpoints do layout em telas menores
// (a medição em produção mostrou a coluna de ações fora da tela em 1366x768).
const ler = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');
const css = readFileSync(join(__dirname, '..', '..', 'styles.css'), 'utf8');

describe('Layout em telas menores', () => {
  it('menu lateral: logo e seletor de condomínio ficam fora da área que rola', () => {
    const html = ler('shell/sidebar.component.html');
    const iRolagem = html.indexOf('overflow-y-auto');
    expect(iRolagem).toBeGreaterThan(-1);
    expect(html.indexOf('class="ps-brand')).toBeGreaterThan(-1);
    expect(html.indexOf('class="ps-brand')).toBeLessThan(iRolagem);
    expect(html.indexOf('Trocar de condomínio')).toBeLessThan(iRolagem);
  });

  describe.each([
    ['visitantes', 'visitantes/visitantes-page.component.html'],
    ['encomendas', 'encomendas/encomendas-page.component.html'],
  ])('%s', (_n, arq) => {
    const html = ler(arq);
    it('cards valem abaixo de 1280px e a tabela só a partir dele', () => {
      expect(html).toContain('xl:hidden divide-y');
      expect(html).toContain('hidden xl:block ps-tablewrap');
      expect(html).not.toContain('lg:hidden divide-y');
      expect(html).not.toContain('hidden lg:block ps-tablewrap');
    });
    it('coluna de ações usa a classe sticky', () => {
      expect(html).toMatch(/<th class="[^"]*ps-col-acoes/);
      expect(html).toMatch(/<td[^>]*\sclass="[^"]*ps-col-acoes/);
    });
  });

  it('coluna sticky tem fundo opaco do tema (claro e escuro)', () => {
    expect(css).toMatch(/\.ps-tablewrap\s+\.ps-col-acoes\s*\{[^}]*position:\s*sticky;[^}]*right:\s*0/);
    expect(css).toMatch(/\.ps-tablewrap\s+td\.ps-col-acoes\s*\{[^}]*background:[^;}]*var\(--bg-200\)/);
    expect(css).toMatch(/tbody tr:hover td\.ps-col-acoes/);
  });

  it('veículos: a tabela vira cards no celular, com rótulo em cada campo', () => {
    const html = ler('veiculos/veiculos-page.component.html');
    expect(html).toMatch(/class="ps-tablewrap ps-tabela-cards" data-veiculos-cards/);
    for (const r of ['Placa', 'Modelo / Cor', 'Morador', 'Tag', 'Ações']) {
      expect(html).toContain(`data-label="${r}"`);
    }
    expect(css).toMatch(/@media \(max-width: 767px\)[\s\S]*\.ps-tabela-cards[\s\S]*attr\(data-label\)/);
  });

  it('atalhos do painel (5): sem override em 1380px e 1 coluna (grid-column auto) no celular', () => {
    expect(css).not.toMatch(/@media \(max-width: 1380px\)\s*\{\s*\.ps-qbar/);
    expect(css).toMatch(/@media \(max-width: 620px\)\s*\{\s*\.ps-qbar\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\);\s*\}\s*\.ps-qb:nth-child\(n\)\s*\{\s*grid-column:\s*auto;/);
  });

  it('atalhos do painel (5): 6 colunas em qualquer largura acima de 620px, 3 + 2 sem buraco', () => {
    expect(css).toMatch(/\.ps-qbar\s*\{[^}]*grid-template-columns:\s*repeat\(6, minmax\(0, 1fr\)\)/);
    expect(css).toMatch(/\.ps-qb:nth-child\(-n\+3\)\s*\{\s*grid-column:\s*span 2/);
    expect(css).toMatch(/\.ps-qb:nth-child\(n\+4\)\s*\{\s*grid-column:\s*span 3/);
  });

  it('login: formulário vem antes do texto institucional abaixo de 1024px', () => {
    const ts = ler('auth/login-page.component.ts');
    expect(ts).toContain('max-[1023px]:order-2');
    expect(ts).toContain('max-[1023px]:order-1');
    expect(ts).toContain('placeholder="Sua senha"');
    expect(ts).not.toContain('placeholder="••••••••"');
  });
});
