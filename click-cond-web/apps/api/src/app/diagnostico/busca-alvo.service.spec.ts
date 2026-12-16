import { BuscaAlvoService } from './busca-alvo.service';

type Linhas = Record<string, any[]>;
/** Prisma falso: aplica só id_condominio (como o where real faria); o resto do filtro fica no código. */
function montar(dados: Linhas) {
  const fake = (modelo: string) => ({
    findMany: jest.fn(async ({ where, orderBy, take }: any) => {
      let r = (dados[modelo] ?? []).filter((x) => x.id_condominio === where.id_condominio);
      // Só no que as encomendas precisam: status in, janela, ordem e teto (o resto do filtro fica no código).
      if (where.status?.in) r = r.filter((x) => where.status.in.includes(x.status));
      if (modelo === 'encomendas' && where.recebido_em?.gte) r = r.filter((x) => new Date(x.recebido_em) >= where.recebido_em.gte);
      if (orderBy?.recebido_em === 'desc') r = [...r].sort((a, b) => +new Date(b.recebido_em) - +new Date(a.recebido_em));
      return take ? r.slice(0, take) : r;
    }),
  });
  const prisma: any = {
    moradores: fake('moradores'), visitantes: fake('visitantes'), visitas: fake('visitas'),
    pessoas: fake('pessoas'), prestadores_servico: fake('prestadores_servico'), facial_Devices: fake('facial_Devices'),
    encomendas: fake('encomendas'), deliveryAtendimentos: fake('deliveryAtendimentos'), funcionarios_Portaria: fake('funcionarios_Portaria'),
    apartamentos: fake('apartamentos'), funcionarios: fake('funcionarios'),
  };
  return { svc: new BuscaAlvoService(prisma), prisma };
}

const mor = (id: number, nome: string, apto: string, cond = 1, bloco = 'A') => ({ id, nome, tipo: 'morador', bloco, apartamento: apto, id_condominio: cond });

const dataCurtaTeste = (d: Date) => `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;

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
  describe('encomenda, delivery e porteiro', () => {
    const dia = (d: number) => new Date(Date.now() - d * 86400000);
    const extra: Linhas = {
      encomendas: [
        { id: 11, descricao: 'Caixa Amazon grande', destinatario_apto: '106', destinatario_bloco: 'A', codigo_rastreio: 'BR123', status: 'Aguardando', recebido_em: new Date('2026-12-15T12:00:00'), id_condominio: 1 },
        { id: 12, descricao: 'Caixa velha', destinatario_apto: '106', destinatario_bloco: 'A', codigo_rastreio: null, status: 'Aguardando', recebido_em: dia(60), id_condominio: 1 },
        { id: 13, descricao: 'Caixa de outro condomínio', destinatario_apto: '106', destinatario_bloco: 'A', codigo_rastreio: null, status: 'Aguardando', recebido_em: dia(1), id_condominio: 2 },
      ],
      deliveryAtendimentos: [
        { id: 21, status: 'AGUARDANDO_AUTORIZACAO', estabelecimento: 'Pizzaria', created_at: dia(0), id_condominio: 1, apartamento: { bloco: 'A', apto: '106' }, entregador: { plataforma: 'iFood' } },
        { id: 22, status: 'CONCLUIDA', estabelecimento: 'Rappi Loja', created_at: dia(5), id_condominio: 1, apartamento: { bloco: 'A', apto: '106' }, entregador: { plataforma: 'Rappi' } },
      ],
      funcionarios_Portaria: [
        { id: 31, nome: 'Marcos Porteiro', login: 'marcos.p', ativo: 1, id_condominio: 1 },
        { id: 32, nome: 'Marcos Outro', login: 'marcos.o', ativo: 1, id_condominio: 2 },
      ],
    };
    it('encomenda pela unidade, só do condomínio; aberta antiga continua aparecendo', async () => {
      const r = await montar(extra).svc.buscar(1, 'A 106', 'encomenda');
      expect(r.map((c) => c.id)).toEqual([11, 12]);
      expect(r[0].rotulo).toBe('Encomenda — A 106, aguardando desde 15/12');
      expect(r.find((c) => c.id === 13)).toBeUndefined();
    });
    it('sem tipo, a palavra pacote/caixa/encomenda traz a encomenda; sem ela não', async () => {
      const { svc } = montar(extra);
      expect((await svc.buscar(1, 'pacote 106')).map((c) => c.tipo)).toContain('encomenda');
      expect((await svc.buscar(1, '106')).map((c) => c.tipo)).not.toContain('encomenda');
    });
    it('encomenda pela palavra da descrição ou do rastreio', async () => {
      const { svc } = montar(extra);
      expect((await svc.buscar(1, 'amazon', 'encomenda')).map((c) => c.id)).toEqual([11]);
      expect((await svc.buscar(1, 'br123', 'encomenda')).map((c) => c.id)).toEqual([11]);
    });
    it('delivery pela plataforma, até 2 dias', async () => {
      const { svc } = montar(extra);
      expect(await svc.buscar(1, 'ifood')).toEqual([{ tipo: 'delivery', id: 21, rotulo: 'Delivery iFood — A 106, aguardando autorização' }]);
      expect(await svc.buscar(1, 'rappi', 'delivery')).toEqual([]);
    });
    it('delivery pela unidade com a palavra delivery', async () => {
      expect((await montar(extra).svc.buscar(1, 'delivery A 106')).map((c) => c.id)).toEqual([21]);
    });
    it('frase natural: palavras de ligação não viram termo obrigatório', async () => {
      const { svc } = montar(extra);
      expect((await svc.buscar(1, 'encomenda do 106')).map((c) => c.id)).toEqual([11, 12]);
      expect((await svc.buscar(1, 'o porteiro Marcos não consegue entrar')).map((c) => c.id)).toEqual([31]);
      expect((await svc.buscar(1, 'senha do porteiro marcos')).map((c) => c.id)).toEqual([31]);
    });
    it('delivery em frase natural e plataforma', async () => {
      const { svc } = montar(extra);
      expect((await svc.buscar(1, 'o delivery do 106')).map((c) => c.id)).toEqual([21]);
      expect((await svc.buscar(1, 'entrega do 106', 'delivery')).map((c) => c.id)).toEqual([21]);
      expect((await svc.buscar(1, 'ifood do 106')).map((c) => c.id)).toEqual([21]);
      expect((await svc.buscar(1, 'rappi do 106')).map((c) => c.id)).toEqual([]);
    });
    it('artigo "a" não vira bloco; "bloco a 106" e "a106" continuam casando bloco A', async () => {
      const semA: Linhas = { encomendas: [{ id: 61, descricao: 'x', destinatario_apto: '106', destinatario_bloco: 'B', codigo_rastreio: null, status: 'Aguardando', recebido_em: dia(1), id_condominio: 1 }] };
      expect((await montar(semA).svc.buscar(1, 'a encomenda do 106')).map((c) => c.id)).toEqual([61]);
      expect((await montar(extra).svc.buscar(1, 'bloco a 106', 'encomenda')).map((c) => c.id)).toEqual([11, 12]);
      expect((await montar(semA).svc.buscar(1, 'bloco a 106', 'encomenda')).map((c) => c.id)).toEqual([]);
      expect((await montar(semA).svc.buscar(1, 'a106', 'encomenda')).map((c) => c.id)).toEqual([]);
      expect((await montar(semA).svc.buscar(1, 'b-106', 'encomenda')).map((c) => c.id)).toEqual([61]);
    });
    it('encomenda aberta de 45 dias aparece; retirada de 45 dias não', async () => {
      const d: Linhas = { encomendas: [
        { id: 71, descricao: 'x', destinatario_apto: '9', destinatario_bloco: null, codigo_rastreio: null, status: 'Aguardando', recebido_em: dia(45), id_condominio: 1 },
        { id: 72, descricao: 'x', destinatario_apto: '9', destinatario_bloco: null, codigo_rastreio: null, status: 'Retirada', recebido_em: dia(45), id_condominio: 1 },
      ] };
      expect((await montar(d).svc.buscar(1, 'encomenda 9')).map((c) => c.id)).toEqual([71]);
    });
    it('rótulo da encomenda não traz a descrição livre, mas a busca casa por ela', async () => {
      const { svc } = montar(extra);
      const r = await svc.buscar(1, 'amazon', 'encomenda');
      expect(r[0].rotulo).not.toMatch(/amazon/i);
    });
    it('consulta das abertas não leva a janela de 30 dias', async () => {
      const { svc, prisma } = montar(extra);
      await svc.buscar(1, 'A 106', 'encomenda');
      const abertas = prisma.encomendas.findMany.mock.calls.map((c: any) => c[0]).find((a: any) => a.where.status?.in);
      expect(abertas.where.recebido_em).toBeUndefined();
      expect(abertas.take).toBeGreaterThan(0);
    });
    it('porteiro pelo login, só do condomínio', async () => {
      const { svc } = montar(extra);
      expect(await svc.buscar(1, 'marcos.p', 'porteiro')).toEqual([{ tipo: 'porteiro', id: 31, rotulo: 'Marcos Porteiro — porteiro' }]);
      expect((await svc.buscar(1, 'marcos', 'porteiro')).map((c) => c.id)).toEqual([31]);
      expect((await svc.buscar(1, 'porteiro marcos')).map((c) => c.id)).toEqual([31]);
    });
    it('rótulo do porteiro não traz o login nem e-mail', async () => {
      const r = await montar({ funcionarios_Portaria: [{ id: 41, nome: 'Rita', login: 'rita@x.com', id_condominio: 1 }] }).svc.buscar(1, 'rita@x.com', 'porteiro');
      expect(r).toHaveLength(1);
      expect(r[0].rotulo).toBe('Rita — porteiro');
      expect(r[0].rotulo).not.toMatch(/@|rita@x/);
    });
    it('encomenda aberta de 25 dias aparece mesmo com 300 mais novas no condomínio', async () => {
      const novas = Array.from({ length: 300 }, (_, i) => ({ id: 1000 + i, descricao: 'Caixa nova', destinatario_apto: '106', destinatario_bloco: 'A', codigo_rastreio: null, status: 'Retirada', recebido_em: dia(1), retirado_em: dia(0), id_condominio: 1 }));
      const velha = { id: 999, descricao: 'Caixa parada', destinatario_apto: '106', destinatario_bloco: 'A', codigo_rastreio: null, status: 'Aguardando', recebido_em: dia(25), id_condominio: 1 };
      const r = await montar({ encomendas: [...novas, velha] }).svc.buscar(1, 'parada', 'encomenda');
      expect(r.map((c) => c.id)).toEqual([999]);
    });
    it('unidade vai para o where das encomendas', async () => {
      const { svc, prisma } = montar(extra);
      await svc.buscar(1, 'A 106', 'encomenda');
      expect(prisma.encomendas.findMany.mock.calls[0][0].where.destinatario_apto).toEqual({ contains: '106' });
    });
    it('rótulos: Esperando = a chegar; Retirada usa retirado_em; sem descrição', async () => {
      const r = await montar({ encomendas: [
        { id: 51, descricao: 'Mala', destinatario_apto: '9', destinatario_bloco: null, status: 'Esperando', recebido_em: new Date('2026-12-10T12:00:00'), id_condominio: 1 },
        { id: 52, descricao: 'Mala', destinatario_apto: '9', destinatario_bloco: null, status: 'Retirada', recebido_em: dia(10), retirado_em: new Date('2026-12-14T12:00:00'), id_condominio: 1 },
        { id: 53, descricao: 'X'.repeat(50), destinatario_apto: '9', destinatario_bloco: null, status: 'Aguardando', recebido_em: dia(3), id_condominio: 1 },
      ] }).svc.buscar(1, 'encomenda 9');
      const rot = (id: number) => r.find((c) => c.id === id)!.rotulo;
      expect(rot(51)).toBe('Encomenda — 9, a chegar, registrada em 10/12');
      expect(rot(52)).toBe('Encomenda — 9, retirada em 14/12');
      expect(rot(53)).toBe('Encomenda — 9, aguardando desde ' + dataCurtaTeste(dia(3)));
    });
    it('PIN de visita não liberada em Visitas também não casa', async () => {
      const r = await montar({ visitas: [{ id: 1, id_pessoa: 5, codigo_acesso: '654321', liberado: 0, bloqueado: 0, data_hora_termino: null, is_prestador: 0, id_condominio: 1, pessoa: { id: 5, nome: 'Zé' }, apartamento: null }] }).svc.buscar(1, '654321');
      expect(r).toEqual([]);
    });
    it('PIN de visita não liberada não casa', async () => {
      const r = await montar({ visitantes: [{ id: 8, nome: 'Pendente', codigo_acesso: '654321', liberado: 0, bloqueado: 0, data_hora_termino: null, id_condominio: 1, apartamento: null }] }).svc.buscar(1, '654321');
      expect(r).toEqual([]);
    });
  });
  describe('unidade e funcionário do app (entrega 3)', () => {
    const d: Linhas = {
      moradores: [mor(1, 'Ana Souza', '204'), mor(2, 'Bruno Dias', '106')],
      apartamentos: [
        { id: 50, bloco: 'A', apto: '106', id_condominio: 1 },
        { id: 51, bloco: 'B', apto: '106', id_condominio: 1 },
        { id: 52, bloco: 'A', apto: '1060', id_condominio: 1 },
        { id: 53, bloco: 'A', apto: '106', id_condominio: 2 },
      ],
      funcionarios: [
        { id: 70, nome: 'Carla Mendes', funcao: 'Zeladora', id_condominio: 1 },
        { id: 71, nome: 'Carla Outra', funcao: 'Faxineira', id_condominio: 2 },
        { id: 72, nome: 'Paulo Sem Função', funcao: null, id_condominio: 1 },
      ],
    };
    it('tipo unidade "A 106" acha só a unidade', async () => {
      const r = await montar(d).svc.buscar(1, 'A 106', 'unidade');
      expect(r).toEqual([{ tipo: 'unidade', id: 50, rotulo: 'Unidade A 106' }]);
    });
    it('tipo unidade ignora palavras e usa só bloco e apto', async () => {
      const r = await montar(d).svc.buscar(1, 'interfone do bloco b 106', 'unidade');
      expect(r).toEqual([{ tipo: 'unidade', id: 51, rotulo: 'Unidade B 106' }]);
    });
    it('"interfone do 106 não toca" sem tipo traz a unidade primeiro', async () => {
      const r = await montar(d).svc.buscar(1, 'interfone do 106 não toca');
      expect(r[0].tipo).toBe('unidade');
      expect(r.filter((c) => c.tipo === 'unidade').map((c) => c.id).sort()).toEqual([50, 51]);
      const r2 = await montar(d).svc.buscar(1, 'campainha do bloco A 106');
      expect(r2[0]).toEqual({ tipo: 'unidade', id: 50, rotulo: 'Unidade A 106' });
    });
    it('sem tipo e sem palavra de interfone, unidade não aparece', async () => {
      const r = await montar(d).svc.buscar(1, 'A 106');
      expect(r.map((c) => c.tipo)).not.toContain('unidade');
    });
    it('funcionario pelo nome', async () => {
      const { svc } = montar(d);
      expect(await svc.buscar(1, 'Carla', 'funcionario')).toEqual([{ tipo: 'funcionario', id: 70, rotulo: 'Carla Mendes — funcionário (Zeladora)' }]);
      expect(await svc.buscar(1, 'paulo', 'funcionario')).toEqual([{ tipo: 'funcionario', id: 72, rotulo: 'Paulo Sem Função — funcionário' }]);
      // Sem tipo, na busca por nome, depois de morador.
      const r = await montar({ ...d, moradores: [mor(3, 'Carla Dias', '9')] }).svc.buscar(1, 'Carla');
      expect(r.map((c) => c.tipo)).toEqual(['morador', 'funcionario']);
    });
    it('unidade e funcionário de outro condomínio nunca aparecem', async () => {
      const { svc } = montar(d);
      expect((await svc.buscar(2, 'A 106', 'unidade')).map((c) => c.id)).toEqual([53]);
      expect((await svc.buscar(1, 'A 106', 'unidade')).map((c) => c.id)).not.toContain(53);
      expect((await svc.buscar(1, 'Carla')).map((c) => c.id)).not.toContain(71);
      expect(await svc.buscar(3, 'A 106', 'unidade')).toEqual([]);
    });
    it('"Ana 204" continua achando só a Ana', async () => {
      const r = await montar(d).svc.buscar(1, 'Ana 204');
      expect(r).toEqual([{ tipo: 'morador', id: 1, rotulo: 'Ana Souza — morador, A 204' }]);
    });
  });
});
