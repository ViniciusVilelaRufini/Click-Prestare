import { PessoasService } from './pessoas.service';

describe('PessoasService.obterOuCriar — fusão de identidade', () => {
  function build(existentes: any[] = []) {
    const criados: any[] = [];
    const prisma: any = {
      pessoas: {
        findFirst: jest.fn(async ({ where }: any) => {
          return (
            existentes.find((p) => {
              if (p.id_condominio !== where.id_condominio) return false;
              if (where.doc_identificacao) return p.doc_identificacao === where.doc_identificacao;
              if (where.face_id) return p.face_id === where.face_id;
              return false;
            }) ?? null
          );
        }),
        create: jest.fn(async ({ data }: any) => {
          const novo = { id: 100 + criados.length, ...data };
          criados.push(novo);
          return novo;
        }),
        update: jest.fn(async ({ where, data }: any) => ({ id: where.id, ...data })),
      },
    };
    return { svc: new PessoasService(prisma), prisma, criados };
  }

  it('reaproveita a pessoa quando o face_id bate, mesmo sem documento', async () => {
    const existente = { id: 7, id_condominio: 1, nome: 'Rodrigo', doc_identificacao: null, face_id: 'face-abc' };
    const { svc, prisma } = build([existente]);

    const r = await svc.obterOuCriar(1, { nome: 'Rodrigo Silva', face_id: 'face-abc' } as any);

    expect(r.id).toBe(7);
    expect(prisma.pessoas.create).not.toHaveBeenCalled();
  });

  it('cria pessoa nova quando não há documento nem face_id que batam', async () => {
    const { svc, prisma } = build([]);

    await svc.obterOuCriar(1, { nome: 'Alguém Novo' } as any);

    expect(prisma.pessoas.create).toHaveBeenCalledTimes(1);
  });

  it('o documento continua tendo precedência sobre o face_id', async () => {
    const porDoc = { id: 3, id_condominio: 1, nome: 'Ana', doc_identificacao: '11122233344', face_id: 'face-ana' };
    const porFace = { id: 9, id_condominio: 1, nome: 'Outro', doc_identificacao: null, face_id: 'face-x' };
    const { svc } = build([porDoc, porFace]);

    const r = await svc.obterOuCriar(1, {
      nome: 'Ana',
      doc_identificacao: '111.222.333-44',
      face_id: 'face-x',
    } as any);

    expect(r.id).toBe(3);
  });

  /**
   * Segunda rodada da revisão (Important 2): `normalizarDoc` fazia
   * `replace(/\D/g, '')`, derrubando letras. RG/passaporte têm dígito
   * verificador alfabético — "AB123456" e "CD123456" normalizavam para o
   * mesmo "123456", colidiam no índice único e `obterOuCriar` fundia duas
   * pessoas diferentes numa só (mesmo rosto, mesma autorização de porta).
   */
  it('documentos que só diferem por letras continuam sendo pessoas distintas', async () => {
    const { svc, prisma } = build([]);

    const p1 = await svc.obterOuCriar(1, { nome: 'Fulano', doc_identificacao: 'AB123456' } as any);
    const p2 = await svc.obterOuCriar(1, { nome: 'Beltrano', doc_identificacao: 'CD123456' } as any);

    expect(p1.id).not.toBe(p2.id);
    expect(prisma.pessoas.create).toHaveBeenCalledTimes(2);
  });

  it('mesmo documento com formatação/caixa diferente ainda é a mesma pessoa', async () => {
    const existente = { id: 20, id_condominio: 1, nome: 'Carlos', doc_identificacao: 'AB123456', face_id: null };
    const { svc, prisma } = build([existente]);

    const r = await svc.obterOuCriar(1, { nome: 'Carlos', doc_identificacao: 'ab.123.456' } as any);

    expect(r.id).toBe(20);
    expect(prisma.pessoas.create).not.toHaveBeenCalled();
  });
  /**
   * Onda DADOS item 2: o documento sozinho não autoriza reescrever a Pessoa.
   * Mesma regra do interfone: documento + primeiro nome, ou documento + 2
   * sobrenomes. Fora disso é OUTRA pessoa usando o CPF de alguém: 409, e o
   * nome/foto do cadastro existente ficam intactos.
   */
  describe('documento de outra pessoa', () => {
    const cadastro = () => ({
      id: 30, id_condominio: 1, nome: 'Vinicius Vilela Rufini', doc_identificacao: '52998224725',
      foto_pessoa: 'visitantes/vini.jpg', face_id: 'face-vini',
    });

    it('nome diferente com o mesmo CPF: 409 e nada é reescrito', async () => {
      const { svc, prisma } = build([cadastro()]);
      await expect(
        svc.obterOuCriar(1, { nome: 'Pedro Almeida', doc_identificacao: '529.982.247-25', foto_pessoa: 'visitantes/pedro.jpg' } as any),
      ).rejects.toMatchObject({ status: 409, message: 'CPF já cadastrado para outra pessoa' });
      expect(prisma.pessoas.update).not.toHaveBeenCalled();
      expect(prisma.pessoas.create).not.toHaveBeenCalled();
    });

    it('morador do app (aptosDoChamador): mesmo 409, mas sem revelar que o CPF existe', async () => {
      const { svc } = build([cadastro()]);
      const erro: any = await svc
        .obterOuCriar(1, { nome: 'Pedro Almeida', doc_identificacao: '52998224725' } as any, { aptosDoChamador: [100] })
        .catch((e) => e);
      expect(erro.status).toBe(409);
      expect(erro.message).toBe('Não foi possível cadastrar com este documento. Confira os dados ou fale com a portaria.');
      expect(erro.message).not.toMatch(/já cadastrado/i);
    });

    it('mesmo primeiro nome com o CPF: é ela (correção de nome e foto nova continuam valendo)', async () => {
      const { svc, prisma } = build([cadastro()]);
      const r = await svc.obterOuCriar(1, { nome: 'Vinícius Rufini', doc_identificacao: '52998224725', foto_pessoa: 'visitantes/nova.jpg' } as any);
      expect(r.id).toBe(30);
      expect(prisma.pessoas.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 30 }, data: expect.objectContaining({ foto_pessoa: 'visitantes/nova.jpg' }) }),
      );
    });

    it('primeiro nome mal escrito mas 2 sobrenomes batendo com o CPF: é ela', async () => {
      const { svc } = build([cadastro()]);
      const r = await svc.obterOuCriar(1, { nome: 'Nisio Vilela Rufini', doc_identificacao: '52998224725' } as any);
      expect(r.id).toBe(30);
    });

    it('a corrida do índice único (P2002) segue a mesma regra', async () => {
      const existente = cadastro();
      const { svc, prisma } = build([]);
      prisma.pessoas.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(existente);
      prisma.pessoas.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
      await expect(svc.obterOuCriar(1, { nome: 'Pedro Almeida', doc_identificacao: '52998224725' } as any)).rejects.toMatchObject({ status: 409 });
    });
  });
});

describe('PessoasService.obterOuCriar — CPF dito à IA (doc_origem = ia)', () => {
  function build(existentes: any[]) {
    const prisma: any = {
      pessoas: {
        findFirst: jest.fn(async ({ where }: any) =>
          existentes.find((p) => p.id_condominio === where.id_condominio && where.doc_identificacao && p.doc_identificacao === where.doc_identificacao) ?? null,
        ),
        create: jest.fn(async ({ data }: any) => ({ id: 500, ...data })),
        update: jest.fn(async ({ where, data }: any) => {
          const p = existentes.find((x) => x.id === where.id);
          Object.assign(p, data);
          return p;
        }),
      },
    };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    return { svc: new PessoasService(prisma, auditoria as any), prisma, auditoria };
  }
  const CPF = '52998224725';

  it('mesmo nome: reaproveita a Pessoa da IA e zera o selo (agora digitado por gente)', async () => {
    const ia = { id: 9, id_condominio: 1, nome: 'Vinicius Rufini', doc_identificacao: CPF, doc_origem: 'ia' };
    const { svc, prisma } = build([ia]);
    const r = await svc.obterOuCriar(1, { nome: 'Vinicius Rufini', doc_identificacao: CPF } as any);
    expect(r.id).toBe(9);
    expect(prisma.pessoas.create).not.toHaveBeenCalled();
    expect(prisma.pessoas.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 9 }, data: expect.objectContaining({ doc_origem: null }) }));
  });

  it('outro nome: o dono verdadeiro ganha — a Pessoa da IA perde o documento, auditado, sem 409', async () => {
    const ia = { id: 9, id_condominio: 1, nome: 'Fulano Ouvido', doc_identificacao: CPF, doc_origem: 'ia' };
    const { svc, prisma, auditoria } = build([ia]);
    const r = await svc.obterOuCriar(1, { nome: 'Maria Souza', doc_identificacao: CPF } as any);
    expect(prisma.pessoas.update).toHaveBeenCalledWith({ where: { id: 9 }, data: { doc_identificacao: null, doc_origem: null } });
    expect(prisma.pessoas.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ nome: 'Maria Souza', doc_identificacao: CPF, doc_origem: null }) }));
    expect(r.id).toBe(500);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'PESSOA_DOC_IA_TRANSFERIDO', id_condominio: 1, entidade_id: 9 }));
    const reg = (auditoria.registrar.mock.calls[0] as any[])[0];
    expect(JSON.stringify(reg)).not.toContain(CPF);
  });

  it('Pessoa sem selo + outro nome: 409 como antes', async () => {
    const gente = { id: 9, id_condominio: 1, nome: 'Fulano Silva', doc_identificacao: CPF, doc_origem: null };
    const { svc, prisma } = build([gente]);
    await expect(svc.obterOuCriar(1, { nome: 'Maria Souza', doc_identificacao: CPF } as any)).rejects.toMatchObject({ status: 409 });
    expect(prisma.pessoas.update).not.toHaveBeenCalled();
  });

  it('P2002 na criação com a Pessoa da IA de outro nome: transfere e cria de novo', async () => {
    const existentes: any[] = [];
    const { svc, prisma, auditoria } = build(existentes);
    let tentativas = 0;
    prisma.pessoas.create.mockImplementation(async ({ data }: any) => {
      tentativas++;
      if (tentativas === 1) {
        existentes.push({ id: 9, id_condominio: 1, nome: 'Fulano Ouvido', doc_identificacao: CPF, doc_origem: 'ia' });
        throw Object.assign(new Error('dup'), { code: 'P2002' });
      }
      return { id: 501, ...data };
    });
    const r = await svc.obterOuCriar(1, { nome: 'Maria Souza', doc_identificacao: CPF } as any);
    expect(r.id).toBe(501);
    expect(existentes[0].doc_identificacao).toBeNull();
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ acao: 'PESSOA_DOC_IA_TRANSFERIDO' }));
  });
});
