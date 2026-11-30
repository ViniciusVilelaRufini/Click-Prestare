import { TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';
import { API_BASE } from '../shared/api.config';

/**
 * Varredura 30/11: a lista de pessoas vem com o documento mascarado da API. O
 * olho pede o valor cheio à rota auditada; editar não reenvia a máscara.
 */
describe('VisitantesService.revelarDocumento', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('busca o documento na rota auditada da pessoa', () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 3 }) } },
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    let r: any;
    TestBed.inject(VisitantesService).revelarDocumento(2000010).subscribe((v) => (r = v));
    const req = http.expectOne(`${API_BASE}/condominios/3/visitantes/pessoas/2000010/documento`);
    expect(req.request.method).toBe('GET');
    req.flush({ documento: '45346648852' });
    expect(r).toEqual({ documento: '45346648852' });
    http.verify();
  });
});

describe('VisitantesPageComponent — documento mascarado', () => {
  let service: any;
  afterEach(() => TestBed.resetTestingModule());

  function build(): VisitantesPageComponent {
    service = {
      listarPessoas: jest.fn(() => of([])),
      atualizarPessoa: jest.fn(() => of({ ok: true, atualizados: 1 })),
      revelarDocumento: jest.fn(() => of({ documento: '45346648852' })),
    };
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: service },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
      ],
    });
    return TestBed.createComponent(VisitantesPageComponent).componentInstance;
  }

  const pessoa = {
    id: 1000010,
    id_pessoa: 2000010,
    nome: 'Bia',
    doc_identificacao: '***.***.*88-52',
    is_prestador: 0,
    is_visitante: 1,
    bloqueado: 0,
    foto_pessoa: null,
    foto_documento: null,
    apartamentosVisitados: [],
  } as unknown as Pessoa;
  const evento = { stopPropagation: jest.fn() } as any;

  it('o olho pede o documento pela chave da pessoa e o segundo clique esconde', () => {
    const tela = build();
    tela.toggleDoc(tela.chavePessoa(pessoa), evento);
    expect(service.revelarDocumento).toHaveBeenCalledWith(2000010);
    expect(tela.docsRevelados().get(2000010)).toBe('45346648852');
    tela.toggleDoc(2000010, evento);
    expect(tela.docsRevelados().has(2000010)).toBe(false);
    expect(service.revelarDocumento).toHaveBeenCalledTimes(1);
  });

  it('editar só o nome não reenvia o documento mascarado', () => {
    const tela = build();
    tela.abrirEditar(pessoa);
    tela.novo.nome = 'Bia Nova';
    tela.salvar();
    const [, dto] = service.atualizarPessoa.mock.calls[0];
    expect(dto.doc_identificacao).toBeUndefined();
  });

  it('documento digitado na edição vai', () => {
    const tela = build();
    tela.abrirEditar(pessoa);
    tela.novo.doc_identificacao = '453.466.488-52';
    tela.salvar();
    expect(service.atualizarPessoa.mock.calls[0][1].doc_identificacao).toBe('453.466.488-52');
  });

  describe('W8: copiar documento', () => {
    let writeText: jest.Mock;
    beforeEach(() => {
      writeText = jest.fn(() => Promise.resolve());
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    });

    it('ainda oculto: revela pela rota auditada e copia o valor cheio (nunca a máscara)', () => {
      const tela = build();
      tela.copiarDocumento(2000010, evento);
      expect(service.revelarDocumento).toHaveBeenCalledWith(2000010);
      expect(writeText).toHaveBeenCalledWith('45346648852');
      expect(tela.docsRevelados().get(2000010)).toBe('45346648852');
    });

    it('já revelado: copia sem pedir de novo', () => {
      const tela = build();
      tela.toggleDoc(2000010, evento);
      tela.copiarDocumento(2000010, evento);
      expect(service.revelarDocumento).toHaveBeenCalledTimes(1);
      expect(writeText).toHaveBeenCalledWith('45346648852');
    });

    it('sem documento cadastrado: não copia nem diz "copiado"', () => {
      const tela = build();
      service.revelarDocumento.mockReturnValueOnce(of({ documento: null }));
      tela.copiarDocumento(2000010, evento);
      expect(writeText).not.toHaveBeenCalled();
    });
  });

  it('o olho do modal de detalhes pede pela Pessoa (id_pessoa), não pela visita', () => {
    const tela = build();
    tela.toggleDoc(tela.chaveDetalhe({ id: 1000010, id_pessoa: 2000010 }), evento);
    expect(service.revelarDocumento).toHaveBeenCalledWith(2000010);
    // Legado: sem id_pessoa a chave é o id do registro (Visitantes.id).
    expect(tela.chaveDetalhe({ id: 77 })).toBe(77);
  });
});
