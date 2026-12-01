import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, ActivatedRoute } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { VisitantesPageComponent } from './visitantes-page.component';
import { VisitantesService, Pessoa } from './visitantes.service';
import { ConfirmService } from '../shared/confirm.service';
import { RealtimeService } from '../shared/realtime.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';

/**
 * Task 15 (varredura 30/11): o cadastro de visita mostrava só "CPF inválido", no rodapé da gaveta,
 * com nome e apto vazios; o apto era um <select> sem busca; "Rafael Costa - Teste" entrou duas vezes
 * sem aviso; e o Esc não fechava o drawer.
 */
describe('VisitantesPageComponent — validação, duplicado e Esc no cadastro', () => {
  let fixture: ComponentFixture<VisitantesPageComponent>;
  let service: any;
  let ask: jest.Mock;

  afterEach(() => TestBed.resetTestingModule());

  const existente = {
    id: 9, id_pessoa: 90, nome: 'Rafael Costa - Teste', doc_identificacao: null, foto_pessoa: null, foto_documento: null,
    is_visitante: 1, is_prestador: 0, face_id: null, face_sync_status: null, noLocal: false, temPinAtivo: false,
    statusLabel: 'Histórico', liberado: 0, totalVisitas: 1, visitasAnteriores: 0, apartamentosVisitados: [],
    id_apartamento: 106, apartamentoAtual: null, data_entrada: null, data_saida: null,
  } as unknown as Pessoa;

  let detalheMock: any = null;

  async function montar(lista: Pessoa[] = [], confirmaResposta = true) {
    service = {
      listarPessoas: jest.fn(() => of(lista)),
      create: jest.fn(() => of({ id: 1 })),
      novaVisitaPessoa: jest.fn(() => of({ ok: true })),
      detalhes: jest.fn(() => of(detalheMock)),
    };
    ask = jest.fn(() => Promise.resolve(confirmaResposta));
    TestBed.configureTestingModule({
      imports: [VisitantesPageComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: VisitantesService, useValue: service },
        { provide: ActivatedRoute, useValue: { data: of({}), queryParams: of({}) } },
        { provide: ConfirmService, useValue: { ask } },
        { provide: RealtimeService, useValue: { connect: () => null, disconnect: jest.fn() } },
        { provide: ApartamentosApi, useValue: { list: () => of([{ id: 106, bloco: 'A', apto: '106' }]) } },
      ],
    });
    fixture = TestBed.createComponent(VisitantesPageComponent);
    await fixture.whenStable();
    return fixture.componentInstance;
  }

  const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));

  describe('erros na ordem dos campos', () => {
    it('nome vazio + CPF inválido: acusa o NOME, destacado, com a mensagem junto do campo', async () => {
      const tela = await montar();
      tela.abrirNovo();
      fixture.changeDetectorRef.markForCheck();
      await fixture.whenStable();
      tela.novo.nome = '';
      tela.novo.doc_identificacao = '111.111.111-11';
      tela.salvar();
      expect(tela.erroCampo()?.campo).toBe('nome');
      await fixture.whenStable();
      const campo = fixture.nativeElement.querySelector('[data-campo="nome"]') as HTMLElement;
      expect(campo.getAttribute('aria-invalid')).toBe('true');
      expect(fixture.nativeElement.querySelector('[data-erro-campo="nome"]')?.textContent).toContain('Informe o nome');
    });

    it('com o nome, o seguinte é o apartamento; depois o CPF', async () => {
      const tela = await montar();
      tela.abrirNovo();
      tela.novo.nome = 'Fulano';
      tela.novo.doc_identificacao = '111.111.111-11';
      tela.salvar();
      expect(tela.erroCampo()?.campo).toBe('apto');
      tela.novo.id_apartamento = 106;
      tela.salvar();
      expect(tela.erroCampo()?.campo).toBe('doc');
      expect(service.create).not.toHaveBeenCalled();
    });

    it('cadastro válido não deixa erro de campo', async () => {
      const tela = await montar();
      tela.abrirNovo();
      tela.novo.nome = 'Fulano';
      tela.novo.id_apartamento = 106;
      tela.salvar();
      expect(tela.erroCampo()).toBeNull();
      expect(service.create).toHaveBeenCalled();
    });
  });

  describe('possível duplicado', () => {
    it('nome já cadastrado (sem acento/caixa) pergunta antes de criar', async () => {
      const tela = await montar([existente], true);
      tela.abrirNovo();
      tela.novo.nome = ' rafael  costa - TESTE ';
      tela.novo.id_apartamento = 106;
      tela.salvar();
      await fixture.whenStable();
      expect(ask).toHaveBeenCalledTimes(1);
      expect(ask.mock.calls[0][0].message).toBe('Já existe Rafael Costa - Teste cadastrado. Usar o cadastro existente?');
      expect(service.create).not.toHaveBeenCalled();
      // "Usar o cadastro existente" abre a Nova Visita dele, mantendo o apto escolhido.
      expect(tela.novaVisitaPara()?.id_pessoa).toBe(90);
      expect(tela.novo.id_apartamento).toBe(106);
    });

    it('"é outra pessoa": não cria na hora, mas o próximo Salvar cadastra sem perguntar de novo', async () => {
      const tela = await montar([existente], false);
      tela.abrirNovo();
      tela.novo.nome = 'Rafael Costa - Teste';
      tela.novo.id_apartamento = 106;
      tela.salvar();
      await fixture.whenStable();
      expect(service.create).not.toHaveBeenCalled();
      tela.salvar();
      expect(ask).toHaveBeenCalledTimes(1);
      expect(service.create).toHaveBeenCalled();
    });

    it('nome diferente não pergunta', async () => {
      const tela = await montar([existente]);
      tela.abrirNovo();
      tela.novo.nome = 'Outra Pessoa';
      tela.novo.id_apartamento = 106;
      tela.salvar();
      expect(ask).not.toHaveBeenCalled();
      expect(service.create).toHaveBeenCalled();
    });
  });

  describe('Esc', () => {
    it('fecha o drawer de cadastro', async () => {
      const tela = await montar();
      tela.abrirNovo();
      expect(tela.showForm).toBe(true);
      esc();
      expect(tela.showForm).toBe(false);
    });

    it('com a câmera aberta por cima, o 1º Esc fecha a câmera e o 2º o drawer', async () => {
      const tela = await montar();
      tela.abrirNovo();
      tela.activeCamera.set('pessoa');
      esc();
      expect(tela.activeCamera()).toBeNull();
      expect(tela.showForm).toBe(true);
      esc();
      expect(tela.showForm).toBe(false);
    });

    it('com a confirmação aberta, o Esc não fecha o drawer', async () => {
      const tela = await montar();
      (TestBed.inject(ConfirmService) as any).state = () => ({ title: 'x' });
      tela.abrirNovo();
      esc();
      expect(tela.showForm).toBe(true);
    });

    it('fecha o modal do PIN', async () => {
      const tela = await montar();
      tela.abrirValidador();
      esc();
      expect(tela.showValidationModal()).toBe(false);
    });
  });

  describe('status e selo do detalhe', () => {
    const base = {
      id: 31, id_pessoa: 310, nome: 'Marina Oliveira - Teste', doc_identificacao: null, foto_pessoa: null, foto_documento: null,
      is_visitante: 1, is_prestador: 0, face_id: null, face_sync_status: null, noLocal: false, temPinAtivo: true, codigo_acesso: '123456',
      statusLabel: 'Histórico', liberado: 1, totalVisitas: 3, visitasAnteriores: 2, apartamentosVisitados: [],
      id_apartamento: 106, apartamentoAtual: null, data_entrada: null, data_saida: null, dias_semana: 'seg,ter,qua,qui,sex',
      data_hora_inicio: '2026-11-20T10:00:00Z', data_hora_termino: '2026-11-26T20:39:00Z',
    } as unknown as Pessoa;

    it('recorrente com a visita vencida: "Janela encerrada" com o motivo e o selo "PIN expirado" (não "Ativo")', async () => {
      detalheMock = {
        visitante: { ...base, blocoAptoAtual: '106/A', condominio: null, criadoPor: null, tag_rfid: null, created_at: '2026-11-20T10:00:00Z' },
        stats: { totalEntradas: 1, totalSaidas: 1, totalNegados: 0, primeiraVisita: null, ultimaVisita: null, acessosFaciais: 0, acessosPin: 2, tempoMedioMs: null, permanenciaCount: 0, apartamentosVisitados: [] },
        timeline: [],
      };
      const tela = await montar([base]);
      const celula = fixture.nativeElement.querySelector('td[data-status-visita]') as HTMLElement;
      expect(celula.textContent).toContain('Janela encerrada');
      expect(celula.querySelector('[data-detalhe-status]')?.textContent).toContain('visita venceu em 26/11');
      tela.abrirDetalhes(tela.pessoas()[0]);
      await fixture.whenStable();
      const selo = fixture.nativeElement.querySelector('[data-selo-pin]') as HTMLElement;
      expect(selo.textContent).toContain('PIN expirado');
      expect(selo.textContent).not.toContain('Ativo');
    });

    it('recorrente que veio e saiu hoje mostra "Saiu hoje às HH:MM" ao lado de "Liberado"', async () => {
      const agora = Date.now();
      const saida = new Date(agora - 60_000).toISOString();
      const p = { ...base, data_entrada: new Date(agora - 3600_000).toISOString(), data_saida: saida,
        data_hora_inicio: new Date(agora - 48 * 3600_000).toISOString(), data_hora_termino: new Date(agora + 48 * 3600_000).toISOString() } as unknown as Pessoa;
      await montar([p]);
      const celula = fixture.nativeElement.querySelector('td[data-status-visita]') as HTMLElement;
      expect(celula.textContent).toContain('Liberado');
      expect(celula.querySelector('[data-detalhe-status]')?.textContent).toMatch(/Saiu hoje às \d{2}:\d{2}/);
    });

    it('a foto da linha usa o bloco em degradê dos Últimos eventos (.ps-ev-foto), clicável para ampliar', async () => {
      const tela = await montar([{ ...base, foto_pessoa: 'data:image/jpeg;base64,AAAA' } as unknown as Pessoa]);
      const td = fixture.nativeElement.querySelector('td.ps-foto-linha') as HTMLElement;
      expect(td).toBeTruthy();
      expect(fixture.nativeElement.querySelector('.ps-avatar, .ps-mor-foto')).toBeNull();
      const bloco = td.querySelector('.ps-ev-foto[role="button"]') as HTMLElement;
      expect(bloco.querySelector('img')).toBeTruthy();
      expect(bloco.querySelector('.ps-ev-ini')?.textContent?.trim()).toBe(base.nome.trim()[0].toUpperCase());
      const abrirDetalhes = jest.spyOn(tela, 'abrirDetalhes');
      bloco.click();
      expect(tela.fotoAmpliadaUrl()).toBe('data:image/jpeg;base64,AAAA');
      expect(abrirDetalhes).not.toHaveBeenCalled();
    });

    it('sem foto: bloco com a inicial (placeholder dos eventos) e o clique abre os detalhes', async () => {
      const tela = await montar([{ ...base, foto_pessoa: null } as unknown as Pessoa]);
      const td = fixture.nativeElement.querySelector('td.ps-foto-linha') as HTMLElement;
      const bloco = td.querySelector('.ps-ev-foto') as HTMLElement;
      expect(bloco.getAttribute('role')).toBeNull();
      expect(bloco.querySelector('img')).toBeNull();
      expect(bloco.querySelector('.ps-ev-ini')?.textContent?.trim()).toBe(base.nome.trim()[0].toUpperCase());
      const abrirDetalhes = jest.spyOn(tela, 'abrirDetalhes').mockImplementation(() => undefined);
      bloco.click();
      expect(abrirDetalhes).toHaveBeenCalled();
    });

    it('tom do degradê segue o status: bloqueado vermelho; inicial com reserva', async () => {
      const tela = await montar([]);
      expect(tela.tomPessoa({ ...base, bloqueado: 1 } as unknown as Pessoa)).toBe('var(--signal-danger)');
      expect(tela.inicial('  ana souza')).toBe('A');
      expect(tela.inicial('')).toBe('V');
    });
  });
});
