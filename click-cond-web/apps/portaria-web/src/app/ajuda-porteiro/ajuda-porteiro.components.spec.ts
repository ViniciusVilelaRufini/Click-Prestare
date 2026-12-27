import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { ToastService } from '../shared/toast.service';
import { AjudaPorteiroService, AvisoPorteiro, PainelTurno } from './ajuda-porteiro.service';
import { AvisosPorteiroComponent } from './avisos-porteiro.component';
import { PassagemTurnoComponent } from './passagem-turno.component';
import { ResumoVisitanteComponent } from './resumo-visitante.component';
import { TurnoCardComponent } from './turno-card.component';

const toast = { success: jest.fn(), error: jest.fn() };
function preparar(api: Partial<Record<keyof AjudaPorteiroService, jest.Mock>>) {
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AjudaPorteiroService, useValue: api }, { provide: ToastService, useValue: toast }],
  });
}
const aviso = (n: number, extra: Partial<AvisoPorteiro> = {}): AvisoPorteiro => ({
  chave: `nao_saiu:${n}:1`, tipo: 'nao_saiu', titulo: `Pessoa ${n}`, texto: 't', desde: '2026-12-27T12:00:00Z', idVisita: n, prestador: false, ...extra,
});
const botao = (el: HTMLElement, texto: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes(texto)) as HTMLButtonElement;

afterEach(() => {
  TestBed.resetTestingModule();
  jest.clearAllMocks();
});

describe('ResumoVisitanteComponent', () => {
  it('trocar de ficha descarta a resposta atrasada da anterior', () => {
    const respostas: Record<number, Subject<any>> = { 1: new Subject(), 2: new Subject() };
    preparar({ resumoVisitante: jest.fn((id: number) => respostas[id]) });
    @Component({ standalone: true, imports: [ResumoVisitanteComponent], template: `<app-resumo-visitante [idPessoa]="id()" />` })
    class Host { id = signal(1); }
    const f = TestBed.createComponent(Host);
    f.detectChanges();
    f.componentInstance.id.set(2);
    f.detectChanges();
    respostas[2].next({ resumo: { vezes: 4, ultimaEm: null, texto: 'Veio 4 vezes.' } });
    respostas[1].next({ resumo: { vezes: 9, ultimaEm: null, texto: 'Veio 9 vezes.' } });
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Veio 4 vezes.');
  });
});

describe('AvisosPorteiroComponent', () => {
  it('sem aviso não desenha nada', () => {
    preparar({ avisos: jest.fn(() => of([])) });
    const f = TestBed.createComponent(AvisosPorteiroComponent);
    f.detectChanges();
    expect(f.nativeElement.querySelector('section')).toBeNull();
  });

  it('mostra 3 e o resto em "Ver todos"; prestador abre a ficha em Prestadores', () => {
    preparar({ avisos: jest.fn(() => of([aviso(1, { prestador: true }), aviso(2), aviso(3), aviso(4)])) });
    const f = TestBed.createComponent(AvisosPorteiroComponent);
    f.detectChanges();
    const el: HTMLElement = f.nativeElement;
    expect(el.querySelectorAll('[data-teste="aviso-porteiro"]')).toHaveLength(3);
    expect(Array.from(el.querySelectorAll('a')).map((a) => a.getAttribute('href')).slice(0, 2)).toEqual(['/prestadores?ficha=1', '/visitantes?ficha=2']);
    botao(el, 'Ver todos (4)').click();
    f.detectChanges();
    expect(el.querySelectorAll('[data-teste="aviso-porteiro"]')).toHaveLength(4);
  });

  it('Visto tira na hora; se a gravação falha, o aviso volta', () => {
    const visto = new Subject<unknown>();
    preparar({ avisos: jest.fn(() => of([aviso(1)])), visto: jest.fn(() => visto) });
    const f = TestBed.createComponent(AvisosPorteiroComponent);
    f.detectChanges();
    botao(f.nativeElement, 'Visto').click();
    f.detectChanges();
    expect(f.nativeElement.querySelector('section')).toBeNull();
    visto.error(new Error('x'));
    f.detectChanges();
    expect(toast.error).toHaveBeenCalled();
    expect(f.nativeElement.textContent).toContain('Pessoa 1');
  });
});

describe('Passagem de turno', () => {
  const painel: PainelTurno = {
    geradoEm: '2026-12-27T21:00:00Z',
    numeros: { visitantesDentro: 3, prestadoresDentro: 1, semSaida: 7, esperados: 0, encomendas: 5, encomendasParadas: 2, ocorrencias: 0, ocorrenciasVencidas: 0, aparelhos: 4, aparelhosFora: 1 },
    texto: 'Texto do sistema.',
    semSaida: [{ nome: 'Beto', unidade: 'Apto 302', quando: '2026-12-27T13:00:00Z' }],
    esperados: [], aparelhosFora: ['Portão'],
    passagens: [{ id: 1, nome: 'Ana', recado: 'Chave com o zelador', resumo: 'r', criado_em: '2026-12-27T10:00:00Z' }],
  };
  const abrir = (api: any) => {
    preparar({ turno: jest.fn(() => of(painel)), ...api });
    const f = TestBed.createComponent(PassagemTurnoComponent);
    f.detectChanges();
    return f;
  };

  it('mostra números, nomes, quantos faltam e o recado anterior', () => {
    const t = abrir({}).nativeElement.textContent;
    for (const x of ['Encomendas (2 há mais de 3 dias)', 'Beto · Apto 302 · entrou 27/12 10:00', 'e mais 6', 'Portão', 'Chave com o zelador']) expect(t).toContain(x);
  });

  it('IA fora: fica o texto do sistema e a tela diz isso', () => {
    const f = abrir({ resumoTurno: jest.fn(() => throwError(() => new Error('x'))) });
    botao(f.nativeElement, 'Resumir com IA').click();
    f.detectChanges();
    expect(f.nativeElement.querySelector('[data-teste="turno-texto"]').textContent).toBe('Texto do sistema.');
    expect(f.nativeElement.textContent).toContain('A IA não respondeu');
  });

  it('passar o turno: falha mantém o recado na tela; sucesso fecha e avisa o cartão', () => {
    const passarTurno = jest.fn(() => throwError(() => new Error('x')) as any);
    const f = abrir({ passarTurno });
    const [fechar, passou] = [jest.fn(), jest.fn()];
    f.componentInstance.fechar.subscribe(fechar);
    f.componentInstance.passou.subscribe(passou);
    const area: HTMLTextAreaElement = f.nativeElement.querySelector('textarea');
    area.value = ' oi ';
    area.dispatchEvent(new Event('input'));
    botao(f.nativeElement, 'Passar o turno').click();
    f.detectChanges();
    expect(passarTurno).toHaveBeenCalledWith('oi');
    expect(fechar).not.toHaveBeenCalled();
    expect(area.value).toBe(' oi ');
    passarTurno.mockReturnValue(of(painel.passagens[0]));
    botao(f.nativeElement, 'Passar o turno').click();
    expect(passou).toHaveBeenCalledWith(painel.passagens[0]);
    expect(fechar).toHaveBeenCalledTimes(1);
  });

  it('cartão mostra o último recado', () => {
    preparar({ ultimaPassagem: jest.fn(() => of({ passagem: painel.passagens[0] })) });
    const f = TestBed.createComponent(TurnoCardComponent);
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Chave com o zelador');
  });
});
