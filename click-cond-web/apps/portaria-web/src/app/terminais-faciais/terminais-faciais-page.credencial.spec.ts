import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TerminaisFaciaisPageComponent } from './terminais-faciais-page.component';
import { TerminaisFaciaisApi } from './terminais-faciais.service';
import { AreasSociaisApi } from '../areas-sociais/areas-sociais.service';
import { ConfirmService } from '../shared/confirm.service';

/**
 * PIN e QR no facial: o cartão do terminal mostra o que ele aceita (PIN, QR), deixa o síndico mudar
 * "lê / não lê", lista os conflitos (IDs mascarados) e oferece "Ajustar o modo do terminal" só quando
 * a leitura diz que o modo não aceita senha/cartão.
 */

const base = { sentido: 'auto', fabricante: 'intelbras', modelo: null, ip: '192.168.3.40', porta: 80, ativo: 1 };
const FACIAL = { ...base, id: 33, nome: 'Facial garagem', tipo: 'facial', token_entrega: null } as any;
const BOTOEIRA = { ...base, id: 30, nome: 'Portão', tipo: 'botoeira', token_entrega: null } as any;

const esperar = () => new Promise((r) => setTimeout(r, 0));

function build(opts: { sindico?: boolean; cred?: any; modo?: any } = {}) {
  const cred = opts.cred ?? { pin_no_facial: 'id_e_senha', qr_no_facial: 'le', qr_forcado: null, conflitos: { total: 0, ids: [] } };
  const api = {
    list: jest.fn(() => of([FACIAL, BOTOEIRA])),
    syncPessoas: jest.fn(() => of([])),
    syncStatus: jest.fn(() => of({ synced: 0, pending: 0, error: 0, semFoto: 0, running: false })),
    agentInfo: jest.fn(() => of({ agent_token: 't', download_url: null })),
    agentSaude: jest.fn(() => of(null)),
    health: jest.fn(() => of({ terminais: { total: 0, offline: [], semReporteRecente: [] }, agente: { online: true, lastSeenAt: null }, fantasmas: { ultimaVarreduraEm: null, terminaisVarridos: 0, terminaisComFalha: [], removidosHoje: 0, eventosHoje: [] } })),
    descobertos: jest.fn(() => of({ recebido_em: null, achados: [], avisos: [] })),
    procurarDescobertos: jest.fn(() => of({ ok: true })),
    souSindico: jest.fn(() => opts.sindico ?? true),
    nomeCondominio: jest.fn(() => 'Residencial Demo'),
    credencialDoTerminal: jest.fn(() => of(cred)),
    definirQrNoFacial: jest.fn((_id: number, v: any) => of({ ok: true, qr_no_facial: v })),
    modoVerificacao: jest.fn((_id: number, acao: string) =>
      of(opts.modo ?? { ok: true, porUsuario: false, aceitaSenhaCartao: acao === 'ajustar' }),
    ),
  };
  TestBed.configureTestingModule({
    imports: [TerminaisFaciaisPageComponent],
    providers: [
      { provide: TerminaisFaciaisApi, useValue: api },
      { provide: AreasSociaisApi, useValue: { listAreas: jest.fn(() => of([])) } },
      { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
    ],
  });
  const f = TestBed.createComponent(TerminaisFaciaisPageComponent);
  f.detectChanges();
  const el = f.nativeElement as HTMLElement;
  const bloco = (id: number) => el.querySelector(`[data-terminal="${id}"] [data-credencial-facial]`) as HTMLElement | null;
  const botao = (id: number, texto: string) =>
    Array.from(bloco(id)?.querySelectorAll('button') ?? []).find((b) => b.textContent?.trim() === texto) as HTMLButtonElement | undefined;
  return { f, el, api, bloco, botao };
}

describe('TerminaisFaciaisPageComponent — PIN e QR no facial', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    jest.restoreAllMocks();
  });

  it('mostra PIN (ID + senha) e QR (lê) do facial; botoeira não tem o bloco', () => {
    const { bloco } = build();
    const t = bloco(33)!.textContent!;
    expect(t).toContain('PIN no facial: ID + senha');
    expect(t).toContain('QR no facial: lê');
    expect(bloco(30)).toBeNull();
  });

  it('só PIN e não suportado têm o texto certo', () => {
    let r = build({ cred: { pin_no_facial: 'so_pin', qr_no_facial: 'nao_le', qr_forcado: null, conflitos: { total: 0, ids: [] } } });
    expect(r.bloco(33)!.textContent).toContain('PIN no facial: só o PIN');
    expect(r.bloco(33)!.textContent).toContain('QR no facial: não lê');
    TestBed.resetTestingModule();
    r = build({ cred: { pin_no_facial: 'nao_suportado', qr_no_facial: 'nao_le', qr_forcado: null, conflitos: { total: 0, ids: [] } } });
    expect(r.bloco(33)!.textContent).toContain('PIN no facial: não suportado');
  });

  it('operador que não é síndico não vê o bloco nem chama a API', () => {
    const { bloco, api } = build({ sindico: false });
    expect(bloco(33)).toBeNull();
    expect(api.credencialDoTerminal).not.toHaveBeenCalled();
  });

  it('alterna o QR: lê vira não lê (PATCH) e o texto acompanha', async () => {
    const { f, api, bloco, botao } = build();
    botao(33, 'Marcar como não lê')!.click();
    await esperar();
    f.detectChanges();
    expect(api.definirQrNoFacial).toHaveBeenCalledWith(33, 'nao_le');
    expect(bloco(33)!.textContent).toContain('QR no facial: não lê');
    botao(33, 'Marcar como lê')!.click();
    await esperar();
    expect(api.definirQrNoFacial).toHaveBeenLastCalledWith(33, 'le');
  });

  it('lista os conflitos só com IDs mascarados', () => {
    const { bloco } = build({
      cred: { pin_no_facial: 'id_e_senha', qr_no_facial: 'le', qr_forcado: null, conflitos: { total: 2, ids: ['****56', '****54'] } },
    });
    const t = bloco(33)!.textContent!;
    expect(t).toContain('2 PINs recusados');
    expect(t).toContain('****56');
    expect(t).toContain('****54');
  });

  it('C1: Agente Local sem credencial_facial — o bloco avisa para atualizar o agente', () => {
    const { bloco } = build({
      cred: {
        pin_no_facial: 'nao_suportado', qr_no_facial: 'nao_le', qr_forcado: null, conflitos: { total: 0, ids: [] },
        agente_credencial: false, aviso_agente: 'Atualize o Agente Local para usar PIN/QR no facial',
      },
    });
    const aviso = bloco(33)!.querySelector('[data-aviso-agente]');
    expect(aviso?.textContent?.trim()).toBe('Atualize o Agente Local para usar PIN/QR no facial');
  });

  it('C1: agente com a capacidade — sem aviso', () => {
    const { bloco } = build({
      cred: { pin_no_facial: 'id_e_senha', qr_no_facial: 'le', qr_forcado: null, conflitos: { total: 0, ids: [] }, agente_credencial: true, aviso_agente: null },
    });
    expect(bloco(33)!.querySelector('[data-aviso-agente]')).toBeNull();
  });

  it('sem conflitos: avisa que não há', () => {
    const { bloco } = build();
    expect(bloco(33)!.textContent).toContain('Sem conflitos de PIN');
  });

  it('modo do terminal: lê e, se não aceita senha/cartão, oferece o ajuste; depois do ajuste vira sim', async () => {
    const { f, api, bloco, botao } = build({ modo: { ok: true, porUsuario: false, aceitaSenhaCartao: false } });
    expect(botao(33, 'Ajustar o modo do terminal')).toBeUndefined();
    botao(33, 'Ler o modo do terminal')!.click();
    await esperar();
    f.detectChanges();
    expect(api.modoVerificacao).toHaveBeenCalledWith(33, 'ler');
    expect(bloco(33)!.textContent).toContain('Modo do terminal aceita senha/cartão: não');
    api.modoVerificacao.mockReturnValueOnce(of({ ok: true, porUsuario: false, aceitaSenhaCartao: true }));
    botao(33, 'Ajustar o modo do terminal')!.click();
    await esperar();
    f.detectChanges();
    expect(api.modoVerificacao).toHaveBeenLastCalledWith(33, 'ajustar');
    expect(bloco(33)!.textContent).toContain('Modo do terminal aceita senha/cartão: sim');
    expect(botao(33, 'Ajustar o modo do terminal')).toBeUndefined();
  });

  it('modo por usuário (Hikvision/Control iD): sim, sem botão de ajuste', async () => {
    const { f, bloco, botao } = build({ modo: { ok: true, porUsuario: true } });
    botao(33, 'Ler o modo do terminal')!.click();
    await esperar();
    f.detectChanges();
    expect(bloco(33)!.textContent).toContain('Modo do terminal aceita senha/cartão: sim');
    expect(botao(33, 'Ajustar o modo do terminal')).toBeUndefined();
  });
});
