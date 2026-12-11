import { criarBancoFalso } from '../interfone/banco-falso.spec';
import { ResponsaveisService } from './responsaveis.service';

const ATOR = { nome: 'Síndica Ana', autor_id: 50, autor_tipo: 'user' };
const item = (extra: object = {}) => ({
  id_user: 60, papel: 'zelador', ordem: 0, emergencia: true, condominio: true, sem_resposta: false,
  alarmes: true, dias: '0123456', hora_inicio: null, hora_fim: null, ativo: true, ...extra,
});

function montar(linhas: object[] = []) {
  const { prisma, tabelas } = criarBancoFalso({
    users: [
      { id: 50, name: 'Síndica Ana', is_sindico: 1 },
      { id: 60, name: 'Zelador Caio' },
      { id: 70, name: 'Morador Bia' },
      { id: 80, name: 'De outro condomínio' },
      { id: 90, name: 'Ex-síndico', is_sindico: 0 },
    ],
    sindicos_Condominios: [
      { id: 1, id_user: 50, id_condominio: 1 },
      { id: 2, id_user: 90, id_condominio: 1 },
    ],
    funcionarios: [{ id: 1, id_user: 60, id_condominio: 1, nome: 'Caio Zelador' }],
    condominios: [{ id: 1 }, { id: 2 }],
    apartamentos: [
      { id: 10, id_condominio: 1, bloco: 'A', apto: '12' },
      { id: 11, id_condominio: 1, bloco: null, apto: '3' },
      { id: 20, id_condominio: 2, bloco: null, apto: '9' },
    ],
    apartamentos_Users: [
      { id: 1, id_apto: 10, id_user: 70 },
      { id: 2, id_apto: 11, id_user: 50 }, // síndica também mora: não repete
      { id: 3, id_apto: 20, id_user: 80 },
    ],
    portaria_Responsaveis: linhas,
  });
  const auditoria = { registrar: jest.fn(async () => undefined) };
  return { svc: new ResponsaveisService(prisma as any, auditoria as any), auditoria, tabelas };
}

describe('ResponsaveisService (configuração)', () => {
  it('listar sem linhas usa o padrão dos síndicos', async () => {
    const r = await montar().svc.listar(1);
    expect(r.usando_padrao).toBe(true);
    expect(r.itens).toEqual([]);
    expect(r.padrao[0]).toMatchObject({ idUser: 50, papel: 'sindico' });
  });

  it('salvar grava, audita com a ação nova e listar devolve nomes', async () => {
    const m = montar();
    const r = await m.svc.salvar(1, [item(), item({ id_user: 70, papel: 'outro', ordem: 1 })], ATOR);
    expect(r.usando_padrao).toBe(false);
    expect(r.itens.map((i) => i.nome)).toEqual(['Zelador Caio', 'Morador Bia']);
    expect(r.itens[0]).toMatchObject({ emergencia: true, sem_resposta: false, ativo: true });
    expect(m.auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({
        acao: 'INTERFONE_RESPONSAVEIS_ALTERADOS',
        modulo: 'interfone',
        id_condominio: 1,
        descricao: 'Responsáveis de plantão alterados (2)',
      }),
    );
  });

  it('id_user de outro condomínio é recusado (a mensagem diz quem) e nada é gravado', async () => {
    const m = montar();
    await expect(m.svc.salvar(1, [item(), item({ id_user: 80, ordem: 1 })], ATOR)).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({
        motivo: 'responsavel_fora_do_condominio',
        message: expect.stringContaining('De outro condomínio (#80)'),
        id_users: [80],
      }),
    });
    expect((await m.svc.listar(1)).usando_padrao).toBe(true);
    expect(m.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('corpo inválido → 400 responsaveis_invalidos', async () => {
    await expect(montar().svc.salvar(1, 'x', ATOR)).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({ motivo: 'responsaveis_invalidos' }),
    });
  });

  it('salvar lista vazia volta ao padrão', async () => {
    const m = montar();
    await m.svc.salvar(1, [item()], ATOR);
    const r = await m.svc.salvar(1, [], ATOR);
    expect(r.usando_padrao).toBe(true);
  });

  it('listar marca quem perdeu o vínculo depois de salvo (sem_vinculo)', async () => {
    const m = montar();
    await m.svc.salvar(1, [item(), item({ id_user: 70, papel: 'outro', ordem: 1 })], ATOR);
    m.tabelas['apartamentos_Users'].splice(0, 1); // a Bia se mudou
    const r = await m.svc.listar(1);
    expect(r.itens.map((i) => [i.id_user, i.sem_vinculo])).toEqual([[60, false], [70, true]]);
  });

  it('ex-síndico (is_sindico 0) não aparece como candidato nem no padrão', async () => {
    const m = montar();
    expect((await m.svc.candidatos(1)).map((c) => c.id_user)).not.toContain(90);
    expect((await m.svc.listar(1)).padrao.map((p) => p.idUser)).toEqual([50]);
  });

  it('candidatos: sem repetir quem é síndico e morador, com unidade, por nome', async () => {
    const c = await montar().svc.candidatos(1);
    expect(c).toHaveLength(3);
    expect(c.filter((x) => x.id_user === 50)).toEqual([
      { id_user: 50, nome: 'Síndica Ana', papel_sugerido: 'sindico', unidade: null },
    ]);
    expect(c.find((x) => x.id_user === 70)).toMatchObject({ papel_sugerido: 'morador', unidade: 'Bloco A · Apto 12' });
    expect(c.find((x) => x.id_user === 60)).toMatchObject({ papel_sugerido: 'funcionario' });
    expect(c.find((x) => x.id_user === 80)).toBeUndefined();
    const nomes = c.map((x) => x.nome);
    expect(nomes).toEqual([...nomes].sort((a, b) => a.localeCompare(b, 'pt-BR')));
  });
});
