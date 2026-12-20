import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TerminaisFaciaisPageComponent } from './terminais-faciais-page.component';
import { TerminaisFaciaisApi } from './terminais-faciais.service';
import { AreasSociaisApi } from '../areas-sociais/areas-sociais.service';

/**
 * Decisão do dono (17/12): "Esconder os desativados". Aparelho com histórico
 * não pode ser excluído; desativado, ele sai da lista da tela de gestão e só
 * volta com "Mostrar desativados (N)".
 */
const base = {
  sentido: 'auto',
  fabricante: 'intelbras',
  modelo: 'SS 3530 MF',
  porta: 80,
  api_user: 'admin',
  agent_online: true,
  device_online: null,
} as any;
const desativado = { ...base, id: 7, nome: 'facial principal', tipo: 'facial', ip: '192.168.3.10', ativo: 0 };
const ativo = { ...base, id: 8, nome: 'Garagem', tipo: 'facial', ip: '192.168.3.11', ativo: 1 };

function build(lista: any[] | jest.Mock = [desativado, ativo], extra: Record<string, unknown> = {}) {
  const api = {
    list: typeof lista === 'function' ? lista : jest.fn(() => of(lista)),
    syncPessoas: jest.fn(() => of([])),
    syncStatus: jest.fn(() => of({ synced: 0, pending: 0, error: 0, semFoto: 0, running: false })),
    agentInfo: jest.fn(() => of({ agent_token: 't', download_url: null })),
    agentSaude: jest.fn(() => of(null)),
    health: jest.fn(() => of({ terminais: { total: 2, offline: [], semReporteRecente: [] }, agente: { online: true, lastSeenAt: null }, fantasmas: { ultimaVarreduraEm: null, terminaisVarridos: 0, terminaisComFalha: [], removidosHoje: 0, eventosHoje: [] } })),
    descobertos: jest.fn(() => of({ recebido_em: null, achados: [], avisos: [] })),
    procurarDescobertos: jest.fn(() => of({ ok: true })),
    update: jest.fn((id: number, dto: any) => of({ id, ...dto })),
    ...extra,
  };
  TestBed.configureTestingModule({
    imports: [TerminaisFaciaisPageComponent],
    providers: [
      { provide: TerminaisFaciaisApi, useValue: api },
      { provide: AreasSociaisApi, useValue: { listAreas: jest.fn(() => of([])) } },
    ],
  });
  const f = TestBed.createComponent(TerminaisFaciaisPageComponent);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const card = (id: number) => el.querySelector(`[data-terminal="${id}"]`) as HTMLElement | null;
  const alternador = () => el.querySelector('[data-alternar-desativados]') as HTMLButtonElement | null;
  const avisoLista = () => el.querySelector('[data-aviso-lista]') as HTMLElement | null;
  const botao = (raiz: HTMLElement | null, texto: string) =>
    Array.from(raiz?.querySelectorAll('button') ?? []).find((b) => b.textContent?.includes(texto)) as
      | HTMLButtonElement
      | undefined;
  return { f, tela: f.componentInstance, api, el, card, alternador, avisoLista, botao };
}

describe('TerminaisFaciaisPageComponent — esconder os desativados', () => {
  beforeEach(() => jest.spyOn(window, 'confirm').mockReturnValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('por padrão o desativado fica fora da lista e o alternador diz quantos há', () => {
    const { tela, card, alternador } = build();
    expect(card(7)).toBeNull();
    expect(card(8)).not.toBeNull();
    expect(alternador()?.textContent?.trim()).toBe('Mostrar desativados (1)');
    tela.ngOnDestroy();
  });

  it('sem desativados não há alternador', () => {
    const { tela, alternador } = build([ativo]);
    expect(alternador()).toBeNull();
    tela.ngOnDestroy();
  });

  it('ligar mostra o desativado com o selo e o Reativar; o botão vira "Esconder desativados"', () => {
    const { f, tela, card, alternador, botao } = build();
    alternador()?.click();
    f.detectChanges();
    expect(card(7)?.textContent).toContain('Desativado');
    expect(botao(card(7), 'Reativar')).toBeDefined();
    expect(alternador()?.textContent?.trim()).toBe('Esconder desativados');
    alternador()?.click();
    f.detectChanges();
    expect(card(7)).toBeNull();
    tela.ngOnDestroy();
  });

  it('todos desativados: não diz "Nenhum dispositivo cadastrado" e oferece mostrar', () => {
    const { tela, el, alternador } = build([desativado]);
    expect(el.textContent).not.toContain('Nenhum dispositivo cadastrado');
    expect(el.textContent).toContain('Todos os dispositivos estão desativados');
    expect(alternador()?.textContent?.trim()).toBe('Mostrar desativados (1)');
    tela.ngOnDestroy();
  });

  it('desativar com os desativados escondidos: o card some e um aviso curto fica no lugar, na lista', () => {
    const list = jest.fn().mockReturnValueOnce(of([ativo])).mockReturnValue(of([{ ...ativo, ativo: 0 }]));
    const { f, tela, card, avisoLista, alternador, botao } = build(list);
    botao(card(8), 'Desativar')?.click();
    f.detectChanges();
    expect(card(8)).toBeNull();
    const a = avisoLista();
    expect(a?.getAttribute('role')).toBe('status');
    expect(a?.textContent).toContain('Garagem desativado');
    expect(a?.textContent).toContain('Mostrar desativados');
    expect(alternador()?.textContent?.trim()).toBe('Mostrar desativados (1)');
    tela.ngOnDestroy();
  });

  it('desativar com os desativados à mostra: o card fica, com a confirmação nele', () => {
    const list = jest.fn().mockReturnValueOnce(of([ativo])).mockReturnValue(of([{ ...ativo, ativo: 0 }]));
    const { f, tela, card, avisoLista } = build(list);
    tela.mostrarDesativados.set(true);
    tela.alternarAtivo(ativo);
    f.detectChanges();
    expect(card(8)?.querySelector('[data-resultado-acao="ok"]')?.textContent).toContain('desativado');
    expect(avisoLista()).toBeNull();
    tela.ngOnDestroy();
  });

  it('reativar: volta para a lista normal (fica visível mesmo escondendo desativados)', () => {
    const list = jest.fn().mockReturnValueOnce(of([desativado, ativo])).mockReturnValue(of([{ ...desativado, ativo: 1 }, ativo]));
    const { f, tela, card, alternador, botao } = build(list);
    alternador()?.click();
    f.detectChanges();
    botao(card(7), 'Reativar')?.click();
    f.detectChanges();
    expect(alternador()).toBeNull();
    tela.mostrarDesativados.set(false);
    f.detectChanges();
    expect(card(7)).not.toBeNull();
    expect(botao(card(7), 'Desativar')).toBeDefined();
    tela.ngOnDestroy();
  });

  it('preserva o data-guia do Desativar (tutorial da IA)', () => {
    const { tela, card } = build();
    expect(card(8)?.querySelector('[data-guia="terminal-desativar"]')).not.toBeNull();
    tela.ngOnDestroy();
  });
});
