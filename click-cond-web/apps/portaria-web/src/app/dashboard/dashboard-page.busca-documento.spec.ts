import { registerLocaleData } from '@angular/common';
import { signal, ɵfindLocaleData } from '@angular/core';
import { of } from 'rxjs';
import { DashboardPageComponent } from './dashboard-page.component';

// O template usa o DatePipe em 'pt'; o teste não carrega o app.config.
registerLocaleData(ɵfindLocaleData('en'), 'pt');

/**
 * Painel "Liberar visitante": a lista vem com o CPF mascarado, então quem
 * digita os 3 primeiros dígitos só acha a pessoa se o termo for ao servidor.
 */
describe('Dashboard — Liberar visitante acha por dígitos do documento', () => {
  it("'453' é procurado no servidor e a pessoa (com documento mascarado) aparece", () => {
    const tela = Object.create(DashboardPageComponent.prototype) as any;
    const bia = { id: 1, id_pessoa: 10, nome: 'Bia', doc_identificacao: '***.***.*88-52' };
    const service = { listarPessoas: jest.fn(() => of([bia])) };
    Object.assign(tela, {
      buscaPessoa: signal('453'),
      pessoasEncontradas: signal([]),
      carregandoPessoas: signal(false),
      erroLiberar: signal(null),
      visitantesService: service,
      network: { getFriendlyErrorMessage: (_e: any, p: string) => p },
    });
    tela.onPesquisarPessoa();
    expect(service.listarPessoas).toHaveBeenCalledWith('453');
    expect(tela.pessoasEncontradas()).toEqual([bia]);
    expect(tela.pessoasEncontradas()[0].doc_identificacao).not.toContain('45346648852');
  });
});

// A busca por dígitos do documento da gaveta "Dar baixa" (CPF mascarado na lista) passou para o
// componente do painel em modo baixa: na-portaria-expandida.baixa.spec.ts (15/12).
