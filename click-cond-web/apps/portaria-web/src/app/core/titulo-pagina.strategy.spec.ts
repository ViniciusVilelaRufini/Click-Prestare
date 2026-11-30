import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router, TitleStrategy } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { appRoutes } from '../app.routes';
import { TituloPaginaStrategy } from './titulo-pagina.strategy';

@Component({ template: '' })
class Vazio {}

describe('TituloPaginaStrategy — document.title por rota', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'visitantes', title: 'Visitantes', component: Vazio },
          { path: 'central-x', title: 'Prestare Central', component: Vazio },
          { path: 'sem-titulo', component: Vazio },
        ]),
        { provide: TitleStrategy, useExisting: TituloPaginaStrategy },
      ],
    });
  });

  it('põe "Tela · Prestare"', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/visitantes');
    expect(TestBed.inject(Title).getTitle()).toBe('Visitantes · Prestare');
  });

  it('a Central mantém "Prestare Central", sem repetir a marca', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/central-x');
    expect(TestBed.inject(Title).getTitle()).toBe('Prestare Central');
  });

  it('rota sem título volta ao título padrão', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl('/sem-titulo');
    expect(TestBed.inject(Title).getTitle()).toBe('Console da portaria | Prestare Gestão');
  });
});

describe('Títulos declarados nas rotas reais', () => {
  const achar = (rotas: any[], path: string): any => {
    for (const r of rotas) {
      if (r.path === path && r.title) return r;
      const f = r.children ? achar(r.children, path) : null;
      if (f) return f;
    }
    return null;
  };

  it.each([
    ['visitantes', 'Visitantes'],
    ['moradores', 'Moradores'],
    ['dashboard', 'Dashboard'],
    ['configuracoes', 'Configurações'],
    ['central', 'Prestare Central'],
    ['central/login', 'Prestare Central'],
    ['**', 'Página não encontrada'],
  ])('%s → %s', (path, esperado) => {
    expect(achar(appRoutes as any[], path)?.title).toBe(esperado);
  });

  it('toda rota com tela tem título', () => {
    const semTitulo: string[] = [];
    const varrer = (rotas: any[]) => {
      for (const r of rotas) {
        if ((r.loadComponent || r.component) && !r.children && !r.title) semTitulo.push(r.path || '(raiz)');
        if (r.children) varrer(r.children);
      }
    };
    varrer(appRoutes as any[]);
    // O shell ('' com filhos) é só moldura: o título vem dos filhos.
    expect(semTitulo).toEqual([]);
  });
});
