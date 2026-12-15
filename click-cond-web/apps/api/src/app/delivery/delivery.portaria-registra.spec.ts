import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { DeliveryService } from './delivery.service';

/**
 * Pedido do dono (11/12): o porteiro cadastra entregador (sem bloquear) e
 * registra a entrega que chegou sem aviso do morador.
 */
describe('DeliveryService — portaria cadastra entregador e registra entrega sem aviso', () => {
  const porteiro = { sub: 20, id_condominio: 1, nome: 'Portaria Dia' } as any;
  const sindico = { sub: 30, id_condominio: 1, nome: 'Síndico', typeAccess: 'Sindico' } as any;
  const funcionarioApp = { sub: 40, nome: 'Zelador', typeAccess: 'Funcionario' } as any;
  const morador = { sub: 10, nome: 'Morador', typeAccess: 'Morador' } as any;
  const administrador = { sub: 31, nome: 'Administrador', role: 'crm_admin' } as any;

  function montar(opcoes: { chamada?: any; semPermissao?: boolean; aptoDeOutroCondominio?: boolean; vinculos?: number[]; avisos?: any[] } = {}) {
    let proximoId = 100;
    const atendimentos: any[] = [...(opcoes.avisos ?? [])];
    const eventos: any[] = [];
    const entregadores: any[] = [
      { id: 7, id_condominio: 1, nome: 'Motoboy Ativo', telefone: '11999990000', plataforma: 'iFood', status: 'ATIVO', foto: null, veiculos: [] },
      { id: 8, id_condominio: 1, nome: 'Motoboy Bloqueado', telefone: null, plataforma: null, status: 'BLOQUEADO', motivo_bloqueio: 'Ocorrência', foto: null, veiculos: [] },
      { id: 9, id_condominio: 2, nome: 'De outro condomínio', status: 'ATIVO', foto: null, veiculos: [] },
    ];
    const prisma: any = {
      isConnected: true,
      apartamentos: {
        findUnique: jest.fn(async ({ where }: any) => ({ id: where.id, id_condominio: opcoes.aptoDeOutroCondominio ? 2 : 1, bloco: 'A', apto: '101' })),
      },
      apartamentos_Users: {
        findFirst: jest.fn(async () => null),
        findMany: jest.fn(async () => (opcoes.vinculos ?? [10]).map((id_user) => ({ id_user }))),
      },
      deliveryAtendimentos: {
        create: jest.fn(async ({ data }: any) => {
          const a = { id: proximoId++, created_at: new Date(), ...data };
          atendimentos.push(a);
          return a;
        }),
        findFirst: jest.fn(async ({ where }: any) => atendimentos.find((a) => a.id_chamada_interfone === where.id_chamada_interfone) ?? null),
        // Filtro simplificado: o teste confere o `where` à parte.
        findMany: jest.fn(async ({ where }: any) =>
          atendimentos.filter((a) => a.id_apartamento === where.id_apartamento && a.status === 'AGENDADA'),
        ),
        updateMany: jest.fn(async ({ where, data }: any) => {
          const a = atendimentos.find((x) => x.id === where.id && x.status === where.status);
          if (!a) return { count: 0 };
          Object.assign(a, data);
          return { count: 1 };
        }),
        findUnique: jest.fn(async ({ where }: any) => {
          const a = atendimentos.find((x) => x.id === where.id);
          return a ? { ...a, apartamento: { id: a.id_apartamento, bloco: 'A', apto: '101' }, entregador: entregadores.find((e) => e.id === a.id_entregador) ?? null } : null;
        }),
      },
      deliveryEntregadores: {
        findUnique: jest.fn(async ({ where }: any) => entregadores.find((e) => e.id === where.id) ?? null),
        create: jest.fn(async ({ data }: any) => {
          const e = { id: proximoId++, status: 'ATIVO', ...data };
          entregadores.push(e);
          return e;
        }),
        update: jest.fn(async ({ where, data }: any) => {
          const e = entregadores.find((x) => x.id === where.id);
          Object.assign(e, data);
          return e;
        }),
      },
      deliveryVeiculos: {
        create: jest.fn(async ({ data }: any) => ({ id: proximoId++, ...data })),
      },
      deliveryEventos: {
        create: jest.fn(async ({ data }: any) => {
          eventos.push(data);
          return data;
        }),
        findMany: jest.fn(async () => eventos),
      },
      deliveryPedidosPortao: { findUnique: jest.fn(async () => null) },
      interfone_Chamadas: { findUnique: jest.fn(async () => opcoes.chamada ?? null) },
    };
    prisma.$transaction = jest.fn(async (cb: any) => cb(prisma));
    const tenant: any = {
      assertCondominio: jest.fn(async () => undefined),
      assertEntidade: jest.fn(async () => undefined),
      assertOperadorCom: jest.fn(async (_id: number, _perm: string, user: any) => {
        const ehOperador = !!user?.id_condominio || ['sindico', 'funcionario'].includes(String(user?.typeAccess ?? '').toLowerCase());
        if (!ehOperador) throw new ForbiddenException('exige operador');
        if (opcoes.semPermissao && String(user?.typeAccess ?? '').toLowerCase() === 'funcionario') {
          throw new ForbiddenException('sem permissão');
        }
      }),
    };
    const card: any = { abrirDelivery: jest.fn(async () => undefined), atualizarDelivery: jest.fn(async () => ({ cobertos: new Set() })) };
    const notifications: any = { sendPushNotification: jest.fn(async () => undefined) };
    const service = new DeliveryService(prisma, notifications, tenant, { exigirArquivoDoRegistro: jest.fn(async () => undefined) } as any, card);
    return { service, prisma, tenant, atendimentos, eventos, entregadores, card };
  }

  describe('cadastro de entregador', () => {
    it('porteiro do console cadastra entregador com veículo e foto', async () => {
      const { service, tenant } = montar();
      const criado = await service.criarEntregador(
        { id_condominio: 1, nome: ' Novo Motoboy ', plataforma: 'Rappi', foto: 'delivery/foto.jpg', veiculo: { tipo: 'Moto', placa: 'abc-1d23' } },
        porteiro,
      );
      expect(criado).toMatchObject({ nome: 'Novo Motoboy', plataforma: 'Rappi', foto: 'delivery/foto.jpg' });
      expect(criado.veiculos).toEqual([expect.objectContaining({ placa: 'ABC1D23', tipo: 'Moto' })]);
      expect(tenant.assertOperadorCom).toHaveBeenCalledWith(1, 'cadastrar_visitante', porteiro, expect.any(String));
    });

    it('funcionário do app com a flag cadastra; sem a flag, não', async () => {
      await expect(montar().service.criarEntregador({ id_condominio: 1, nome: 'X' }, funcionarioApp)).resolves.toMatchObject({ nome: 'X' });
      await expect(montar({ semPermissao: true }).service.criarEntregador({ id_condominio: 1, nome: 'X' }, funcionarioApp))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('morador não cadastra entregador', async () => {
      await expect(montar().service.criarEntregador({ id_condominio: 1, nome: 'X' }, morador)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('síndico e administrador continuam cadastrando', async () => {
      await expect(montar().service.criarEntregador({ id_condominio: 1, nome: 'S' }, sindico)).resolves.toMatchObject({ nome: 'S' });
      await expect(montar().service.criarEntregador({ id_condominio: 1, nome: 'A' }, administrador)).resolves.toMatchObject({ nome: 'A' });
    });

    it('porteiro edita os dados do entregador', async () => {
      const { service } = montar();
      await expect(service.atualizarEntregador(7, { nome: 'Nome corrigido', telefone: '11888887777' }, porteiro))
        .resolves.toMatchObject({ nome: 'Nome corrigido', telefone: '11888887777' });
    });

    it('porteiro não bloqueia nem desbloqueia', async () => {
      const { service, entregadores } = montar();
      await expect(service.atualizarEntregador(7, { status: 'BLOQUEADO', motivo_bloqueio: 'Briga' }, porteiro))
        .rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.atualizarEntregador(8, { status: 'ATIVO' }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.atualizarEntregador(7, { motivo_bloqueio: 'x' }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      expect(entregadores.find((e) => e.id === 7).status).toBe('ATIVO');
      expect(entregadores.find((e) => e.id === 8).status).toBe('BLOQUEADO');
    });

    it('porteiro não altera o cadastro de entregador bloqueado', async () => {
      const { service } = montar();
      await expect(service.atualizarEntregador(8, { nome: 'Outro nome' }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('documento (CPF ou RG): grava sem pontuação nem espaço, em maiúsculas; vazio vira null', async () => {
      const { service, entregadores } = montar();
      const criado: any = await service.criarEntregador({ id_condominio: 1, nome: 'Doc', documento: ' 529.982.247-25 ' }, porteiro);
      expect(entregadores.find((e) => e.id === criado.id).documento).toBe('52998224725');
      await service.atualizarEntregador(7, { documento: '12.345.678-x' }, porteiro);
      expect(entregadores.find((e) => e.id === 7).documento).toBe('12345678X');
      await service.atualizarEntregador(7, { documento: '  ' }, porteiro);
      expect(entregadores.find((e) => e.id === 7).documento).toBeNull();
    });

    it('busca da lista também acha pelo documento (com ou sem pontuação)', async () => {
      const { service, prisma } = montar();
      prisma.deliveryEntregadores.findMany = jest.fn(async () => []);
      await service.listarEntregadores(1, '529.982', porteiro);
      const or = prisma.deliveryEntregadores.findMany.mock.calls[0][0].where.OR;
      expect(or).toEqual(expect.arrayContaining([{ documento: { contains: '529.982' } }, { documento: { contains: '529982' } }]));
    });

    it('documento sai mascarado da API: lista, cadastro e edição', async () => {
      const { service, prisma, entregadores } = montar();
      const criado: any = await service.criarEntregador({ id_condominio: 1, nome: 'Doc', documento: '529.982.247-25' }, porteiro);
      expect(criado.documento).toBe('***.***.*47-25');
      prisma.deliveryEntregadores.findUnique = jest.fn(async ({ where }: any) => entregadores.find((e) => e.id === where.id) ?? null);
      const editado: any = await service.atualizarEntregador(7, { documento: '111.444.777-35' }, porteiro);
      expect(editado.documento).toBe('***.***.*77-35');
      prisma.deliveryEntregadores.findMany = jest.fn(async () => entregadores.filter((e) => e.id_condominio === 1));
      const lista: any[] = await service.listarEntregadores(1, undefined, porteiro);
      expect(lista.find((e) => e.id === 7).documento).toBe('***.***.*77-35');
      expect(JSON.stringify(lista)).not.toContain('11144477735');
      expect(lista.find((e) => e.id === 8).documento ?? null).toBeNull();
    });

    it('busca pelos 11 dígitos do CPF ainda acha (no servidor, pelo gravado sem pontuação)', async () => {
      const { service, prisma } = montar();
      prisma.deliveryEntregadores.findMany = jest.fn(async () => []);
      await service.listarEntregadores(1, '529.982.247-25', porteiro);
      const or = prisma.deliveryEntregadores.findMany.mock.calls[0][0].where.OR;
      expect(or).toContainEqual({ documento: { contains: '52998224725' } });
    });

    it('documento mascarado (o que a tela recebeu) é ignorado no cadastro e na edição, sem erro', async () => {
      const { service, entregadores } = montar();
      entregadores.find((e) => e.id === 7).documento = '52998224725';
      await service.atualizarEntregador(7, { nome: 'Motoboy', documento: '***.***.*47-25' }, porteiro);
      expect(entregadores.find((e) => e.id === 7).documento).toBe('52998224725');
      const criado: any = await service.criarEntregador({ id_condominio: 1, nome: 'Novo', documento: '***.***.*47-25' }, porteiro);
      expect(entregadores.find((e) => e.id === criado.id).documento).toBeNull();
    });

    it('busca sem letra nem número não filtra por documento vazio', async () => {
      const { service, prisma } = montar();
      prisma.deliveryEntregadores.findMany = jest.fn(async () => []);
      await service.listarEntregadores(1, 'é', porteiro);
      const or = prisma.deliveryEntregadores.findMany.mock.calls[0][0].where.OR;
      expect(or).not.toContainEqual({ documento: { contains: '' } });
    });

    it('síndico continua bloqueando', async () => {
      const { service } = montar();
      await expect(service.atualizarEntregador(7, { status: 'BLOQUEADO', motivo_bloqueio: 'Briga' }, sindico))
        .resolves.toMatchObject({ status: 'BLOQUEADO' });
    });
  });

  describe('entrega sem aviso registrada pela portaria', () => {
    const dto = { id_condominio: 1, id_apartamento: 101, id_entregador: 7, plataforma: 'Rappi', observacao: 'Pacote grande' };

    it('nasce CHEGOU, sem dono, com o entregador e a plataforma, e registra quem fez', async () => {
      const { service, atendimentos, eventos, tenant } = montar();
      const r: any = await service.registrarNaPortaria(dto as any, porteiro);
      expect(atendimentos).toHaveLength(1);
      expect(atendimentos[0]).toMatchObject({
        id_condominio: 1,
        id_apartamento: 101,
        id_morador_user: null,
        id_entregador: 7,
        origem: 'portaria',
        status: 'CHEGOU',
        estabelecimento: 'Rappi',
        nome_entregador: 'Motoboy Ativo',
        telefone_entregador: '11999990000',
        modo_entrega: 'UNIDADE',
      });
      expect(atendimentos[0].chegou_em).toBeInstanceOf(Date);
      expect(eventos[0]).toMatchObject({ status_anterior: null, status_novo: 'CHEGOU', id_usuario_autor: null, autor_nome: 'Portaria Dia' });
      expect(eventos[0].mensagem).toContain('Pacote grande');
      expect(r).toMatchObject({ id: atendimentos[0].id, status: 'CHEGOU' });
      expect(tenant.assertOperadorCom).toHaveBeenCalledWith(1, 'cadastrar_visitante', porteiro, expect.any(String));
    });

    it('sem plataforma, usa a do cadastro do entregador; modo PORTARIA é respeitado', async () => {
      const { service, atendimentos } = montar();
      await service.registrarNaPortaria({ id_condominio: 1, id_apartamento: 101, id_entregador: 7, modo_entrega: 'PORTARIA' } as any, porteiro);
      expect(atendimentos[0]).toMatchObject({ estabelecimento: 'iFood', modo_entrega: 'PORTARIA' });
    });

    it('abre o card dos moradores da unidade (como o "Chegou" do aviso)', async () => {
      const { service, card } = montar({ vinculos: [10, 11] });
      await service.registrarNaPortaria(dto as any, porteiro);
      expect(card.abrirDelivery).toHaveBeenCalledWith(expect.objectContaining({ status: 'CHEGOU' }), [10, 11]);
    });

    it('entregador bloqueado não pode ser usado', async () => {
      const { service, atendimentos } = montar();
      await expect(service.registrarNaPortaria({ ...dto, id_entregador: 8 } as any, porteiro)).rejects.toThrow(/bloqueado/i);
      await expect(service.registrarNaPortaria({ ...dto, id_entregador: 8 } as any, porteiro)).rejects.toBeInstanceOf(ConflictException);
      expect(atendimentos).toHaveLength(0);
    });

    it('entregador de outro condomínio ou inexistente → 403', async () => {
      const { service } = montar();
      await expect(service.registrarNaPortaria({ ...dto, id_entregador: 9 } as any, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.registrarNaPortaria({ ...dto, id_entregador: 999 } as any, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('unidade de outro condomínio → 403', async () => {
      const { service, atendimentos } = montar({ aptoDeOutroCondominio: true });
      await expect(service.registrarNaPortaria(dto as any, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
      expect(atendimentos).toHaveLength(0);
    });

    it('sem entregador → 400', async () => {
      const { service } = montar();
      await expect(service.registrarNaPortaria({ id_condominio: 1, id_apartamento: 101 } as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    });

    describe('ligada à chamada do facial', () => {
      const chamada = (extra: any = {}) => ({ id: 77, id_condominio: 1, tipo: 'portaria_facial', created_at: new Date(Date.now() - 5 * 60_000), ...extra });
      const comChamada = { ...dto, id_chamada_interfone: 77 };

      it('chamada válida: grava o id no atendimento', async () => {
        const { service, atendimentos } = montar({ chamada: chamada() });
        await service.registrarNaPortaria(comChamada as any, porteiro);
        expect(atendimentos[0]).toMatchObject({ origem: 'portaria', id_chamada_interfone: 77 });
      });

      it.each([
        ['de outro condomínio', { id_condominio: 2 }],
        ['de 3 horas atrás', { created_at: new Date(Date.now() - 3 * 3600_000) }],
        ['que não é de facial', { tipo: 'unidade_portaria' }],
        ['inexistente', null],
      ])('chamada %s → 400 e nada gravado', async (_n, extra) => {
        const { service, atendimentos, prisma } = montar({ chamada: extra === null ? null : chamada(extra) });
        await expect(service.registrarNaPortaria(comChamada as any, porteiro)).rejects.toThrow('Chamada do interfone inválida para esta entrega.');
        await expect(service.registrarNaPortaria(comChamada as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.deliveryAtendimentos.create).not.toHaveBeenCalled();
        expect(atendimentos).toHaveLength(0);
      });

      it('M8: corrida no índice único (P2002 no create) → o mesmo 400', async () => {
        const { service, prisma } = montar({ chamada: chamada() });
        prisma.deliveryAtendimentos.create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint'), { code: 'P2002' }));
        const p = service.registrarNaPortaria(comChamada as any, porteiro);
        await expect(p).rejects.toBeInstanceOf(BadRequestException);
        await expect(p).rejects.toThrow('Chamada do interfone inválida para esta entrega.');
      });

      it('M8: corrida no índice único ao juntar no aviso (P2002 no updateMany) → o mesmo 400', async () => {
        const aviso = { id: 50, id_condominio: 1, id_apartamento: 101, status: 'AGENDADA', estabelecimento: null, id_pedido_portao: null, id_chamada_interfone: null, created_at: new Date() };
        const { service, prisma } = montar({ chamada: chamada(), avisos: [aviso] });
        prisma.deliveryAtendimentos.updateMany.mockRejectedValueOnce(Object.assign(new Error('Unique constraint'), { code: 'P2002' }));
        const p = service.registrarNaPortaria(comChamada as any, porteiro);
        await expect(p).rejects.toBeInstanceOf(BadRequestException);
        await expect(p).rejects.toThrow('Chamada do interfone inválida para esta entrega.');
      });

      it('P2002 sem chamada no registro não vira o 400 da chamada', async () => {
        const { service, prisma } = montar();
        prisma.deliveryAtendimentos.create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint'), { code: 'P2002' }));
        await expect(service.registrarNaPortaria(dto as any, porteiro)).rejects.not.toBeInstanceOf(BadRequestException);
      });

      it('id já usado por outro atendimento → 400 sem criar', async () => {
        const { service, atendimentos, prisma } = montar({ chamada: chamada(), avisos: [{ id: 60, id_condominio: 1, id_apartamento: 5, status: 'CONCLUIDA', id_chamada_interfone: 77 }] });
        await expect(service.registrarNaPortaria(comChamada as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
        expect(prisma.deliveryAtendimentos.create).not.toHaveBeenCalled();
      });
    });

    describe('junta com o aviso aberto do morador (como o QR do portão e o interfone)', () => {
      const aviso = (extra: any = {}) => ({
        id: 50, id_condominio: 1, id_apartamento: 101, id_morador_user: 10, origem: 'morador', status: 'AGENDADA',
        estabelecimento: null, nome_entregador: null, telefone_entregador: null, modo_entrega: 'PORTARIA',
        id_pedido_portao: null, id_chamada_interfone: null, created_at: new Date(), ...extra,
      });

      it('aviso AGENDADA da unidade vira CHEGOU com o entregador, sem criar outro', async () => {
        const { service, atendimentos, eventos, prisma } = montar({ avisos: [aviso()] });
        const r: any = await service.registrarNaPortaria(dto as any, porteiro);
        expect(prisma.deliveryAtendimentos.create).not.toHaveBeenCalled();
        expect(atendimentos).toHaveLength(1);
        expect(atendimentos[0]).toMatchObject({
          id: 50, status: 'CHEGOU', id_entregador: 7, nome_entregador: 'Motoboy Ativo', telefone_entregador: '11999990000',
          estabelecimento: 'Rappi', id_morador_user: 10, origem: 'morador', modo_entrega: 'PORTARIA',
        });
        expect(atendimentos[0].chegou_em).toBeInstanceOf(Date);
        expect(eventos[0]).toMatchObject({ status_anterior: 'AGENDADA', status_novo: 'CHEGOU', autor_nome: 'Portaria Dia' });
        expect(eventos[0].mensagem).toContain('Pacote grande');
        expect(r).toMatchObject({ id: 50, status: 'CHEGOU', juntado_ao_aviso: true });
        const where = prisma.deliveryAtendimentos.findMany.mock.calls[0][0].where;
        expect(where).toMatchObject({ id_condominio: 1, id_apartamento: 101, status: { in: ['AGENDADA'] }, id_pedido_portao: null, id_chamada_interfone: null });
        expect(where.created_at.gte).toBeInstanceOf(Date);
      });

      it('mantém a empresa que o morador escreveu no aviso', async () => {
        const { service, atendimentos } = montar({ avisos: [aviso({ estabelecimento: 'Pizzaria Rappi Centro' })] });
        await service.registrarNaPortaria(dto as any, porteiro);
        expect(atendimentos[0]).toMatchObject({ id: 50, estabelecimento: 'Pizzaria Rappi Centro' });
      });

      it('aviso de outro aplicativo não serve: cria um atendimento novo', async () => {
        const { service, atendimentos } = montar({ avisos: [aviso({ estabelecimento: 'iFood' })] });
        const r: any = await service.registrarNaPortaria(dto as any, porteiro);
        expect(atendimentos).toHaveLength(2);
        expect(atendimentos[0]).toMatchObject({ id: 50, status: 'AGENDADA' });
        expect(r.juntado_ao_aviso).toBeFalsy();
        expect(atendimentos[1]).toMatchObject({ origem: 'portaria', status: 'CHEGOU' });
      });

      it('com dois avisos, prefere o do mesmo aplicativo', async () => {
        const { service, atendimentos } = montar({ avisos: [aviso({ id: 51 }), aviso({ id: 52, estabelecimento: 'Rappi' })] });
        await service.registrarNaPortaria(dto as any, porteiro);
        expect(atendimentos.find((a) => a.id === 52)).toMatchObject({ status: 'CHEGOU' });
        expect(atendimentos.find((a) => a.id === 51)).toMatchObject({ status: 'AGENDADA' });
      });

      it('outro já mudou o aviso no meio: cria um atendimento novo', async () => {
        const { service, atendimentos, prisma } = montar({ avisos: [aviso()] });
        prisma.deliveryAtendimentos.updateMany.mockResolvedValue({ count: 0 });
        await service.registrarNaPortaria(dto as any, porteiro);
        expect(atendimentos.filter((a) => a.origem === 'portaria')).toHaveLength(1);
      });
    });

    it('morador não registra; funcionário sem a flag não registra', async () => {
      await expect(montar().service.registrarNaPortaria(dto as any, morador)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(montar({ semPermissao: true }).service.registrarNaPortaria(dto as any, funcionarioApp)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
