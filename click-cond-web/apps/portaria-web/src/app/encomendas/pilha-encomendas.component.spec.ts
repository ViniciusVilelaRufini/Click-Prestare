import { TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { of, throwError } from 'rxjs';
import { ServerClockService } from '../core/server-clock.service';
import { ConfirmService } from '../shared/confirm.service';
import { EncomendasApi } from './encomendas.service';
import { reduzirImagem } from './foto-encomenda';
import { PilhaEncomendasComponent, type ResultadoPilha } from './pilha-encomendas.component';

jest.mock('./foto-encomenda', () => ({ ...jest.requireActual('./foto-encomenda'), reduzirImagem: jest.fn() }));

const AGORA = new Date('2026-12-27T15:00:00Z');
const APTOS = [{ id: 1, bloco: 'A', apto: '101' }, { id: 2, bloco: 'B', apto: '202' }];
const pacote = (rastreio: string | null, apto: string | null, bloco: string | null = 'A') => ({
  leitura: { nome: 'Ana Souza', apto, bloco, transportadora: 'Shopee', codigo_rastreio: rastreio, descricao: 'Caixa média' },
  destinatario: apto ? { apto, bloco, nome: 'Ana Souza' } : null,
});
const gravada = (id: number, o: object = {}) => ({
  id, descricao: 'Caixa média', destinatario_apto: '101', destinatario_bloco: 'A', recebido_de: 'Shopee',
  recebido_em: AGORA.toISOString(), status: 'Aguardando', codigo_rastreio: 'BR1', ...o,
});

describe('PilhaEncomendasComponent', () => {
  let api: Record<'lerPilha' | 'create' | 'list', jest.Mock>;
  let confirm: { ask: jest.Mock };

  async function montar(pacotes: unknown[], existentes: unknown[] = []) {
    (reduzirImagem as jest.Mock).mockResolvedValue('data:image/jpeg;base64,QQ==');
    let id = 100;
    api = {
      lerPilha: jest.fn(() => of({ pacotes })),
      create: jest.fn(() => of(gravada(++id, { avisados: 1 }))),
      list: jest.fn(() => of([])),
    };
    confirm = { ask: jest.fn(async () => true) };
    TestBed.configureTestingModule({
      imports: [PilhaEncomendasComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: EncomendasApi, useValue: api },
        { provide: ConfirmService, useValue: confirm },
        { provide: ServerClockService, useValue: { agora: () => AGORA } },
      ],
    });
    const f = TestBed.createComponent(PilhaEncomendasComponent);
    f.componentRef.setInput('apartamentos', APTOS);
    f.componentRef.setInput('existentes', existentes);
    const fechadas: ResultadoPilha[] = [];
    f.componentInstance.fechada.subscribe((r) => fechadas.push(r));
    await f.whenStable();
    const foto = async () => {
      const campo = f.nativeElement.querySelector('input[type="file"]') as HTMLInputElement;
      Object.defineProperty(campo, 'files', { value: [new File(['x'], 'p.jpg')], configurable: true });
      campo.dispatchEvent(new Event('change'));
      for (let i = 0; i < 3; i++) await new Promise((r) => setTimeout(r, 0));
      await f.whenStable();
    };
    await foto();
    return { f, c: f.componentInstance, el: f.nativeElement as HTMLElement, fechadas, foto };
  }
  afterEach(() => TestBed.resetTestingModule());

  it('a foto vira lista para conferir e nada é registrado sozinho', async () => {
    const { c, el } = await montar([pacote('BR1', '101'), pacote('BR2', null)]);
    expect(el.querySelectorAll('[data-testid="pilha-item"]').length).toBe(2);
    expect(c.pacotes().map((p) => p.idApartamento)).toEqual([1, 0]);
    expect(el.textContent).toContain('2 pacotes lidos');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('bloco escrito de outro jeito no cadastro ainda acha a unidade', async () => {
    const { c } = await montar([{ ...pacote('BR1', '101'), destinatario: { apto: '101', bloco: 'Bloco A', nome: 'Ana' } }]);
    expect(c.pacotes()[0].idApartamento).toBe(1);
  });

  it('pacote sem unidade segura o lote inteiro; corrigido, registra todos sem a foto da pilha', async () => {
    const { c, fechadas } = await montar([pacote('BR1', '101'), pacote('BR2', null)]);
    await c.registrar();
    expect(api.create).not.toHaveBeenCalled();
    expect(c.pacotes()[1].erro).toBe('Escolha a unidade.');
    c.mudar(c.pacotes()[1].chave, { idApartamento: 2 });
    await c.registrar();
    expect(api.create.mock.calls.map(([d]) => d)).toEqual([
      { descricao: 'Caixa média', destinatario_apto: '101', destinatario_bloco: 'A', recebido_de: 'Shopee', codigo_rastreio: 'BR1' },
      { descricao: 'Caixa média', destinatario_apto: '202', destinatario_bloco: 'B', recebido_de: 'Shopee', codigo_rastreio: 'BR2' },
    ]);
    expect(fechadas).toEqual([{ registradas: 2, semAviso: 0 }]);
  });

  it('item removido não é registrado', async () => {
    const { c } = await montar([pacote('BR1', '101'), pacote('BR2', '202', 'B')]);
    c.remover(c.pacotes()[0].chave);
    await c.registrar();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.mock.calls[0][0].codigo_rastreio).toBe('BR2');
  });

  it('o que falhou fica na lista e a nova tentativa não repete o já registrado', async () => {
    const { c, fechadas } = await montar([pacote('BR1', '101'), pacote('BR2', '202', 'B')]);
    api.create
      .mockReturnValueOnce(of(gravada(101, { avisados: 0 })))
      .mockReturnValueOnce(throwError(() => ({ status: 400, error: { message: 'Unidade inválida' } })));
    await c.registrar();
    expect(c.pacotes().map((p) => [p.codigo_rastreio, p.erro])).toEqual([['BR2', 'Unidade inválida']]);
    expect(api.list).not.toHaveBeenCalled();
    await c.registrar();
    expect(api.create.mock.calls.map(([d]) => d.codigo_rastreio)).toEqual(['BR1', 'BR2', 'BR2']);
    expect(fechadas).toEqual([{ registradas: 2, semAviso: 1 }]);
  });

  it('sem resposta, mas gravada no servidor: conta como registrada e não envia de novo', async () => {
    const { c, fechadas } = await montar([pacote('BR1', '101')]);
    api.create.mockReturnValueOnce(throwError(() => ({ status: 0 })));
    api.list.mockReturnValueOnce(of([gravada(500)]));
    await c.registrar();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(fechadas).toEqual([{ registradas: 1, semAviso: 0 }]);
  });

  it('sem resposta e sem conferência: na nova tentativa confere antes de enviar', async () => {
    const { c, fechadas } = await montar([pacote('BR1', '101')]);
    api.create.mockReturnValueOnce(throwError(() => ({ status: 0 })));
    api.list.mockReturnValueOnce(throwError(() => ({ status: 0 }))).mockReturnValueOnce(of([gravada(500)]));
    await c.registrar();
    expect(c.pacotes()[0].incerto).toBe(true);
    c.mudar(c.pacotes()[0].chave, { descricao: 'Outra' });
    expect(c.pacotes()[0].descricao).toBe('Caixa média');
    await c.registrar();
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(fechadas.length).toBe(1);
  });

  it('encomenda igual que já existia antes do envio não vale como prova', async () => {
    const { c } = await montar([pacote(null, '101')], [gravada(50, { codigo_rastreio: null })]);
    api.create.mockReturnValueOnce(throwError(() => ({ status: 503 })));
    api.list.mockReturnValueOnce(of([gravada(50, { codigo_rastreio: null })]));
    await c.registrar();
    expect(c.pacotes()[0]).toMatchObject({ incerto: false, erro: 'Não foi registrada (falha no servidor). Tente de novo.' });
  });

  it('rastreio já aguardando retirada ou repetido na lista não é registrado', async () => {
    const { c, foto } = await montar([pacote('BR 1', '101')], [gravada(50)]);
    await c.registrar();
    expect(c.pacotes()[0].erro).toContain('já está registrado');
    expect(api.create).not.toHaveBeenCalled();
    await foto();
    expect(c.pacotes().length).toBe(1);
    expect(c.aviso()).toContain('1 já estava na lista');
  });

  it('fechar com pacotes pendentes pergunta antes', async () => {
    const { c, fechadas } = await montar([pacote('BR1', '101')]);
    confirm.ask.mockResolvedValueOnce(false);
    await c.fechar();
    expect(fechadas).toEqual([]);
    await c.fechar();
    expect(fechadas).toEqual([{ registradas: 0, semAviso: 0 }]);
  });
});
