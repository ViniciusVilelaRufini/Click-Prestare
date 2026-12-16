import { Logger } from '@nestjs/common';
import { BASE_SUPORTE } from './base';
import { ROTEIROS_SUPORTE } from './roteiros';
import { cortarEmPedacos, cosseno, SuporteIaRag, TAMANHO_PEDACO } from './suporte-ia.rag';

/** Embedding falso: uma dimensão por palavra-chave (presença), o suficiente para o cosseno escolher o tema. */
const CHAVES = ['pin', 'encomenda', 'interfone', 'agente', 'ocorrência', 'facial', 'notificação', 'prestador'];
const vetor = (t: string) => CHAVES.map((k) => (t.toLowerCase().includes(k) ? 1 : 0)).concat([0.01]);

function iaFalsa() {
  return {
    isConfigured: true,
    embedBatch: jest.fn(async (textos: string[]) => textos.map(vetor)),
    embedText: jest.fn(async (t: string) => vetor(t)),
    gerarComFerramentas: jest.fn(),
  };
}

describe('Base e RAG da IA de suporte', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('a base cobre as tarefas dos roteiros e os problemas comuns', () => {
    const tudo = BASE_SUPORTE.map((d) => d.texto).join('\n');
    for (const trecho of [
      'Cadastrar um visitante', 'Validar PIN', 'Receber encomenda', 'Entregador chegou', 'Registrar ocorrência',
      'Dar baixa', 'Cadastrar prestador', 'Facial não reconhece', 'Agente offline', 'Interfone não toca',
      'Console travado', 'PIN do visitante não funciona', 'não recebe a notificação', 'Falar com atendente',
    ]) {
      expect(tudo.toLowerCase()).toContain(trecho.toLowerCase());
    }
    expect(ROTEIROS_SUPORTE.length).toBeGreaterThanOrEqual(7);
  });

  it('a base não traz segredo nem infraestrutura', () => {
    const tudo = BASE_SUPORTE.map((d) => d.texto).join('\n');
    expect(tudo).not.toMatch(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/); // IP
    expect(tudo).not.toMatch(/senha\s*[:=]|token|amazonaws|rds\.|password/i);
  });

  it('pedaços de até ~800 caracteres, cada um com o título da seção', () => {
    const pedacos = cortarEmPedacos(BASE_SUPORTE);
    expect(pedacos.length).toBeGreaterThan(10);
    for (const p of pedacos) {
      const [cabecalho, ...resto] = p.split('\n');
      expect(cabecalho).toMatch(/ > /);
      expect(resto.join('\n').length).toBeLessThanOrEqual(TAMANHO_PEDACO);
    }
  });

  it('seção longa vira mais de um pedaço, todos com o cabeçalho', () => {
    const longo = ['# Doc', '## Seção', ...Array.from({ length: 30 }, (_, i) => `linha ${i} ${'x'.repeat(60)}`)].join('\n');
    const pedacos = cortarEmPedacos([{ id: 'x', texto: longo }], 800);
    expect(pedacos.length).toBeGreaterThan(1);
    for (const p of pedacos) expect(p.startsWith('Doc > Seção\n')).toBe(true);
  });

  it('cosseno', () => {
    expect(cosseno([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosseno([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosseno([], [])).toBe(0);
    expect(cosseno([1], [1, 2])).toBe(0);
  });

  it('busca devolve os trechos relevantes (top 5) e indexa só uma vez', async () => {
    const ia = iaFalsa();
    const rag = new SuporteIaRag(ia as any);
    const r = await rag.buscar('o pin do visitante não funciona');
    expect(r).toHaveLength(5);
    expect(r[0].toLowerCase()).toContain('pin');
    const r2 = await rag.buscar('chegou uma encomenda dos correios');
    expect(r2[0].toLowerCase()).toContain('encomenda');
    expect(ia.embedBatch).toHaveBeenCalledTimes(1);
  });

  it('falha ao indexar não lança e tenta de novo na próxima busca', async () => {
    const ia = iaFalsa();
    ia.embedBatch.mockRejectedValueOnce(new Error('bedrock fora'));
    const rag = new SuporteIaRag(ia as any);
    await expect(rag.buscar('pin')).resolves.toEqual([]);
    await expect(rag.buscar('pin')).resolves.toHaveLength(5);
    expect(ia.embedBatch).toHaveBeenCalledTimes(2);
  });

  it('pergunta vazia não chama o provedor', async () => {
    const ia = iaFalsa();
    const rag = new SuporteIaRag(ia as any);
    await expect(rag.buscar('   ')).resolves.toEqual([]);
    expect(ia.embedText).not.toHaveBeenCalled();
  });
});
