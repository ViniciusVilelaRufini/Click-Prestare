import { BadRequestException } from '@nestjs/common';
import { EncomendasService } from './encomendas.service';
import { extrairPilha, INSTRUCAO_PILHA, MAX_PACOTES } from './ler-pilha';

const MORADORES = [
  { nome: 'Rafael Costa', apartamento: '106', bloco: 'A' },
  { nome: 'Ana Souza', apartamento: '201', bloco: 'B' },
];

describe('extrairPilha', () => {
  it('um item por etiqueta, cada um com o seu destinatário', () => {
    const r = extrairPilha('{"pacotes":[{"nome":"Rafael Costa","codigo_rastreio":"BR1"},{"nome":"Fulano","apto":"999"},{"nome":"Ana Souza"}]}', MORADORES);
    expect(r.map((p) => p.destinatario?.apto ?? null)).toEqual(['106', null, '201']);
    expect(r[1].leitura.nome).toBe('Fulano');
  });
  it('ignora item sem etiqueta, rastreio repetido e o que não é objeto', () => {
    const r = extrairPilha('```json\n[{"descricao":"Caixa"},{"nome":"Ana Souza","codigo_rastreio":"BR 1"},{"nome":"Ana Souza","codigo_rastreio":"br1"},null,"x",3]\n```', MORADORES);
    expect(r).toHaveLength(1);
  });
  it('dois pacotes da mesma pessoa sem rastreio continuam dois', () => {
    expect(extrairPilha('{"pacotes":[{"nome":"Ana Souza"},{"nome":"Ana Souza"}]}', MORADORES)).toHaveLength(2);
  });
  it('respeita o teto e devolve vazio quando não há JSON', () => {
    expect(extrairPilha(JSON.stringify({ pacotes: Array.from({ length: 40 }, () => ({ nome: 'Ana Souza' })) }), MORADORES)).toHaveLength(MAX_PACOTES);
    expect(extrairPilha('não sei', MORADORES)).toEqual([]);
  });
});

describe('EncomendasService.lerPilha', () => {
  const user: any = { sub: 1, id_condominio: 1 };
  const img = 'data:image/jpeg;base64,/9j/AAAA';
  const mk = (gerar: jest.Mock) =>
    new EncomendasService(
      { moradores: { findMany: jest.fn(async () => MORADORES) } } as any, {} as any, {} as any, {} as any,
      { assertCondominio: jest.fn(async () => undefined) } as any, { isConfigured: true, gerarComFerramentas: gerar } as any,
    );

  it('uma chamada à IA para a foto toda, com prazo', async () => {
    const gerar = jest.fn(async (..._a: any[]) => ({ texto: '{"pacotes":[{"nome":"Rafael Costa"},{"nome":"Ana Souza"}]}' }));
    expect((await mk(gerar).lerPilha(1, user, img)).pacotes).toHaveLength(2);
    expect(gerar).toHaveBeenCalledTimes(1);
    expect(gerar.mock.calls[0][2]).toBe(INSTRUCAO_PILHA);
    expect(gerar.mock.calls[0][3].signal).toBeInstanceOf(AbortSignal);
  });
  it('falha da IA -> lista vazia; imagem inválida -> 400', async () => {
    const svc = mk(jest.fn(async () => { throw new Error('x'); }));
    expect(await svc.lerPilha(1, user, img)).toEqual({ pacotes: [] });
    await expect(svc.lerPilha(1, user, 'lixo')).rejects.toBeInstanceOf(BadRequestException);
  });
});
