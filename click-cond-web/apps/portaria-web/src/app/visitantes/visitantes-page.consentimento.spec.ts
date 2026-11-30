import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { ConsentimentosApi } from '../core/consentimentos.service';

/**
 * A declaração de biometria vai no PRÓPRIO cadastro/edição: a API grava com o
 * id da Pessoa antes do sync. Antes a tela mandava um POST à parte com o id
 * da VISITA (`created.id`), depois do sync já ter corrido.
 */
describe('VisitantesPageComponent — consentimento no próprio cadastro', () => {
  let service: any;
  let consentimentos: any;

  function build(): VisitantesPageComponent {
    service = {
      listarPessoas: jest.fn(() => of([])),
      create: jest.fn(() => of({ id: 900, id_pessoa: 50, doc_identificacao: null })),
      atualizarPessoa: jest.fn(() => of({ ok: true, atualizados: 1 })),
    };
    consentimentos = { registrarTerceiro: jest.fn(() => of({ ok: true })), statusTerceiro: jest.fn(() => of({ declarado: false })) };
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: service },
        { provide: ConsentimentosApi, useValue: consentimentos },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    return TestBed.createComponent(VisitantesPageComponent).componentInstance;
  }

  it('cadastro novo com foto envia consentimento_biometria no corpo e não faz POST à parte', () => {
    const tela = build();
    tela.abrirNovo();
    tela.novo.nome = 'Ana';
    tela.novo.id_apartamento = 101;
    tela.novo.foto_pessoa = 'data:image/jpeg;base64,AAA';
    tela.novo.data_hora_termino = '2099-01-01T10:00';
    tela.consentimentoBiometria.set(true);
    tela.consentimentoTocado.set(true);
    tela.salvar();
    expect(service.create.mock.calls[0][0].consentimento_biometria).toBe(true);
    expect(consentimentos.registrarTerceiro).not.toHaveBeenCalled();
  });

  it('caixa não tocada: nada de consentimento no corpo', () => {
    const tela = build();
    tela.abrirNovo();
    tela.novo.nome = 'Ana';
    tela.novo.id_apartamento = 101;
    tela.novo.foto_pessoa = 'data:image/jpeg;base64,AAA';
    tela.novo.data_hora_termino = '2099-01-01T10:00';
    tela.salvar();
    expect(service.create.mock.calls[0][0]).not.toHaveProperty('consentimento_biometria');
  });

  it('edição envia a declaração junto com a Pessoa (id_pessoa)', () => {
    const tela = build();
    tela.abrirEditar({ id: 900, id_pessoa: 50, nome: 'Ana', foto_pessoa: 'http://x/f.jpg', apartamentosVisitados: [] } as unknown as Pessoa);
    tela.consentimentoBiometria.set(false);
    tela.consentimentoTocado.set(true);
    tela.salvar();
    const [id, dto] = service.atualizarPessoa.mock.calls[0];
    expect(id).toBe(50);
    expect(dto.consentimento_biometria).toBe(false);
    expect(consentimentos.registrarTerceiro).not.toHaveBeenCalled();
  });

  // Onda DADOS item 9: nome/documento parecido com o de um bloqueado — a API cadastra e avisa.
  it('aviso_bloqueio da API vira um aviso na tela', () => {
    const tela = build();
    const toast = (tela as any).toast;
    const spy = jest.spyOn(toast, 'warning').mockImplementation(() => undefined);
    service.create.mockReturnValueOnce(of({ id: 901, id_pessoa: 51, aviso_bloqueio: 'Atenção: pode estar bloqueada' }));
    tela.abrirNovo();
    tela.novo.nome = 'José Silva';
    tela.novo.id_apartamento = 101;
    tela.novo.data_hora_termino = '2099-01-01T10:00';
    tela.salvar();
    expect(spy).toHaveBeenCalledWith('Atenção: pode estar bloqueada');
  });
});
