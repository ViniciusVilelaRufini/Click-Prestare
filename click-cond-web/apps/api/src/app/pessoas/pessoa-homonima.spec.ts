import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { nomeComparavel, pessoaHomonimaNaUnidade } from './pessoa-homonima';

/**
 * Produção 02/12 (Erika Vilela, pessoas 2000022 e 2000032): o cadastro SEM documento criava uma
 * Pessoa nova a cada visita — a identidade só era achada pelo documento (ou face_id). Antes de criar,
 * procura a Pessoa sem documento do mesmo condomínio, com visita na mesma unidade e o mesmo nome
 * normalizado (sem acento, caixa e espaços extras). Mais de uma candidata: não escolhe.
 */
describe('pessoaHomonimaNaUnidade', () => {
  const base = () =>
    criarBancoFalso({
      pessoas: [
        { id: 1, id_condominio: 1, nome: 'Erika Vilela', doc_identificacao: null },
        { id: 2, id_condominio: 1, nome: 'Erika  Vilela', doc_identificacao: '12345678909' },
        { id: 3, id_condominio: 1, nome: 'Ana Souza', doc_identificacao: null },
        { id: 4, id_condominio: 2, nome: 'Erika Vilela', doc_identificacao: null },
        { id: 5, id_condominio: 1, nome: 'Bruno Lima', doc_identificacao: null },
      ],
      visitas: [
        { id: 10, id_pessoa: 1, id_condominio: 1, id_apartamento: 100 },
        { id: 11, id_pessoa: 2, id_condominio: 1, id_apartamento: 100 },
        { id: 12, id_pessoa: 3, id_condominio: 1, id_apartamento: 100 },
        { id: 13, id_pessoa: 4, id_condominio: 2, id_apartamento: 900 },
        { id: 14, id_pessoa: 5, id_condominio: 1, id_apartamento: 200 },
      ],
    });

  it('normaliza sem acento, caixa e espaços', () => {
    expect(nomeComparavel('  ÉRIKA   vilela ')).toBe('erika vilela');
    expect(nomeComparavel('')).toBe('');
  });

  it('acha a Pessoa sem documento da mesma unidade com o mesmo nome normalizado', async () => {
    const { prisma } = base();
    await expect(pessoaHomonimaNaUnidade(prisma, 1, 100, 'érika  VILELA')).resolves.toEqual({ pessoa: expect.objectContaining({ id: 1 }) });
  });

  it('Pessoa com documento, de outro condomínio ou só de outra unidade não conta', async () => {
    const { prisma } = base();
    // Bruno só visitou a 200.
    await expect(pessoaHomonimaNaUnidade(prisma, 1, 100, 'Bruno Lima')).resolves.toBeNull();
    // Nome diferente.
    await expect(pessoaHomonimaNaUnidade(prisma, 1, 100, 'Erika Vilela Souza')).resolves.toBeNull();
  });

  it('mais de uma candidata: devolve as ids, sem escolher', async () => {
    const { prisma } = base();
    await prisma.pessoas.create({ data: { id: 6, id_condominio: 1, nome: 'ERIKA VILELA', doc_identificacao: null } });
    await prisma.visitas.create({ data: { id: 15, id_pessoa: 6, id_condominio: 1, id_apartamento: 100 } });
    await expect(pessoaHomonimaNaUnidade(prisma, 1, 100, 'Erika Vilela')).resolves.toEqual({ varias: [1, 6] });
  });

  it('nome vazio: ninguém', async () => {
    const { prisma } = base();
    await expect(pessoaHomonimaNaUnidade(prisma, 1, 100, '  ')).resolves.toBeNull();
    await expect(pessoaHomonimaNaUnidade(prisma, 1, 100, '  ', { tolerancia: 'fala' })).resolves.toBeNull();
  });
});

/**
 * Análise de 10/12: com `tolerancia: 'fala'` (só o caminho da IA), sem nenhuma igual, a busca
 * tolerante do nome falado entre as mesmas candidatas. As Pessoas como estão em produção: 2000029
 * "Vinícius Vilela" e 2000022 "Erika Vilela", ambas sem documento e com visita na unidade.
 */
describe('pessoaHomonimaNaUnidade com tolerancia "fala" (análise de 10/12)', () => {
  const sem = (id: number, nome: string) => ({ id, id_condominio: 1, nome, doc_identificacao: null });
  const naUnidade = (pessoas: { id: number }[]) => pessoas.map((p, i) => ({ id: 100 + i, id_pessoa: p.id, id_condominio: 1, id_apartamento: 106 }));
  const producao = [sem(2000029, 'Vinícius Vilela'), sem(2000022, 'Erika Vilela')];
  const banco = (pessoas = producao) => criarBancoFalso({ pessoas, visitas: naUnidade(pessoas) }).prisma;
  const quem = async (nome: string, pessoas = producao, tolerancia: 'exata' | 'fala' = 'fala') => {
    const r = await pessoaHomonimaNaUnidade(banco(pessoas), 1, 106, nome, { tolerancia });
    if (!r) return 'Pessoa NOVA';
    return 'pessoa' in r ? `${r.pessoa.id}${r.vinculo ? ` (${r.vinculo})` : ''}` : `varias ${r.varias.join(',')}`;
  };

  it.each([
    // dito, antes (exata), depois (fala)
    ['Vinícius Vilela Ruffini', 'Pessoa NOVA', '2000029 (nome_tolerante:sobrenome-a-mais-no-fim)'],
    ['Nícius Vilela', 'Pessoa NOVA', '2000029 (nome_tolerante:inicio-cortado)'],
    ['Érica Vilela', 'Pessoa NOVA', '2000022 (nome_tolerante:homofono)'],
    ['Erika Vilela Rufini', 'Pessoa NOVA', '2000022 (nome_tolerante:sobrenome-a-mais-no-fim)'],
    ['Vinícius Vilela Rufino', 'Pessoa NOVA', 'Pessoa NOVA'], // "rufino" é prenome
    ['Mica Vilela', 'Pessoa NOVA', 'Pessoa NOVA'],
    ['Vinícius Ela', 'Pessoa NOVA', 'Pessoa NOVA'],
    ['Nisio Villela Ruffini', 'Pessoa NOVA', 'Pessoa NOVA'],
    ['Elika Vilela Rufini', 'Pessoa NOVA', 'Pessoa NOVA'],
    ['erika  VILELA', '2000022', '2000022'], // igual: a regra de sempre, sem a marca
  ])('%s: antes %s → depois %s', async (dito, antes, depois) => {
    await expect(quem(dito, producao, 'exata')).resolves.toBe(antes);
    await expect(quem(dito)).resolves.toBe(depois);
  });

  it('o caminho do nome digitado (padrão, visitas.service e cadastro na chamada) fica exato', async () => {
    await expect(pessoaHomonimaNaUnidade(banco(), 1, 106, 'Érica Vilela')).resolves.toBeNull();
    await expect(pessoaHomonimaNaUnidade(banco(), 1, 106, 'Nícius Vilela')).resolves.toBeNull();
  });

  it('nome composto não liga: "Maria Silva" × "Maria Clara Silva" / "Maria Silva Santos"', async () => {
    const compostos = [sem(5, 'Maria Clara Silva'), sem(6, 'Maria Silva Santos'), sem(7, 'Ana Paula Souza')];
    await expect(quem('Maria Silva', compostos)).resolves.toBe('Pessoa NOVA');
    await expect(quem('Ana Souza', compostos)).resolves.toBe('Pessoa NOVA');
    await expect(quem('Paula Souza', compostos)).resolves.toBe('Pessoa NOVA');
    await expect(quem('Maria Silva Santos', compostos)).resolves.toBe('6');
  });

  it('falsos positivos: Pessoa nova', async () => {
    const outras = [sem(1, 'Bruno Souza'), sem(2, 'Daniel Costa'), sem(3, 'Paulo Ferreira'), sem(4, 'Mário Santos')];
    for (const dito of ['Bruna Souza', 'Daniela Costa', 'Paulo Pereira', 'Paula Ferreira', 'Maria Santos']) {
      await expect(quem(dito, outras)).resolves.toBe('Pessoa NOVA');
    }
  });

  it('duas casando pela tolerante: `varias`, sem fundir', async () => {
    const duas = [sem(1, 'Erika Vilela'), sem(2, 'Erica Vilela')];
    // "Érika Vilela" é igual (normalizado) à 1: a exata decide.
    await expect(quem('Érika Vilela', duas)).resolves.toBe('1');
    await expect(quem('Herica Vilela', duas)).resolves.toBe('varias 1,2');
    // Revisão de 10/12: as só parecidas vêm marcadas (o log e a auditoria não dizem "mesmo nome").
    await expect(pessoaHomonimaNaUnidade(banco(duas), 1, 106, 'Herica Vilela', { tolerancia: 'fala' })).resolves.toEqual({
      varias: [1, 2],
      vinculo: 'nome_tolerante:homofono',
    });
    // As iguais seguem sem a marca.
    const iguais = [sem(1, 'Erika Vilela'), sem(2, 'ERIKA VILELA')];
    await expect(pessoaHomonimaNaUnidade(banco(iguais), 1, 106, 'Erika Vilela', { tolerancia: 'fala' })).resolves.toEqual({ varias: [1, 2] });
  });

  it('revisão de 10/12: a Pessoa BLOQUEADA nunca é candidata da tolerante (o bloqueio cuida dela)', async () => {
    const bloqueada = [{ ...sem(9, 'Vinícius Vilela'), bloqueado: 1 }];
    await expect(quem('Nícius Vilela', bloqueada)).resolves.toBe('Pessoa NOVA');
    // A bloqueada fora; a outra parecida, sozinha, é achada.
    const comOutra = [{ ...sem(9, 'Erika Vilela'), bloqueado: 1 }, sem(10, 'Erica Vilela Rufini')];
    await expect(quem('Herica Vilela', comOutra)).resolves.toBe('10 (nome_tolerante:homofono+sobrenome-a-mais-no-fim)');
  });
});
