import { BuscaAlvoService } from './busca-alvo.service';

type Linhas = Record<string, any[]>;
/** Prisma falso: aplica só id_condominio (como o where real faria); o resto do filtro fica no código. */
function montar(dados: Linhas) {
  const fake = (modelo: string) => ({
    findMany: jest.fn(async ({ where }: any) => (dados[modelo] ?? []).filter((r) => r.id_condominio === where.id_condominio)),
  });
  const prisma: any = {
    moradores: fake('moradores'), visitantes: fake('visitantes'), visitas: fake('visitas'),
    pessoas: fake('pessoas'), prestadores_servico: fake('prestadores_servico'), facial_Devices: fake('facial_Devices'),
  };
  return { svc: new BuscaAlvoService(prisma), prisma };
}

const mor = (id: number, nome: string, apto: string, cond = 1, bloco = 'A') => ({ id, nome, tipo: 'morador', bloco, apartamento: apto, id_condominio: cond });

describe('BuscaAlvoService', () => {
  const dados: Linhas = {
    moradores: [
      mor(1, 'Ana Souza', '204'), mor(2, 'Ana Lima', '101'), mor(3, 'Ana Maria', '305', 1, 'B'),
      mor(4, 'Ana Souza', '204', 2), mor(5, 'João Árvore', '12'),
    ],
    facial_Devices: [{ id: 9, nome: 'Facial Portão Social', id_condominio: 1 }],
    visitantes: [{ id: 7, nome: 'Carlos Entregador', codigo_acesso: '123456', liberado: 1, bloqueado: 0, data_hora_termino: null, id_condominio: 1, apartamento: { bloco: 'A', apto: '204' } }],
  };

  it('"Ana 204" acha só a Ana do 204', async () => {
    const r = await montar(dados).svc.buscar(1, 'Ana 204');
    expect(r).toEqual([{ tipo: 'morador', id: 1, rotulo: 'Ana Souza — morador, A 204' }]);
  });

  it('"Ana" com 3 Anas devolve 3 e nunca outro condomínio', async () => {
    const r = await montar(dados).svc.buscar(1, 'Ana');
    expect(r.map((c) => c.id).sort()).toEqual([1, 2, 3]);
    expect(r.find((c) => c.id === 4)).toBeUndefined();
  });

  it('acento e caixa: "joao arvore"', async () => {
    expect((await montar(dados).svc.buscar(1, 'JOAO ARVORE')).map((c) => c.id)).toEqual([5]);
  });

  it('unidade: "bloco a 204" e "a-204" casam; "b 204" não', async () => {
    const { svc } = montar(dados);
    expect((await svc.buscar(1, 'bloco a 204')).map((c) => c.id)).toContain(1);
    expect((await svc.buscar(1, 'a-204')).map((c) => c.id)).toContain(1);
    expect(await svc.buscar(1, 'b 204')).toEqual([]);
  });

  it('texto vazio → []', async () => {
    const { svc, prisma } = montar(dados);
    expect(await svc.buscar(1, '   ')).toEqual([]);
    expect(prisma.moradores.findMany).not.toHaveBeenCalled();
  });

  it('PIN de 6 dígitos casa a visita ativa', async () => {
    const r = await montar(dados).svc.buscar(1, '123456');
    expect(r).toEqual([{ tipo: 'visitante', id: 7, rotulo: 'Carlos Entregador — visitante, A 204' }]);
  });

  it('aparelho pelo nome e filtro de tipo', async () => {
    const { svc } = montar(dados);
    expect((await svc.buscar(1, 'portao')).map((c) => c.tipo)).toEqual(['aparelho']);
    expect(await svc.buscar(1, 'Ana', 'aparelho')).toEqual([]);
  });

  it('casamento exato primeiro e máximo de 5; consultas com take', async () => {
    const muitos = Array.from({ length: 8 }, (_, i) => mor(100 + i, `Ana Clara ${i}`, `${i}`));
    const { svc, prisma } = montar({ moradores: [...muitos, mor(1, 'Ana', '9')] });
    const r = await svc.buscar(1, 'Ana');
    expect(r).toHaveLength(5);
    expect(r[0].id).toBe(1);
    expect(prisma.moradores.findMany.mock.calls[0][0].take).toBeGreaterThan(0);
  });

  it('"Ana" casa por prefixo de palavra: "Ana Souza" e "Anabela", nunca "Mariana"', async () => {
    const { svc } = montar({ moradores: [mor(1, 'Ana Souza', '1'), mor(2, 'Anabela Reis', '2'), mor(3, 'Mariana Dias', '3'), mor(4, 'Luiza Ana', '4')] });
    const ids = (await svc.buscar(1, 'Ana')).map((c) => c.id).sort();
    expect(ids).toEqual([1, 2, 4]);
    // Mais de uma palavra: cada uma precisa começar alguma palavra do nome.
    expect((await svc.buscar(1, 'ana sou')).map((c) => c.id)).toEqual([1]);
    expect(await svc.buscar(1, 'riana')).toEqual([]);
  });

  describe('pessoas (Pessoas+Visitas)', () => {
    const pes: Linhas = {
      moradores: [mor(1, 'Vinícius Morador', '10')],
      pessoas: [{ id: 2000043, nome: 'Vinícius Vilela', id_condominio: 1 }],
    };
    it("tipo 'visitante' acha a pessoa, com rótulo visitante e tipo pessoa", async () => {
      const r = await montar(pes).svc.buscar(1, 'Vinícius Vilela', 'visitante');
      expect(r).toEqual([{ tipo: 'pessoa', id: 2000043, rotulo: 'Vinícius Vilela — visitante' }]);
    });
    it("visita de prestador rotula 'prestador' e tipo 'prestador' consulta pessoas", async () => {
      const r = await montar({ pessoas: [{ id: 5, nome: 'Paulo Eletricista', id_condominio: 1 }],
        visitas: [{ id_pessoa: 5, id_condominio: 1, is_prestador: 1, codigo_acesso: null, bloqueado: 0, data_hora_termino: null, pessoa: { id: 5, nome: 'Paulo Eletricista' }, apartamento: { bloco: 'A', apto: '3' } }] }).svc.buscar(1, 'Paulo', 'prestador');
      expect(r).toEqual([{ tipo: 'pessoa', id: 5, rotulo: 'Paulo Eletricista — prestador, A 3' }]);
    });
    it("tipo 'morador' não traz pessoas", async () => {
      const r = await montar(pes).svc.buscar(1, 'Vinícius', 'morador');
      expect(r.map((c) => c.tipo)).toEqual(['morador']);
    });
  });
});
