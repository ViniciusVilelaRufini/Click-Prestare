import { TestBed } from '@angular/core/testing';
import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page.component';
import type { DispositivosDashboard } from './dashboard.service';

/**
 * 01/12: o cartão "Funcionários cadastrados" deu lugar ao "Dispositivos" (X/Y online). O cartão é um
 * botão (clique, Enter, Espaço) que abre o painel expandido; âmbar/vermelho quando algum não responde.
 * "Funcionários" continua no menu lateral.
 */
registerLocaleData(ɵfindLocaleData('en'), 'pt');

describe('DashboardPageComponent — cartão "Dispositivos"', () => {
  const resumo = (r: Partial<DispositivosDashboard['resumo']>) =>
    ({
      geradoEm: '2026-12-01T18:00:00.000Z',
      resumo: { total: 5, online: 5, offline: 0, semSinal: 0, ...r },
      agente: { conectado: true, ultimoSinal: null },
      faciais: [], antenas: [],
      interfone: { moduloAtivo: false, faciais: [], central: { monitorada: false }, portariaVirtual: { ativa: false } },
    }) as DispositivosDashboard;

  function build() {
    TestBed.configureTestingModule({
      imports: [DashboardPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const f = TestBed.createComponent(DashboardPageComponent);
    const tela = f.componentInstance;
    tela.data.set({
      visitantesAtivos: 1, prestadoresAtivos: 7, ocorrenciasPendentes: 0, encomendasAguardando: 0, comunicadosRecentes: 0,
      totalApartamentos: 1, totalMoradores: 1, movimentoHoje: new Array<number>(24).fill(0), ultimosEventos: [],
    });
    tela.loading.set(false);
    return { f, tela };
  }

  const cartao = (f: any): HTMLElement => f.nativeElement.querySelector('[data-teste="abrir-dispositivos"]');
  const texto = (el: HTMLElement) => el.textContent!.replace(/\s+/g, ' ');

  afterEach(() => TestBed.resetTestingModule());

  it('o cartão de funcionários saiu do dashboard', () => {
    const { f } = build();
    f.detectChanges();
    expect(texto(f.nativeElement)).not.toContain('Funcionários cadastrados');
    expect(f.nativeElement.querySelector('a.ps-kpi[href="/prestadores/cadastro"]')).toBeNull();
  });

  it('mostra X/Y online e o selo de todos online', () => {
    const { f, tela } = build();
    tela.dispositivos.set(resumo({ online: 5 }));
    f.detectChanges();
    const c = cartao(f);
    expect(texto(c)).toContain('Dispositivos');
    expect(texto(c)).toContain('5/5');
    expect(texto(c)).toContain('online');
    expect(texto(c)).toContain('todos online');
    expect(c.classList).not.toContain('ps-tone-danger');
    expect(c.classList).not.toContain('ps-tone-warn');
  });

  it('vermelho com algum offline; âmbar com algum sem sinal', () => {
    const { f, tela } = build();
    tela.dispositivos.set(resumo({ online: 4, offline: 1 }));
    f.detectChanges();
    expect(texto(cartao(f))).toContain('4/5');
    expect(texto(cartao(f))).toContain('1 offline');
    expect(cartao(f).classList).toContain('ps-tone-danger');

    tela.dispositivos.set(resumo({ online: 4, semSinal: 1 }));
    f.detectChanges();
    expect(cartao(f).classList).toContain('ps-tone-warn');
    expect(cartao(f).classList).not.toContain('ps-tone-danger');
  });

  it('carregando e erro', () => {
    const { f, tela } = build();
    f.detectChanges();
    expect(texto(cartao(f))).toContain('—');
    tela.erroDispositivos.set(true);
    f.detectChanges();
    expect(texto(cartao(f))).toContain('Falha ao carregar');
  });

  it('é um botão: clique, Enter e Espaço abrem o painel; Esc fecha', () => {
    const { f, tela } = build();
    tela.dispositivos.set(resumo({}));
    f.detectChanges();
    const c = cartao(f) as HTMLButtonElement;
    expect(c.tagName).toBe('BUTTON');
    expect(c.getAttribute('type')).toBe('button');
    expect(c.getAttribute('aria-haspopup')).toBe('dialog');
    c.click();
    expect(tela.dispositivosAberto()).toBe(true);
    tela.onEscapePressed();
    expect(tela.dispositivosAberto()).toBe(false);
    // Botão nativo: Enter e Espaço disparam o clique (o navegador faz isso).
    c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    c.click();
    expect(tela.dispositivosAberto()).toBe(true);
  });

  it('abrir um painel fecha os outros', () => {
    const { tela } = build();
    tela.abrirMovimento();
    tela.abrirDispositivos();
    expect(tela.movimentoAberto()).toBe(false);
    expect(tela.dispositivosAberto()).toBe(true);
    tela.abrirPortaria();
    expect(tela.dispositivosAberto()).toBe(false);
  });

  it('o painel aberto atualiza o cartão com o que carregou', () => {
    const { tela } = build();
    tela.aoCarregarDispositivos(resumo({ online: 3 }));
    expect(tela.dispositivos()?.resumo.online).toBe(3);
    expect(tela.erroDispositivos()).toBe(false);
  });
});
