import { Logger } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { LinhaPlacar, PlacarService, TITULO_CORRECAO, calcularPlacar, normalizarDias } from './placar.service';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const MIN = 60_000;

let seq = 0;
const v = (codigo: string, titulo: string, estado: string) => ({ codigo, titulo, estado, texto: 'x' });
function linha(o: Partial<LinhaPlacar> & { vs?: any[]; cs?: any[] } = {}): LinhaPlacar {
  seq++;
  const { vs, cs, ...resto } = o;
  return {
    id: String(seq).padStart(32, '0'),
    id_condominio: 1,
    ficha: 'pessoa',
    alvo_tipo: 'morador',
    alvo_id: 10,
    verificacoes: JSON.stringify(vs ?? []),
    correcoes: JSON.stringify(cs ?? []),
    resolveu: null,
    origem: 'chat',
    id_ocorrencia: null,
    problemas: null,
    voltou_em: null,
    criada_em: new Date(AGORA.getTime() - seq * MIN),
    ...resto,
  };
}
const nomes = (cond: Record<number, string> = { 1: 'Boa Vista', 2: 'Jardins' }, ap: Record<number, { nome: string; idCondominio: number }> = {}) => ({
  condominios: new Map(Object.entries(cond).map(([k, n]) => [Number(k), n])),
  aparelhos: new Map(Object.entries(ap).map(([k, x]) => [Number(k), x])),
});

describe('calcularPlacar (R11)', () => {
  beforeEach(() => { seq = 0; jest.useFakeTimers({ now: AGORA }); });
  afterEach(() => jest.useRealTimers());

  it('sucesso, falha, sem retorno e taxa conforme as definições', () => {
    const p = calcularPlacar([
      linha({ resolveu: 1 }), linha({ resolveu: 1 }), linha({ resolveu: 1 }),
      linha({ resolveu: 0 }),
      linha({ resolveu: null }), linha({ resolveu: null }),
    ], nomes(), 30);
    const f = p.fichas.find((x) => x.ficha === 'pessoa')!;
    expect(f).toMatchObject({ execucoes: 6, sucesso: 3, falha: 1, semRetorno: 2, voltaram: 0, taxa: 0.75 });
    expect(p.definicoes.join(' ')).toMatch(/Sucesso/);
    expect(p.definicoes.join(' ')).toMatch(/Taxa de resolução/);
    expect(p.periodo).toMatchObject({ dias: 30, cortado: false });
  });

  it('taxa nula quando não há sucesso nem falha', () => {
    const p = calcularPlacar([linha()], nomes(), 30);
    expect(p.fichas[0].taxa).toBeNull();
  });

  it('voltou conta como falha mesmo com resolveu=1', () => {
    const p = calcularPlacar([linha({ resolveu: 1, voltou_em: new Date() }), linha({ resolveu: 1 })], nomes(), 30);
    expect(p.fichas[0]).toMatchObject({ sucesso: 1, falha: 1, voltaram: 1, taxa: 0.5 });
  });

  it('achado mais comum por código base (online:12 e online:15 → online), com o título sem o nome do aparelho', () => {
    const p = calcularPlacar([
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 12, problemas: 'online:12', vs: [v('online:12', 'Entrada: comunicação', 'problema')] }),
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 15, problemas: 'online:15,agente_versao', vs: [v('online:15', 'Garagem: comunicação', 'problema'), v('agente_versao', 'Versão do programa', 'problema')] }),
      linha({ ficha: 'aparelhos', alvo_tipo: 'portaria', alvo_id: null, problemas: 'agente', vs: [v('agente', 'Computador da portaria', 'problema')] }),
    ], nomes(), 30);
    const f = p.fichas.find((x) => x.ficha === 'aparelhos')!;
    expect(f.comProblema).toBe(3);
    expect(f.achadoMaisComum).toEqual({ codigo: 'online', titulo: 'comunicação', vezes: 2 });
  });

  it('nuncaEncontra só com 30 ou mais rodadas e zero problema/alerta', () => {
    const muitas = Array.from({ length: 30 }, () => linha({ vs: [v('idade', 'Idade', 'ok'), v('bloqueado', 'Bloqueio', 'nao_se_aplica')] }));
    const p = calcularPlacar([...muitas, linha({ vs: [v('foto', 'Foto', 'ok')] })], nomes(), 30);
    const f = p.fichas[0];
    expect(f.nuncaEncontra).toEqual([{ codigo: 'idade', titulo: 'Idade', rodou: 30 }]);
    // 29 rodadas não bastam; nao_se_aplica não conta como rodada.
    seq = 0;
    const p2 = calcularPlacar(Array.from({ length: 29 }, () => linha({ vs: [v('idade', 'Idade', 'ok')] })), nomes(), 30);
    expect(p2.fichas[0].nuncaEncontra).toEqual([]);
    seq = 0;
    const p3 = calcularPlacar([
      ...Array.from({ length: 30 }, () => linha({ vs: [v('idade', 'Idade', 'ok')] })),
      linha({ vs: [v('idade', 'Idade', 'alerta')] }),
    ], nomes(), 30);
    expect(p3.fichas[0].nuncaEncontra).toEqual([]);
  });

  it('maisFalhaAoRodar acima de 20%', () => {
    const p = calcularPlacar([
      ...Array.from({ length: 3 }, () => linha({ vs: [v('gravacao', 'Gravação no facial', 'nao_verificado'), v('foto', 'Foto', 'nao_verificado')] })),
      ...Array.from({ length: 7 }, () => linha({ vs: [v('gravacao', 'Gravação no facial', 'ok'), v('foto', 'Foto', 'ok')] })),
      ...Array.from({ length: 10 }, () => linha({ vs: [v('foto', 'Foto', 'ok')] })),
    ], nomes(), 30);
    expect(p.fichas[0].maisFalhaAoRodar).toEqual([{ codigo: 'gravacao', titulo: 'Gravação no facial', naoVerificadoPct: 30 }]);
  });

  it('correção: oferecida × aplicada × taxa, título genérico sem nome de pessoa', () => {
    const c = (codigo: string, titulo: string, estado: string) => ({ id: `x.${codigo}`, codigo, titulo, autonomia: 'sozinha', soSindico: false, estado });
    const p = calcularPlacar([
      linha({ resolveu: 1, cs: [c('regravar_rosto', 'Regravar o rosto', 'aplicada')] }),
      linha({ resolveu: 1, voltou_em: new Date(), cs: [c('regravar_rosto', 'Regravar o rosto', 'aplicada')] }),
      linha({ resolveu: 0, cs: [c('regravar_rosto', 'Regravar o rosto no facial', 'falhou')] }),
      linha({ cs: [c('regravar_rosto', 'Regravar o rosto', 'oferecida'), c('lembrar_biometria', 'Lembrar João da Silva de responder sobre a biometria no app', 'aplicada')] }),
    ], nomes(), 30);
    const r = p.correcoes.find((x) => x.codigo === 'regravar_rosto')!;
    expect(r).toMatchObject({ ficha: 'pessoa', oferecida: 4, aplicada: 2, falhou: 1, sucesso: 1, falha: 1, voltou: 1, taxa: 0.5 });
    // Título da correção: sempre o do catálogo fixo.
    expect(r.titulo).toBe(TITULO_CORRECAO.regravar_rosto);
    const l = p.correcoes.find((x) => x.codigo === 'lembrar_biometria')!;
    expect(l.titulo).not.toContain('João');
    expect(JSON.stringify(p)).not.toContain('João');
  });

  it('pedir_foto_app com nome no título gravado: o JSON do placar não leva o nome', () => {
    const c = (codigo: string, titulo: string) => ({ id: `x.${codigo}`, codigo, titulo, autonomia: 'confirmar', soSindico: false, estado: 'aplicada' });
    const p = calcularPlacar([
      linha({ cs: [c('pedir_foto_app', 'Pedir foto nova a Maria Aparecida pelo app')] }),
      linha({ cs: [c('codigo_novo_sem_catalogo', 'Fazer algo com Maria Aparecida')] }),
    ], nomes(), 30);
    expect(JSON.stringify(p)).not.toContain('Maria');
    expect(p.correcoes.find((x) => x.codigo === 'pedir_foto_app')!.titulo).toBe(TITULO_CORRECAO.pedir_foto_app);
    expect(p.correcoes.find((x) => x.codigo === 'codigo_novo_sem_catalogo')!.titulo).toBe('codigo_novo_sem_catalogo');
  });

  it('todo código de correção das fichas está no catálogo de títulos', () => {
    const dir = path.join(__dirname, 'fichas');
    const codigos = new Set<string>();
    for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.ts') && !n.endsWith('.spec.ts'))) {
      const linhas = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/);
      linhas.forEach((ln, i) => {
        const m = /codigo:\s*['`]([a-z_]+)/.exec(ln);
        if (!m) return;
        const janela = linhas.slice(i, i + 4).join(' ');
        if (/autonomia:\s*'/.test(janela) && !/estado:/.test(ln)) codigos.add(m[1]);
      });
    }
    expect(codigos.size).toBeGreaterThan(20);
    const faltam = [...codigos].filter((c) => !(c in TITULO_CORRECAO));
    expect(faltam).toEqual([]);
  });

  it('chamadosAutomaticos conta chamados distintos (a reverificação grava uma 2ª execução)', () => {
    const p = calcularPlacar([
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 12, origem: 'chamado', id_ocorrencia: 500 }),
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 12, origem: 'chamado', id_ocorrencia: 500 }),
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 12, origem: 'chamado', id_ocorrencia: 501 }),
    ], nomes({ 1: 'Boa Vista' }, { 12: { nome: 'Entrada', idCondominio: 1 } }), 30);
    expect(p.condominios[0].chamadosAutomaticos).toBe(2);
    expect(p.aparelhos[0].chamadosAutomaticos).toBe(2);
  });

  it('aparelhos agregados pelo id do código, com nome e condomínio; chamados automáticos por aparelho', () => {
    const p = calcularPlacar([
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 12, origem: 'chamado', id_ocorrencia: 500, problemas: 'online:12', vs: [v('online:12', 'Entrada: comunicação', 'problema')] }),
      linha({ ficha: 'aparelhos', alvo_tipo: 'portaria', alvo_id: null, origem: 'chat', problemas: 'online:12,online:13', vs: [v('online:12', 'Entrada: comunicação', 'problema'), v('online:13', 'Garagem: comunicação', 'problema')] }),
      linha({ ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 13, origem: 'chamado', id_ocorrencia: 501, problemas: 'agente', vs: [v('agente', 'Computador da portaria', 'problema')] }),
    ], nomes({ 1: 'Boa Vista' }, { 12: { nome: 'Entrada', idCondominio: 1 } }), 30);
    expect(p.aparelhos).toEqual([
      { id: 12, nome: 'Entrada', idCondominio: 1, condominio: 'Boa Vista', offline: 2, chamadosAutomaticos: 1 },
      { id: 13, nome: 'Aparelho 13', idCondominio: 1, condominio: 'Boa Vista', offline: 1, chamadosAutomaticos: 1 },
    ]);
    expect(p.condominios[0]).toMatchObject({ id: 1, nome: 'Boa Vista', execucoes: 3, comProblema: 3, chamadosAutomaticos: 2, achadoMaisComum: 'comunicação' });
    expect(p.origens).toEqual({ chat: 1, painel: 0, chamado: 2, outra: 0 });
  });

  it('linhas sem problemas (antigas) entram na contagem e não quebram', () => {
    const p = calcularPlacar([
      linha({ origem: null, problemas: null, vs: [v('foto', 'Foto', 'problema')] }),
      linha({ origem: null, problemas: null, verificacoes: 'lixo{', correcoes: 'lixo' } as any),
      linha({ origem: 'qualquer' as any }),
    ], nomes(), 30);
    expect(p.fichas[0]).toMatchObject({ execucoes: 3, comProblema: 1 });
    expect(p.fichas[0].achadoMaisComum).toEqual({ codigo: 'foto', titulo: 'Foto', vezes: 1 });
    expect(p.origens).toEqual({ chat: 0, painel: 0, chamado: 0, outra: 3 });
  });

  it('JSON do placar sem alvo_rotulo e sem achados (texto)', () => {
    const l: any = linha({ problemas: 'foto', vs: [v('foto', 'Foto', 'problema')] });
    l.alvo_rotulo = 'Maria Souza — 101';
    l.achados = JSON.stringify(['A foto de Maria Souza está escura.']);
    const json = JSON.stringify(calcularPlacar([l], nomes(), 30));
    expect(json).not.toContain('Maria');
    expect(json).not.toContain('alvo_rotulo');
    expect(json).not.toContain('achados');
  });

  it('normalizarDias: 7/30/90; o resto vira 30', () => {
    expect([7, 30, 90, '7', '90', 15, 'x', undefined, null].map((d) => normalizarDias(d as any))).toEqual([7, 30, 90, 7, 90, 30, 30, 30, 30]);
  });
});

describe('PlacarService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => { seq = 0; jest.useFakeTimers({ now: AGORA }); });
  afterEach(() => jest.useRealTimers());

  /** Prisma só de leitura: qualquer escrita falha o teste. */
  function montar(linhas: LinhaPlacar[]) {
    const proibido = (nome: string) => jest.fn(() => { throw new Error(`escrita proibida: ${nome}`); });
    const tabela = (dados: any[] = []) => ({
      findMany: jest.fn(async (a: any = {}) => dados.slice(a.skip ?? 0, (a.skip ?? 0) + (a.take ?? dados.length))),
      count: jest.fn(async () => dados.length),
      groupBy: jest.fn(async () => []),
      create: proibido('create'), createMany: proibido('createMany'), update: proibido('update'), updateMany: proibido('updateMany'),
      upsert: proibido('upsert'), delete: proibido('delete'), deleteMany: proibido('deleteMany'),
    });
    const prisma: any = {
      diagnostico_Execucoes: tabela(linhas),
      condominios: tabela([{ id: 1, nome: 'Boa Vista' }]),
      facial_Devices: tabela([{ id: 12, nome: 'Entrada', id_condominio: 1 }]),
      saude_Varreduras: tabela([{ parou: 'fim' }, { parou: 'fim' }, { parou: 'teto_dia' }, { parou: 'desligada' }]),
      $executeRaw: proibido('$executeRaw'), $executeRawUnsafe: proibido('$executeRawUnsafe'), $transaction: proibido('$transaction'),
    };
    const fotos: any = { usoPorDia: jest.fn(async () => [{ dia: '2026-12-15', origem: 'varredura', imagens: 120 }, { dia: '2026-12-16', origem: 'na_hora', imagens: 30 }]) };
    return { prisma, fotos, servico: new PlacarService(prisma, fotos) };
  }

  it('serviço só lê; custo com imagens × US$ 0,001 e as passadas da varredura', async () => {
    const { servico, prisma, fotos } = montar([linha({ resolveu: 1 })]);
    const p = await servico.calcular(30);
    expect(p.fichas[0].execucoes).toBe(1);
    expect(fotos.usoPorDia).toHaveBeenCalledWith(30);
    expect(p.custo).toMatchObject({ estimativaUsd: 0.15, varreduras: 4 });
    expect(p.custo.rekognition).toHaveLength(2);
    expect(prisma.diagnostico_Execucoes.findMany.mock.calls[0][0].where).toMatchObject({ criada_em: { gte: new Date(AGORA.getTime() - 30 * 86_400_000) } });
    expect(prisma.diagnostico_Execucoes.findMany.mock.calls[0][0].select.alvo_rotulo).toBeUndefined();
    expect(prisma.diagnostico_Execucoes.findMany.mock.calls[0][0].select.achados).toBeUndefined();
  });

  it('estimativaUsd soma as imagens de indexar, buscar e comparar a US$ 0,001', async () => {
    const { servico, fotos } = montar([linha({ resolveu: 1 })]);
    fotos.usoPorDia.mockResolvedValueOnce([
      { dia: '2026-12-17', origem: 'indexar', imagens: 200 },
      { dia: '2026-12-17', origem: 'buscar', imagens: 300 },
      { dia: '2026-12-17', origem: 'comparar', imagens: 50 },
      { dia: '2026-12-17', origem: 'varredura', imagens: 100 },
    ]);
    const p = await servico.calcular(30);
    expect(p.custo.estimativaUsd).toBe(0.65);
    expect(p.custo.rekognition).toEqual(
      expect.arrayContaining([
        { dia: '2026-12-17', origem: 'indexar', imagens: 200 },
        { dia: '2026-12-17', origem: 'buscar', imagens: 300 },
        { dia: '2026-12-17', origem: 'comparar', imagens: 50 },
      ]),
    );
  });

  it('passadas da varredura por motivo da parada (valores reais: fim, teto, tempo, teto_dia, desligada, erro)', async () => {
    const { servico } = montar([]);
    const p = await servico.calcular(7);
    expect(p.custo.varredurasPorParada).toEqual({ fim: 2, teto: 0, tempo: 0, teto_dia: 1, desligada: 1, erro: 0 });
  });

  it('filtro por condomínio vai no where das execuções e das varreduras', async () => {
    const { servico, prisma } = montar([]);
    await servico.calcular(90, 1);
    expect(prisma.diagnostico_Execucoes.findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 1 });
    expect(prisma.saude_Varreduras.findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 1 });
  });

  it('dias fora de 7/30/90 → 30', async () => {
    const { servico } = montar([]);
    expect((await servico.calcular(15 as any)).periodo.dias).toBe(30);
  });

  it('lê em páginas de 2.000; teto de 50.000 linhas marca cortado', async () => {
    const muitas = Array.from({ length: 50_001 }, (_, i) => ({ ...linha(), id: String(i) }));
    const { servico, prisma } = montar(muitas as any);
    const p = await servico.calcular(90);
    const chamadas = prisma.diagnostico_Execucoes.findMany.mock.calls;
    expect(chamadas[0][0].take).toBe(2000);
    expect(chamadas).toHaveLength(26);
    expect(chamadas[25][0].take).toBe(1);
    expect(p.periodo.cortado).toBe(true);
    expect(p.fichas[0].execucoes).toBe(50_000);
  });

  it('exatamente 50.000 linhas não marca cortado', async () => {
    const exatas = Array.from({ length: 50_000 }, (_, i) => ({ ...linha(), id: String(i) }));
    const { servico } = montar(exatas as any);
    const p = await servico.calcular(90);
    expect(p.periodo.cortado).toBe(false);
    expect(p.fichas[0].execucoes).toBe(50_000);
  });

  it('custo global sem filtro; com id_condominio omite rekognition e estimativaUsd e marca o escopo', async () => {
    const g = await montar([]).servico.calcular(30);
    expect(g.custo.escopo).toBe('global');
    expect(g.custo.rekognition).toHaveLength(2);
    expect(g.custo.estimativaUsd).toBe(0.15);
    const c = await montar([]).servico.calcular(30, 1);
    expect(c.custo.escopo).toBe('condominio');
    expect('rekognition' in c.custo).toBe(false);
    expect('estimativaUsd' in c.custo).toBe(false);
    expect(c.custo.varreduras).toBe(4);
  });

  it('abaixo do teto não marca cortado', async () => {
    const { servico } = montar(Array.from({ length: 2_500 }, () => linha()));
    const p = await servico.calcular(90);
    expect(p.periodo.cortado).toBe(false);
    expect(p.fichas[0].execucoes).toBe(2_500);
  });

  it('daOcorrencia devolve as execuções do chamado com verificações, achados e correções, sem alvo_rotulo', async () => {
    const l: any = linha({
      ficha: 'aparelhos', alvo_tipo: 'aparelho', alvo_id: 12, origem: 'chamado', id_ocorrencia: 500, resolveu: 1,
      vs: [v('online:12', 'Entrada: comunicação', 'problema')], cs: [{ id: 'x.atualizar_agente', codigo: 'atualizar_agente', titulo: 'Atualizar', autonomia: 'sozinha', soSindico: false, estado: 'aplicada' }],
    });
    l.achados = JSON.stringify(['Entrada está offline.']);
    l.duracao_ms = 40;
    const { servico, prisma } = montar([l]);
    const r = await servico.daOcorrencia(500);
    const a = prisma.diagnostico_Execucoes.findMany.mock.calls[0][0];
    expect(a.where).toEqual({ id_ocorrencia: 500 });
    expect(a.select.alvo_rotulo).toBeUndefined();
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      id: l.id, ficha: 'aparelhos', rotulo: '', achados: ['Entrada está offline.'], duracaoMs: 40,
      verificacoes: [{ codigo: 'online:12', titulo: 'Entrada: comunicação', estado: 'problema', texto: 'x' }],
      correcoes: [expect.objectContaining({ codigo: 'atualizar_agente', estado: 'aplicada' })],
    });
  });

  it('daOcorrencia com id inválido não consulta', async () => {
    const { servico, prisma } = montar([]);
    await expect(servico.daOcorrencia(0)).resolves.toEqual([]);
    expect(prisma.diagnostico_Execucoes.findMany).not.toHaveBeenCalled();
  });
});
