import { TestBed } from '@angular/core/testing';
import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';

/**
 * 01/12: "Movimento de hoje" e "Na portaria agora" abrem um painel expandido com o clique, com Enter
 * e com Espaço; fecham com X, Esc ou clique fora. A ficha aberta de dentro do painel fecha primeiro.
 */
// O jest não carrega os locales ESM do Angular; basta um locale 'pt' para o date pipe do cabeçalho.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

describe('DashboardPageComponent — cartões que expandem', () => {
  const zeros = () => new Array<number>(24).fill(0);

  function build() {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const f = TestBed.createComponent(DashboardPageComponent);
    const tela = f.componentInstance;
    tela.data.set({
      visitantesAtivos: 1, prestadoresAtivos: 0, ocorrenciasPendentes: 0, encomendasAguardando: 0, comunicadosRecentes: 0,
      totalApartamentos: 1, totalMoradores: 1, movimentoHoje: zeros(), ultimosEventos: [],
    });
    tela.loading.set(false);
    return { f, tela };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('o cartão "Movimento de hoje" é um botão: clique, Enter e Espaço abrem', () => {
    const { f, tela } = build();
    f.detectChanges();
    const cartao: HTMLElement = f.nativeElement.querySelector('[data-teste="abrir-movimento"]');
    expect(cartao.getAttribute('role')).toBe('button');
    expect(cartao.getAttribute('tabindex')).toBe('0');
    cartao.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(tela.movimentoAberto()).toBe(true);
    tela.movimentoAberto.set(false);
    cartao.dispatchEvent(new KeyboardEvent('keydown', { key: ' ' }));
    expect(tela.movimentoAberto()).toBe(true);
    tela.movimentoAberto.set(false);
    cartao.click();
    expect(tela.movimentoAberto()).toBe(true);
  });

  it('o cartão "Na portaria agora" abre pelo cabeçalho (teclado) e pelo clique; o "Baixa" da linha não abre o painel', () => {
    const { f, tela } = build();
    tela.naPortaria.set([{ id: 9, nome: 'P9', noLocal: true } as any]);
    f.detectChanges();
    const cabecalho: HTMLElement = f.nativeElement.querySelector('[data-teste="abrir-portaria"]');
    expect(cabecalho.getAttribute('role')).toBe('button');
    cabecalho.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(tela.portariaAberta()).toBe(true);
    tela.portariaAberta.set(false);

    const baixa: HTMLButtonElement = f.nativeElement.querySelector('[data-teste="baixa-rapida"]');
    baixa.click();
    expect(tela.portariaAberta()).toBe(false);
    expect(tela.showBaixaModal()).toBe(true);
  });

  it('Esc fecha a ficha primeiro e depois o painel expandido', () => {
    const { tela } = build();
    tela.abrirMovimento();
    tela.abrirFichaDoExpandido({ tipo: 'Visitante', detalhes: { id: 1 } });
    tela.onEscapePressed();
    expect(tela.eventoSelecionado()).toBeNull();
    expect(tela.movimentoAberto()).toBe(true);
    tela.onEscapePressed();
    expect(tela.movimentoAberto()).toBe(false);

    tela.abrirPortaria();
    tela.onEscapePressed();
    expect(tela.portariaAberta()).toBe(false);
  });

  it('a ficha completa da visita leva à tela de Visitantes (ou Prestadores) com a visita', () => {
    const { tela } = build();
    expect(tela.rotaFichaCompleta({ detalhes: { idVisita: 5, tipoPessoa: 'visitante' } })).toEqual({ rota: '/visitantes', ficha: 5 });
    expect(tela.rotaFichaCompleta({ detalhes: { idVisita: 6, categoria: 'prestador' } })).toEqual({ rota: '/prestadores', ficha: 6 });
    expect(tela.rotaFichaCompleta({ detalhes: { id: 6 } })).toBeNull();
  });
});
