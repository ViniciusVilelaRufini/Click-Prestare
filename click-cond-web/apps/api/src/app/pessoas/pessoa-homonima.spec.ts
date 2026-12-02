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
  });
});
