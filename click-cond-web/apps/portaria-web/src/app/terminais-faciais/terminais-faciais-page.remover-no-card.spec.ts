import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { TerminaisFaciaisPageComponent } from './terminais-faciais-page.component';
import { TerminaisFaciaisApi } from './terminais-faciais.service';
import { AreasSociaisApi } from '../areas-sociais/areas-sociais.service';

/**
 * Relato de 17/12: "clico em Remover, parece que remove em segundo plano, mas
 * não sai; a mesma coisa de desabilitar". A API recusava (409: terminal com
 * acessos registrados, ou agente offline com rostos gravados) e a tela só
 * escrevia o motivo no aviso do TOPO da página — várias telas acima do card,
 * fora da vista de quem clicou. Agora o resultado aparece no próprio card,
 * com o texto da API, e o botão mostra que está trabalhando enquanto espera.
 */
const facial = {
  id: 7,
  nome: 'facial principal',
  tipo: 'facial',
  sentido: 'auto',
  fabricante: 'intelbras',
  modelo: 'SS 3530 MF',
  ip: '192.168.3.10',
  porta: 80,
  api_user: 'admin',
  ativo: 0,
  agent_online: false,
  device_online: null,
} as any;
const outro = { ...facial, id: 8, nome: 'Garagem', ip: '192.168.3.11', ativo: 1 };

const MSG_HISTORICO =
  'Este terminal tem 12 acesso(s) registrado(s) e não pode ser excluído, pois o histórico de acessos deve ser preservado.';
const MSG_AGENTE =
  'O terminal ainda tem rostos gravados e o Agente Local está offline: fora de operação ele não seria mais limpo e quem perdeu o acesso continuaria entrando. Ligue o agente e tente de novo.';

function build(extra: Record<string, unknown> = {}) {
  const api = {
    list: jest.fn(() => of([facial, outro])),
    syncPessoas: jest.fn(() => of([])),
    syncStatus: jest.fn(() => of({ synced: 0, pending: 0, error: 0, semFoto: 0, running: false })),
    agentInfo: jest.fn(() => of({ agent_token: 't', download_url: null })),
    agentSaude: jest.fn(() => of(null)),
    health: jest.fn(() => of({ terminais: { total: 2, offline: [], semReporteRecente: [] }, agente: { online: false, lastSeenAt: null }, fantasmas: { ultimaVarreduraEm: null, terminaisVarridos: 0, terminaisComFalha: [], removidosHoje: 0, eventosHoje: [] } })),
    descobertos: jest.fn(() => of({ recebido_em: null, achados: [], avisos: [] })),
    procurarDescobertos: jest.fn(() => of({ ok: true })),
    update: jest.fn((id: number, dto: any) => of({ ...facial, id, ...dto })),
    remove: jest.fn(() => throwError(() => ({ status: 409, error: { message: MSG_HISTORICO } }))),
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
  // O "facial principal" do relato está desativado: com os desativados à
  // mostra (o padrão é escondê-los — ver esconder-desativados.spec).
  f.componentInstance.mostrarDesativados.set(true);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const card = (id: number) => el.querySelector(`[data-terminal="${id}"]`) as HTMLElement | null;
  const aviso = (id: number) => card(id)?.querySelector('[data-resultado-acao]') as HTMLElement | null;
  const botao = (raiz: HTMLElement | null, texto: string) =>
    Array.from(raiz?.querySelectorAll('button') ?? []).find((b) => b.textContent?.includes(texto)) as
      | HTMLButtonElement
      | undefined;
  return { f, tela: f.componentInstance, api, card, aviso, botao };
}

describe('TerminaisFaciaisPageComponent — Remover/Desativar respondem no card', () => {
  beforeEach(() => jest.spyOn(window, 'confirm').mockReturnValue(true));
  afterEach(() => jest.restoreAllMocks());

  it('Remover recusado (409, histórico): o motivo da API aparece no card clicado, como alerta, e só nele', () => {
    const { f, tela, card, aviso, botao } = build();
    botao(card(7), 'Remover')?.click();
    f.detectChanges();
    const a = aviso(7);
    expect(a?.getAttribute('role')).toBe('alert');
    expect(a?.getAttribute('data-resultado-acao')).toBe('falha');
    expect(a?.textContent).toContain(MSG_HISTORICO);
    expect(aviso(8)).toBeNull();
    // O card continua (nada foi excluído) e diz que o aparelho já está fora de operação.
    expect(card(7)).not.toBeNull();
    tela.ngOnDestroy();
  });

  it('Remover recusado por agente offline: mostra o motivo REAL, não "tem acessos registrados"', () => {
    const { f, tela, aviso } = build({
      remove: jest.fn(() => throwError(() => ({ status: 409, error: { message: MSG_AGENTE } }))),
    });
    tela.remove(outro);
    f.detectChanges();
    expect(aviso(8)?.textContent).toContain('Agente Local está offline');
    expect(aviso(8)?.textContent).not.toContain('acessos registrados');
    tela.ngOnDestroy();
  });

  it('enquanto o Remover espera a API, o botão diz "Removendo…", fica desabilitado e não manda de novo', () => {
    const resposta = new Subject<{ ok: boolean }>();
    const { f, tela, api, card, botao } = build({ remove: jest.fn(() => resposta.asObservable()) });
    botao(card(7), 'Remover')?.click();
    f.detectChanges();
    const b = botao(card(7), 'Removendo');
    expect(b).toBeDefined();
    expect(b?.disabled).toBe(true);
    tela.remove(facial);
    expect(api.remove).toHaveBeenCalledTimes(1);
    // Os outros cards seguem livres.
    expect(botao(card(8), 'Remover')?.disabled).toBe(false);
    resposta.error({ status: 409, error: { message: MSG_HISTORICO } });
    f.detectChanges();
    expect(botao(card(7), 'Remover')?.disabled).toBe(false);
    tela.ngOnDestroy();
  });

  it('Remover aceito: o card some da lista (a lista é recarregada)', () => {
    const list = jest.fn().mockReturnValueOnce(of([facial, outro])).mockReturnValue(of([outro]));
    const { f, tela, card } = build({ list, remove: jest.fn(() => of({ ok: true })) });
    tela.remove(facial);
    f.detectChanges();
    expect(card(7)).toBeNull();
    expect(card(8)).not.toBeNull();
    tela.ngOnDestroy();
  });

  it('Desativar recusado (agente offline): o motivo aparece no card e o botão volta', () => {
    const { f, tela, card, aviso, botao } = build({
      update: jest.fn(() => throwError(() => ({ status: 409, error: { message: MSG_AGENTE } }))),
    });
    botao(card(8), 'Desativar')?.click();
    f.detectChanges();
    expect(aviso(8)?.getAttribute('data-resultado-acao')).toBe('falha');
    expect(aviso(8)?.textContent).toContain('Agente Local está offline');
    expect(botao(card(8), 'Desativar')?.disabled).toBe(false);
    tela.ngOnDestroy();
  });

  it('Desativar aceito: confirmação no card; enquanto espera, o botão diz "Desativando…"', () => {
    const resposta = new Subject<any>();
    const list = jest.fn().mockReturnValueOnce(of([facial, outro])).mockReturnValue(of([facial, { ...outro, ativo: 0 }]));
    const { f, tela, card, aviso, botao } = build({ list, update: jest.fn(() => resposta.asObservable()) });
    botao(card(8), 'Desativar')?.click();
    f.detectChanges();
    expect(botao(card(8), 'Desativando')?.disabled).toBe(true);
    resposta.next({ ...outro, ativo: 0 });
    resposta.complete();
    f.detectChanges();
    expect(aviso(8)?.getAttribute('data-resultado-acao')).toBe('ok');
    expect(aviso(8)?.getAttribute('role')).toBe('status');
    expect(aviso(8)?.textContent).toContain('desativado');
    expect(botao(card(8), 'Reativar')).toBeDefined();
    tela.ngOnDestroy();
  });

  it('nova ação no card apaga o aviso anterior dele', () => {
    const { f, tela, aviso } = build();
    tela.remove(facial);
    f.detectChanges();
    expect(aviso(7)).not.toBeNull();
    tela.alternarAtivo(facial);
    f.detectChanges();
    expect(aviso(7)?.getAttribute('data-resultado-acao')).toBe('ok');
    expect(aviso(7)?.textContent).not.toContain(MSG_HISTORICO);
    tela.ngOnDestroy();
  });

  // Revisão de beec39c6.
  it('Remover em A e Desativar em B ao mesmo tempo: A segue "Removendo…" e não reenvia quando B termina', () => {
    const remocao = new Subject<{ ok: boolean }>();
    const desativacao = new Subject<any>();
    const { f, tela, api, card, botao } = build({
      remove: jest.fn(() => remocao.asObservable()),
      update: jest.fn(() => desativacao.asObservable()),
    });
    botao(card(7), 'Remover')?.click();
    botao(card(8), 'Desativar')?.click();
    f.detectChanges();
    expect(botao(card(7), 'Removendo')?.disabled).toBe(true);
    expect(botao(card(8), 'Desativando')?.disabled).toBe(true);
    tela.remove(facial);
    expect(api.remove).toHaveBeenCalledTimes(1);
    // B termina; A continua em voo.
    desativacao.error({ status: 409, error: { message: MSG_AGENTE } });
    f.detectChanges();
    expect(botao(card(8), 'Desativar')?.disabled).toBe(false);
    expect(botao(card(7), 'Removendo')?.disabled).toBe(true);
    tela.remove(facial);
    expect(api.remove).toHaveBeenCalledTimes(1);
    remocao.error({ status: 409, error: { message: MSG_HISTORICO } });
    f.detectChanges();
    expect(botao(card(7), 'Remover')?.disabled).toBe(false);
    tela.ngOnDestroy();
  });

  it('falha de rede (status 0) no Remover: botão liberado e aviso no card', () => {
    const { f, tela, card, aviso, botao } = build({
      remove: jest.fn(() => throwError(() => ({ status: 0, error: new ProgressEvent('error') }))),
    });
    botao(card(7), 'Remover')?.click();
    f.detectChanges();
    expect(aviso(7)?.getAttribute('data-resultado-acao')).toBe('falha');
    expect(aviso(7)?.textContent).toContain('Falha ao remover.');
    expect(botao(card(7), 'Remover')?.disabled).toBe(false);
    tela.ngOnDestroy();
  });

  it('recusa antiga some quando o card é editado com sucesso', () => {
    const { f, tela, aviso } = build();
    tela.remove(facial);
    f.detectChanges();
    expect(aviso(7)).not.toBeNull();
    tela.openEdit(facial);
    tela.save();
    f.detectChanges();
    expect(aviso(7)).toBeNull();
    tela.ngOnDestroy();
  });

  it('recusa antiga some quando o Testar Conexão do card dá certo (ex.: agente religado)', () => {
    const { f, tela, aviso } = build({
      test: jest.fn(() => of({ online: true, motivo: null, mensagem: 'Conexão OK.' })),
    });
    tela.remove(facial);
    f.detectChanges();
    expect(aviso(7)).not.toBeNull();
    tela.test(facial);
    f.detectChanges();
    expect(aviso(7)).toBeNull();
    tela.ngOnDestroy();
  });
});
