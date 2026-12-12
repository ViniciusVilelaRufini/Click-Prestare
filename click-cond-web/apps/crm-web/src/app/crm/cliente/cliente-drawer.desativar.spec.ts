import { readFileSync } from 'fs';
import { join } from 'path';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { ClienteDrawerComponent } from './cliente-drawer.component';
import { CrmApi } from '../crm.service';
import { CrmStore } from '../crm.store';
import { ToastService } from '../../shared/toast.service';

/**
 * Decisão do dono (11/12): desativar tira todos os rostos e controles dos aparelhos do
 * condomínio. O diálogo diz isso com todas as letras e só desativa depois da confirmação
 * explícita (caixa marcada) e do motivo.
 */
describe('ClienteDrawerComponent — desativar condomínio', () => {
  const AVISO = 'Isto remove todos os rostos e controles dos aparelhos do condomínio. Os dados ficam guardados.';

  function montar() {
    const toast = { trigger: jest.fn() };
    const store = {
      clienteSelecionado: signal<any>({ id: 1, nome: 'Cond Teste', totalMoradores: 3, dispositivosFaciais: 2, ativo: 1 }),
      clientes: signal<any[]>([]),
      salvando: signal(false),
      abrirCliente: jest.fn(),
      fecharCliente: jest.fn(),
      desativarCondominio: jest.fn(),
    };
    TestBed.configureTestingModule({
      imports: [ClienteDrawerComponent],
      providers: [
        provideRouter([]),
        { provide: CrmApi, useValue: {} },
        { provide: CrmStore, useValue: store },
        { provide: ToastService, useValue: toast },
      ],
    });
    const fixture = TestBed.createComponent(ClienteDrawerComponent);
    return { fixture, comp: fixture.componentInstance, store, toast };
  }

  it('o diálogo mostra o aviso de que os rostos e controles saem dos aparelhos', () => {
    const { comp } = montar();
    expect(comp.avisoDesativacao).toBe(AVISO);
    // O drawer inteiro depende de muito estado do store; o template é conferido pelo arquivo.
    const html = readFileSync(join(__dirname, 'cliente-drawer.component.html'), 'utf8');
    const inicio = html.indexOf('Confirmação: desativar');
    const modal = html.slice(inicio, html.indexOf('</app-modal-shell>', inicio));
    expect(modal).toContain('{{ avisoDesativacao }}');
    expect(modal).toContain('confirmouRemocaoAparelhos');
    expect(modal).toContain('[disabled]="store.salvando() || !confirmouRemocaoAparelhos()"');
  });

  it('sem marcar a confirmação, não desativa', () => {
    const { comp, store, toast } = montar();
    comp.abrirDesativar();
    comp.motivoDesativacao = 'contrato encerrado';
    comp.confirmarDesativacao();
    expect(store.desativarCondominio).not.toHaveBeenCalled();
    expect(toast.trigger).toHaveBeenCalledWith(expect.stringContaining('Confirme'), 'error');
  });

  it('com a confirmação marcada e o motivo, desativa', () => {
    const { comp, store } = montar();
    comp.abrirDesativar();
    comp.motivoDesativacao = 'contrato encerrado';
    comp.confirmouRemocaoAparelhos.set(true);
    comp.confirmarDesativacao();
    expect(store.desativarCondominio).toHaveBeenCalledWith(1, 'Cond Teste', 'contrato encerrado');
  });

  it('reabrir o diálogo desmarca a confirmação', () => {
    const { comp } = montar();
    comp.abrirDesativar();
    comp.confirmouRemocaoAparelhos.set(true);
    comp.abrirDesativar();
    expect(comp.confirmouRemocaoAparelhos()).toBe(false);
  });
});
