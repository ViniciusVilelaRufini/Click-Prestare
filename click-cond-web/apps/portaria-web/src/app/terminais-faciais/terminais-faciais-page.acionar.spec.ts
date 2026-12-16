import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TerminaisFaciaisPageComponent } from './terminais-faciais-page.component';
import { TerminaisFaciaisApi } from './terminais-faciais.service';
import { AreasSociaisApi } from '../areas-sociais/areas-sociais.service';
import { ConfirmService } from '../shared/confirm.service';
import { executarComando } from '../ajuda/tela/comandos-tela';

/**
 * "Acionar Abertura" (POST devices/:id/trigger) aciona o relé da botoeira ou da catraca. A Prestare vendo a tela
 * do console nunca aciona: o botão é bloqueado (some do replay e recusa o comando clicar).
 */

const base = { sentido: 'auto', fabricante: 'intelbras', modelo: null, ip: '192.168.3.40', porta: 80, ativo: 1, token_entrega: null };
const BOTOEIRA = { ...base, id: 30, nome: 'Portão social', tipo: 'botoeira' } as any;
const CATRACA = { ...base, id: 31, nome: 'Catraca', tipo: 'catraca' } as any;

function build() {
  const api = {
    list: jest.fn(() => of([BOTOEIRA, CATRACA])),
    syncPessoas: jest.fn(() => of([])),
    syncStatus: jest.fn(() => of({ synced: 0, pending: 0, error: 0, semFoto: 0, running: false })),
    agentInfo: jest.fn(() => of({ agent_token: 't', download_url: null })),
    agentSaude: jest.fn(() => of(null)),
    health: jest.fn(() => of({ terminais: { total: 0, offline: [], semReporteRecente: [] }, agente: { online: true, lastSeenAt: null }, fantasmas: { ultimaVarreduraEm: null, terminaisVarridos: 0, terminaisComFalha: [], removidosHoje: 0, eventosHoje: [] } })),
    descobertos: jest.fn(() => of({ recebido_em: null, achados: [], avisos: [] })),
    procurarDescobertos: jest.fn(() => of({ ok: true })),
    souSindico: jest.fn(() => true),
    nomeCondominio: jest.fn(() => 'Residencial Demo'),
    trigger: jest.fn(() => of({ ok: true })),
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
  if (!el.isConnected) document.body.appendChild(el);
  const acionar = (id: number) =>
    Array.from(el.querySelector(`[data-terminal="${id}"]`)?.querySelectorAll('button') ?? []).find(
      (b) => b.textContent?.trim() === 'Acionar Abertura',
    ) as HTMLButtonElement | undefined;
  return { f, el, api, acionar };
}

describe('TerminaisFaciaisPageComponent — Acionar Abertura bloqueado para o suporte remoto', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.textContent = '';
  });

  it('botoeira e catraca: o botão fica em [data-tela-bloqueado] e o comando clicar é recusado (nada aciona)', () => {
    const { f, api, acionar } = build();
    for (const id of [30, 31]) {
      const b = acionar(id)!;
      expect(b).toBeTruthy();
      expect(b.closest('[data-tela-bloqueado]')).not.toBeNull();
      expect(executarComando('clicar', b, undefined)).toBe(false);
    }
    expect(api.trigger).not.toHaveBeenCalled();
    // O porteiro clicando de verdade continua acionando.
    acionar(30)!.click();
    expect(api.trigger).toHaveBeenCalledWith(30);
    f.componentInstance.ngOnDestroy();
  });
});
