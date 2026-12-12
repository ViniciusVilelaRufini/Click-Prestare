import { Test, TestingModule } from '@nestjs/testing';
import { VisitasService } from './visitas.service';
import { PessoasService } from '../pessoas/pessoas.service';
import { PrismaService } from '../prisma/prisma.service';

describe('VisitasService', () => {
  let service: VisitasService;
  let pessoasService: PessoasService;

  const mockPrisma = {
    visitas: {
      create: jest.fn(),
      findUnique: jest.fn().mockResolvedValue({ id: 100, id_condominio: 1 }),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    apartamentos: {
      findUnique: jest.fn().mockResolvedValue({ id: 101, id_condominio: 1 }),
    },
    vagas: {
      updateMany: jest.fn(),
    },
    // Unicidade de tag por variantes (assertTagNaoEmUso): sem conflito aqui.
    // A regra em si está em common/tag-em-uso.util.spec.ts.
    tags: { findFirst: jest.fn() },
    moradores: { findFirst: jest.fn() },
  };

  const mockPessoasService = {
    obterOuCriar: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        VisitasService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PessoasService, useValue: mockPessoasService },
      ],
    }).compile();

    service = module.get<VisitasService>(VisitasService);
    pessoasService = module.get<PessoasService>(PessoasService);
    jest.clearAllMocks();
  });

  it('deve criar uma visita vinculando à pessoa retornada pelo PessoasService', async () => {
    mockPessoasService.obterOuCriar.mockResolvedValue({ id: 50, nome: 'Visitante Teste' });
    mockPrisma.visitas.create.mockResolvedValue({
      id: 100,
      id_pessoa: 50,
      id_condominio: 1,
      id_apartamento: 101,
      codigo_acesso: '1234',
      liberado: 1,
    });

    const visita = await service.criarVisita({
      id_condominio: 1,
      id_apartamento: 101,
      pessoa: { nome: 'Visitante Teste', doc_identificacao: '11122233344' },
      codigo_acesso: '1234',
    });

    expect(mockPessoasService.obterOuCriar).toHaveBeenCalledWith(1, {
      nome: 'Visitante Teste',
      doc_identificacao: '11122233344',
    });
    expect(visita.id).toBe(100);
    expect(visita.id_pessoa).toBe(50);
    expect(mockPrisma.apartamentos.findUnique).toHaveBeenCalledWith({
      where: { id: 101 },
      select: { id: true, id_condominio: true },
    });
  });

  // Segurança 11/12 (A1): visita sem término nunca mais vale para sempre.
  describe('término padrão na criação', () => {
    const { intervaloHojeBrasilia } = require('../common/hora-brasilia.util');
    beforeEach(() => {
      mockPessoasService.obterOuCriar.mockResolvedValue({ id: 50, nome: 'V' });
      mockPrisma.visitas.create.mockResolvedValue({ id: 100 });
      (mockPrisma.visitas as any).findMany = jest.fn().mockResolvedValue([]);
    });
    const gravado = () => mockPrisma.visitas.create.mock.calls[0][0].data.data_hora_termino;

    const comRelogio = async (iso: string, fn: () => Promise<void>) => {
      jest.useFakeTimers({ now: new Date(iso), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'setInterval', 'queueMicrotask'] });
      try { await fn(); } finally { jest.useRealTimers(); }
    };
    it('visitante sem término: fim de hoje em Brasília (antes das 22:00)', async () => {
      await comRelogio('2026-12-11T18:00:00Z', async () => { // 15:00 em Brasília
        await service.criarVisita({ id_condominio: 1, id_apartamento: 101, pessoa: { nome: 'V' } });
        expect(gravado()).toEqual(intervaloHojeBrasilia(new Date()).fim);
      });
    });
    it('visitante sem término a partir das 22:00: vale até o fim do dia seguinte', async () => {
      await comRelogio('2026-12-12T01:30:00Z', async () => { // 22:30 de 11/12 em Brasília
        await service.criarVisita({ id_condominio: 1, id_apartamento: 101, pessoa: { nome: 'V' } });
        expect(gravado()).toEqual(intervaloHojeBrasilia(new Date(Date.now() + 86_400_000)).fim);
      });
    });
    it('prestador sem término: 365 dias (fim do dia)', async () => {
      await service.criarVisita({ id_condominio: 1, id_apartamento: 101, pessoa: { nome: 'V' }, is_prestador: 1 });
      expect(gravado()).toEqual(intervaloHojeBrasilia(new Date(Date.now() + 365 * 86_400_000)).fim);
    });
    it('término informado: mantido', async () => {
      const t = new Date(Date.now() + 3 * 86_400_000);
      await service.criarVisita({ id_condominio: 1, id_apartamento: 101, pessoa: { nome: 'V' }, data_hora_termino: t });
      expect(gravado()).toEqual(t);
    });
  });

  describe('tag_rfid normalizada no cadastro da visita', () => {
    const base = { id_condominio: 1, id_apartamento: 101, pessoa: { nome: 'Visitante Teste' } };
    beforeEach(() => {
      mockPessoasService.obterOuCriar.mockResolvedValue({ id: 50, nome: 'Visitante Teste' });
      mockPrisma.visitas.create.mockResolvedValue({ id: 100 });
    });
    const tagGravada = () => mockPrisma.visitas.create.mock.calls[0][0].data.tag_rfid;

    it('grava o código na forma canônica (maiúsculas, sem separador nem zeros à esquerda)', async () => {
      await service.criarVisita({ ...base, tag_rfid: ' 00bc-61:4e ' });
      expect(tagGravada()).toBe('BC614E');
    });

    it('Wiegand 26 com separador vira o decimal do valor', async () => {
      await service.criarVisita({ ...base, tag_rfid: '188,24910' });
      expect(tagGravada()).toBe('12345678');
    });

    it.each([[undefined], [null], [''], ['   ']])('sem tag (%p) grava null', async (tag) => {
      await service.criarVisita({ ...base, tag_rfid: tag as any });
      expect(tagGravada()).toBeNull();
    });

    it('código inválido é recusado com 400 antes de qualquer gravação', async () => {
      await expect(service.criarVisita({ ...base, tag_rfid: 'ABC#123' })).rejects.toThrow(
        /Código de tag inválido/,
      );
      expect(mockPessoasService.obterOuCriar).not.toHaveBeenCalled();
      expect(mockPrisma.visitas.create).not.toHaveBeenCalled();
    });

    it('código maior que a coluna (50) é recusado', async () => {
      await expect(service.criarVisita({ ...base, tag_rfid: 'A'.repeat(51) })).rejects.toThrow(
        /muito longo/,
      );
      expect(mockPrisma.visitas.create).not.toHaveBeenCalled();
    });
  });

  it('deve recusar criarVisita quando o apartamento pertence a outro condomínio (IDOR)', async () => {
    mockPrisma.apartamentos.findUnique.mockResolvedValueOnce({ id: 202, id_condominio: 2 });

    await expect(
      service.criarVisita({
        id_condominio: 1,
        id_apartamento: 202,
        pessoa: { nome: 'Visitante Teste' },
      }),
    ).rejects.toThrow('este apartamento pertence a outro condomínio');
    expect(mockPessoasService.obterOuCriar).not.toHaveBeenCalled();
    expect(mockPrisma.visitas.create).not.toHaveBeenCalled();
  });

  it('deve recusar criarVisita com 400 quando o apartamento não existe', async () => {
    mockPrisma.apartamentos.findUnique.mockResolvedValueOnce(null);

    await expect(
      service.criarVisita({
        id_condominio: 1,
        id_apartamento: 999,
        pessoa: { nome: 'Visitante Teste' },
      }),
    ).rejects.toThrow('Apartamento não encontrado');
    expect(mockPrisma.visitas.create).not.toHaveBeenCalled();
  });

  it('deve registrar entrada preenchendo data_entrada', async () => {
    mockPrisma.visitas.update.mockResolvedValue({
      id: 100,
      data_entrada: new Date(),
    });

    const res = await service.registrarEntrada(100, 1);
    expect(mockPrisma.visitas.update).toHaveBeenCalledWith({
      where: { id: 100 },
      data: { data_entrada: expect.any(Date) },
      include: expect.any(Object),
    });
  });

  it('deve registrar saída preenchendo data_saida e liberando vagas associadas', async () => {
    mockPrisma.visitas.update.mockResolvedValue({
      id: 100,
      data_saida: new Date(),
    });

    const res = await service.registrarSaida(100, 1);
    expect(mockPrisma.visitas.update).toHaveBeenCalledWith({
      where: { id: 100 },
      data: { data_saida: expect.any(Date) },
      include: expect.any(Object),
    });
    expect(mockPrisma.vagas.updateMany).toHaveBeenCalledWith({
      where: { id_visita: 100 },
      data: { ativo: 0 },
    });
  });

  it('deve recusar registrarEntrada com 404 quando a visita não existe', async () => {
    mockPrisma.visitas.findUnique.mockResolvedValueOnce(null);

    await expect(service.registrarEntrada(999, 1)).rejects.toThrow('Visita não encontrada.');
    expect(mockPrisma.visitas.update).not.toHaveBeenCalled();
  });

  it('deve recusar registrarEntrada com 403 quando a visita pertence a outro condomínio (IDOR)', async () => {
    mockPrisma.visitas.findUnique.mockResolvedValueOnce({ id: 100, id_condominio: 2 });

    await expect(service.registrarEntrada(100, 1)).rejects.toThrow(
      'esta visita pertence a outro condomínio',
    );
    expect(mockPrisma.visitas.update).not.toHaveBeenCalled();
  });

  it('deve recusar registrarSaida com 403 quando a visita pertence a outro condomínio (IDOR)', async () => {
    mockPrisma.visitas.findUnique.mockResolvedValueOnce({ id: 100, id_condominio: 2 });

    await expect(service.registrarSaida(100, 1)).rejects.toThrow(
      'esta visita pertence a outro condomínio',
    );
    expect(mockPrisma.visitas.update).not.toHaveBeenCalled();
  });

  it('deve listar pessoas com presença no local (entrada registrada e sem saída)', async () => {
    mockPrisma.visitas.findMany.mockResolvedValue([
      { id: 100, data_entrada: new Date(), data_saida: null },
    ]);

    const res = await service.listarPresenca(1);
    expect(mockPrisma.visitas.findMany).toHaveBeenCalledWith({
      where: {
        id_condominio: 1,
        data_entrada: { not: null },
        data_saida: null,
      },
      include: expect.any(Object),
      orderBy: { data_entrada: 'desc' },
    });
    expect(res).toHaveLength(1);
  });
});
