import { espacoDoEvento, infoDoEvento, resolverInfoVisitantesPorIdAcessoFacial } from './acesso-facial-visitante-lookup.util';

/**
 * Acessos_Facial.id_pessoa guarda id de Pessoa OU de Visita, sem coluna dizendo qual. O resolvedor
 * buscava as duas tabelas só por id: com faixas de autoincrement sobrepostas, o evento do condomínio 1
 * ganhava foto/documento/unidade do visitante do condomínio 2.
 */
describe('resolverInfoVisitantesPorIdAcessoFacial — só o condomínio do evento', () => {
  const pessoas = [{ id: 2000005, id_condominio: 1, foto_pessoa: 'a.jpg', doc_identificacao: '52998224725', tipo_pessoa: 'visitante' }];
  const visitas = [{
    id: 2000005, id_condominio: 2, apartamento: { bloco: 'B', apto: '1' },
    pessoa: { foto_pessoa: 'b.jpg', doc_identificacao: '11144477735', tipo_pessoa: 'visitante' },
  }];
  const filtra = (linhas: any[]) =>
    jest.fn(async ({ where }: any) =>
      linhas.filter((l) => where.id.in.includes(l.id) && (where.id_condominio === undefined || l.id_condominio === where.id_condominio)),
    );

  it('id que colide entre Pessoa (cond. 1) e Visita (cond. 2) resolve para a Pessoa do condomínio 1', async () => {
    const prisma: any = { pessoas: { findMany: filtra(pessoas) }, visitas: { findMany: filtra(visitas) } };
    // Negado por anti-passback grava o id da Pessoa.
    const ev = { id_pessoa: 2000005, evento: 'negado', nome_pessoa: 'Ana (Bloqueado por Anti-passback)' };
    const res = await resolverInfoVisitantesPorIdAcessoFacial(prisma, [ev], 1);
    expect(infoDoEvento(res, ev)).toEqual(expect.objectContaining({ doc_identificacao: '52998224725', apartamento: null }));
    expect(prisma.pessoas.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [2000005] }, id_condominio: 1 } }));
  });
});

/**
 * Revisão da Task 20: com o mesmo número na Pessoa A e na Visita de B (mesmo condomínio), a Visita
 * "vencia" no mapa — o card da abertura do interfone de A mostrava foto, documento e apto de B.
 */
describe('resolverInfoVisitantesPorIdAcessoFacial — espaço do id pelo evento', () => {
  const pessoas = [{ id: 64, id_condominio: 1, foto_pessoa: 'ana.jpg', doc_identificacao: '52998224725', tipo_pessoa: 'visitante' }];
  const visitas = [{
    id: 64, id_condominio: 1, apartamento: { bloco: 'B', apto: '202' },
    pessoa: { foto_pessoa: 'bruno.jpg', doc_identificacao: '11144477735', tipo_pessoa: 'visitante' },
  }];
  const filtra = (linhas: any[]) =>
    jest.fn(async ({ where }: any) =>
      linhas.filter((l) => where.id.in.includes(l.id) && l.id_condominio === where.id_condominio),
    );
  const build = () => ({ pessoas: { findMany: filtra(pessoas) }, visitas: { findMany: filtra(visitas) } }) as any;

  it('colisão: acionado_auto da Pessoa 64 e Visita 64 de outra pessoa → foto/documento da Pessoa, sem apto de B', async () => {
    const ev = { id_pessoa: 64, evento: 'acionado_auto', nome_pessoa: 'Ana' };
    const prisma = build();
    const res = await resolverInfoVisitantesPorIdAcessoFacial(prisma, [ev], 1);
    const info = infoDoEvento(res, ev);
    expect(info?.foto_pessoa).toBe('ana.jpg');
    expect(info?.doc_identificacao).toBe('52998224725');
    expect(info?.apartamento).toBeNull();
    // Nenhum evento grava a Visita: a tabela de Visitas nem é consultada.
    expect(prisma.visitas.findMany).not.toHaveBeenCalled();
  });

  it('a passagem (entrada) grava a Visita: resolve pela Visita 64, nunca pela Pessoa 64', async () => {
    const ev = { id_pessoa: 64, evento: 'entrada', nome_pessoa: 'Bruno' };
    const prisma = build();
    const res = await resolverInfoVisitantesPorIdAcessoFacial(prisma, [ev], 1);
    expect(infoDoEvento(res, ev)).toEqual(expect.objectContaining({ foto_pessoa: 'bruno.jpg', apartamento: { bloco: 'B', apto: '202' } }));
    expect(prisma.pessoas.findMany).not.toHaveBeenCalled();
  });

  it('os dois no mesmo lote: cada evento recebe a info do próprio espaço', async () => {
    const abertura = { id_pessoa: 64, evento: 'acionado_auto', nome_pessoa: 'Ana' };
    const passagem = { id_pessoa: 64, evento: 'saida', nome_pessoa: 'Bruno' };
    const res = await resolverInfoVisitantesPorIdAcessoFacial(build(), [abertura, passagem], 1);
    expect(infoDoEvento(res, abertura)?.doc_identificacao).toBe('52998224725');
    expect(infoDoEvento(res, passagem)?.doc_identificacao).toBe('11144477735');
    expect(infoDoEvento(res, { id_pessoa: null, evento: 'negado', nome_pessoa: 'x' })).toBeUndefined();
  });
});

describe('espacoDoEvento — colunas tipadas primeiro (merge eventos-origem-pessoa 30/11)', () => {
  it('id_visita/id_pessoa_ref dizem o espaço, sem olhar o id_pessoa legado', () => {
    expect(espacoDoEvento({ id_pessoa: 64, evento: 'entrada', id_visita: 900, id_pessoa_ref: 64 })).toEqual({ espaco: 'visita', id: 900 });
    expect(espacoDoEvento({ id_pessoa: 900, evento: 'entrada', id_pessoa_ref: 64 })).toEqual({ espaco: 'pessoa', id: 64 });
  });

  it('evento tipado de morador/prestador não resolve como visitante', () => {
    expect(espacoDoEvento({ id_pessoa: 64, evento: 'entrada', id_morador: 64 })).toBeNull();
    expect(espacoDoEvento({ id_pessoa: 64, evento: 'acionado_auto', id_prestador: 3 })).toBeNull();
  });

  it('linha antiga (colunas NULL) segue o espaço do próprio evento', () => {
    expect(espacoDoEvento({ id_pessoa: 64, evento: 'entrada', id_visita: null, id_pessoa_ref: null })).toEqual({ espaco: 'visita', id: 64 });
    expect(espacoDoEvento({ id_pessoa: 64, evento: 'acionado_auto' })).toEqual({ espaco: 'pessoa', id: 64 });
  });
});
