import { Logger } from '@nestjs/common';
import { InterfoneService } from './interfone.service';

/**
 * Núcleo do interfone com banco, push, voz e realtime falsos e relógio fixo.
 * O banco falso entende só as consultas que o serviço faz.
 */
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 0); // 14:05 em Brasília

type Linha = Record<string, any>;

function bancoFalso(
  opts: { cond?: Partial<Linha>; facial?: Partial<Linha>; aptos?: Linha[]; vinculos?: Linha[]; agenda?: Linha[] } = {},
) {
  const cond: Linha = {
    id: 1,
    nome: 'Residencial Teste',
    ativo: 1,
    interfone_contratado: 1,
    interfone_ativo: 1,
    interfone_toque_apto_s: 30,
    interfone_transferir: 1,
    interfone_toque_portaria_s: 45,
    ...opts.cond,
  };
  const faciais: Linha[] = [
    {
      id: 12,
      id_condominio: 1,
      nome: 'Portão social',
      ativo: 1,
      fabricante: 'intelbras',
      interfone_habilitado: 1,
      interfone_senha: 's3nha',
      interfone_blocos: null,
      interfone_registrado: 0,
      interfone_registrado_em: null,
      ...opts.facial,
    },
  ];
  const aptos: Linha[] = opts.aptos ?? [{ id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '106' }];
  const vinculos: Linha[] = opts.vinculos ?? [{ id_apto: 100, id_user: 7, vencimento: null }];
  const usuarios: Linha[] = [
    { id: 7, name: 'Ana Morador' },
    { id: 8, name: 'Bruno Morador' },
  ];
  const porteiros: Linha[] = [{ id: 3, nome: 'Carlos Porteiro', id_condominio: 1 }];
  const moradores: Linha[] = [];
  const monitores: Linha[] = [];
  const chamadas: Linha[] = [];
  const agenda: Linha[] = opts.agenda ?? [];
  const operadores: Linha[] = [{ id: 21, nome: 'Olga Central' }];

  const casa = (l: Linha, w: Linha): boolean =>
    Object.entries(w).every(([k, v]) => {
      if (k === 'condominio') return casa(cond, v as Linha);
      if (k === 'OR') return (v as Linha[]).some((x) => casa(l, x));
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(l[k]);
        if ('notIn' in v) return !v.notIn.includes(l[k]);
        // `not: null` = preenchido (coluna ausente na linha conta como null, como no Prisma).
        if ('not' in v) return v.not === null ? l[k] != null : l[k] !== v.not;
        if ('gte' in v) return l[k] >= v.gte;
        if ('lt' in v) return l[k] < v.lt;
        return false;
      }
      return l[k] === v;
    });

  const comRel = (c: Linha) =>
    c && {
      ...c,
      condominio: cond,
      apartamento: aptos.find((a) => a.id === c.id_apartamento) ?? null,
      facial: faciais.find((f) => f.id === c.id_facial) ?? null,
    };

  const prisma: any = {
    condominios: {
      findUnique: jest.fn(async ({ where }: any) => (where.id === cond.id ? cond : null)),
    },
    portaria_Agenda: {
      findMany: jest.fn(async ({ where }: any) => agenda.filter((a) => casa(a, where))),
    },
    central_Operadores: {
      findUnique: jest.fn(async ({ where }: any) => operadores.find((o) => o.id === where.id) ?? null),
    },
    facial_Devices: {
      findFirst: jest.fn(async ({ where }: any) => {
        const f = faciais.find((x) => x.id === where.id);
        return f ? { ...f, condominio: cond } : null;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        faciais.filter(
          (f) =>
            f.interfone_habilitado === where.interfone_habilitado &&
            f.ativo === where.ativo &&
            f.interfone_senha !== null &&
            cond.ativo === 1 &&
            cond.interfone_contratado === 1 &&
            cond.interfone_ativo === 1,
        ),
      ),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const alvo = faciais.filter((f) => casa(f, where));
        alvo.forEach((f) => Object.assign(f, data));
        return { count: alvo.length };
      }),
    },
    apartamentos: {
      findFirst: jest.fn(async ({ where }: any) => aptos.find((a) => casa(a, where)) ?? null),
    },
    users: {
      findMany: jest.fn(async ({ where }: any) => {
        const some = where.apartamentosUsers.some;
        // Vínculo = existir a linha; o vencimento é só exibição no resto do sistema.
        expect(some).toEqual({ id_apto: some.id_apto });
        const ids = vinculos.filter((v) => v.id_apto === some.id_apto).map((v) => v.id_user);
        return usuarios.filter((u) => ids.includes(u.id)).map((u) => ({ id: u.id }));
      }),
      findUnique: jest.fn(async ({ where }: any) => usuarios.find((u) => u.id === where.id) ?? null),
    },
    funcionarios_Portaria: {
      findUnique: jest.fn(async ({ where }: any) => porteiros.find((p) => p.id === where.id) ?? null),
    },
    moradores: {
      findFirst: jest.fn(async ({ where, orderBy }: any) => {
        const achados = moradores.filter((m) => casa(m, where));
        if (orderBy) achados.sort((a, b) => b.id - a.id);
        return achados[0] ?? null;
      }),
    },
    interfone_Monitores: {
      findMany: jest.fn(async ({ where }: any) => monitores.filter((m) => casa(m, where))),
      findUnique: jest.fn(async ({ where }: any) => monitores.find((m) => m.id === where.id) ?? null),
      count: jest.fn(async ({ where }: any) => monitores.filter((m) => casa(m, where)).length),
    },
    interfone_Chamadas: {
      count: jest.fn(async ({ where }: any) => chamadas.filter((c) => casa(c, where)).length),
      create: jest.fn(async ({ data }: any) => {
        const c = { id: chamadas.length + 1, resultado: null, motivo_portaria: null, atendida_em: null, created_at: new Date(AGORA), ...data };
        chamadas.push(c);
        return c;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const c = chamadas.find((x) => x.id === where.id);
        Object.assign(c!, data);
        return c;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const alvo = chamadas.filter((c) => casa(c, where));
        alvo.forEach((c) => Object.assign(c, data));
        return { count: alvo.length };
      }),
      findUnique: jest.fn(async ({ where }: any) => comRel(chamadas.find((c) => c.id === where.id)!) ?? null),
      findMany: jest.fn(async ({ where, take }: any) => chamadas.filter((c) => casa(c, where)).slice(0, take).map(comRel)),
    },
  };
  return { prisma, cond, faciais, aptos, vinculos, usuarios, porteiros, moradores, monitores, chamadas, agenda };
}

function montar(banco = bancoFalso(), online = true, opcoes: { esperarSegundoPlano?: boolean; central?: boolean } = {}) {
  const push = {
    tocar: jest.fn(async () => ({ tocou: 1, semApp: 0, ids: [7] })),
    fim: jest.fn(async () => undefined),
    perdida: jest.fn(async () => undefined),
  };
  const voz = {
    portaria: jest.fn(async () => true),
    ia: jest.fn(async () => true),
    avisoIa: jest.fn(async () => true),
    dtmf: jest.fn(async () => true),
    encerrar: jest.fn(async () => true),
  };
  const realtime = {
    porteirosOnline: jest.fn(async () => online),
    emitirPortaria: jest.fn(),
    centralOnline: jest.fn(async () => opcoes.central ?? false),
    emitirCentral: jest.fn(),
  };
  const svc = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any);
  svc.agora = () => AGORA;
  svc.dormir = async () => undefined;
  // Por padrão os testes esperam o que o serviço dispara em segundo plano
  // (push, eventos do console) antes de conferir; os testes de "responde sem
  // esperar" desligam isto.
  if (opcoes.esperarSegundoPlano !== false) {
    for (const nome of ['novaChamadaFacial', 'evento', 'fecharOrfas'] as const) {
      const original = (svc as any)[nome].bind(svc);
      (svc as any)[nome] = async (...a: any[]) => {
        const r = await original(...a);
        await svc.ociosos();
        return r;
      };
    }
  }
  return { svc, push, voz, realtime, ...banco };
}

/** Deixa rodar o que o serviço disparou sem esperar (transferência em segundo plano, foto). */
const soltar = () => new Promise((r) => setImmediate(r));
const nunca = () => new Promise<any>(() => undefined);

describe('InterfoneService.novaChamadaFacial', () => {
  it('número sem unidade → nao_encontrado (sem tocar ninguém)', async () => {
    const { svc, push, chamadas } = montar();
    await expect(svc.novaChamadaFacial('fac-12', '999')).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
    expect(push.tocar).not.toHaveBeenCalled();
    expect(chamadas).toHaveLength(0);
  });

  it('número inválido → nao_encontrado', async () => {
    const { svc } = montar();
    await expect(svc.novaChamadaFacial('fac-12', '10a')).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
    await expect(svc.novaChamadaFacial('fac-12', '')).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
  });

  it('unidade fora dos blocos do facial → nao_encontrado', async () => {
    const { svc, push } = montar(bancoFalso({ facial: { interfone_blocos: '["B"]' } }));
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
    expect(push.tocar).not.toHaveBeenCalled();
  });

  it('módulo não contratado → indisponivel', async () => {
    const { svc } = montar(bancoFalso({ cond: { interfone_contratado: 0 } }));
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
  });

  it('módulo desligado pelo síndico, facial não habilitado, conta desconhecida → indisponivel', async () => {
    for (const banco of [bancoFalso({ cond: { interfone_ativo: 0 } }), bancoFalso({ facial: { interfone_habilitado: 0 } })]) {
      const { svc } = montar(banco);
      await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
    }
    const { svc } = montar();
    await expect(svc.novaChamadaFacial('fac-99', '106')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
    await expect(svc.novaChamadaFacial('mon-12', '106')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
  });

  it('conta nova sem hífen (fac12) e antiga (fac-12) são reconhecidas; mon12 não é facial', async () => {
    const { svc } = montar();
    await expect(svc.novaChamadaFacial('fac12', '106')).resolves.toMatchObject({ ok: true });
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toMatchObject({ ok: true });
    await expect(svc.novaChamadaFacial('mon12', '106')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
  });

  it('registros reconhece fac12 e fac-12', async () => {
    const { svc, faciais } = montar();
    await svc.registros([{ conta: 'fac12', registrado: true }]);
    expect(faciais[0].interfone_registrado).toBe(1);
    await svc.registros([{ conta: 'fac-12', registrado: false }]);
    expect(faciais[0].interfone_registrado).toBe(0);
  });

  it('cria a chamada chamando e toca os moradores com unidade, portão e condomínio', async () => {
    const { svc, push, chamadas } = montar();
    const r = await svc.novaChamadaFacial('fac-12', '106');
    expect(r).toEqual({ ok: true, id: 1, tipo: 'facial_unidade', estado: 'chamando', toque_s: 30, monitores: [] });
    expect(chamadas[0]).toMatchObject({
      id_condominio: 1,
      tipo: 'facial_unidade',
      estado: 'chamando',
      id_facial: 12,
      id_apartamento: 100,
      numero_discado: '106',
    });
    expect(push.tocar).toHaveBeenCalledWith(1, [7], {
      tipo: 'facial_unidade',
      unidade: 'Bloco A · Apto 106',
      portao: 'Portão social',
      condominio: 'Residencial Teste',
    });
  });

  it('7ª chamada do mesmo facial no mesmo minuto → limite', async () => {
    const banco = bancoFalso({
      aptos: Array.from({ length: 7 }, (_, i) => ({ id: 100 + i, id_condominio: 1, apto: `10${i}`, bloco: 'A', interfone_ramal: `10${i}` })),
    });
    const { svc } = montar(banco);
    for (let i = 0; i < 6; i++) {
      await expect(svc.novaChamadaFacial('fac-12', `10${i}`)).resolves.toMatchObject({ ok: true });
    }
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'limite' });
  });

  it('4ª chamada para a mesma unidade em 5 min → limite', async () => {
    const { svc } = montar();
    for (let i = 0; i < 3; i++) await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'limite' });
  });

  it('vínculo com vencimento passado toca (o vencimento de 45 dias do app é só exibição)', async () => {
    const banco = bancoFalso({
      vinculos: [
        { id_apto: 100, id_user: 7, vencimento: null },
        { id_apto: 100, id_user: 8, vencimento: new Date(Date.UTC(2026, 10, 20)) },
      ],
    });
    const { svc, push } = montar(banco);
    await svc.novaChamadaFacial('fac-12', '106');
    expect((push.tocar.mock.calls as any[])[0][1]).toEqual([7, 8]);
  });

  it('ninguém tocou (tocou===0) → voz.portaria e motivo_portaria=sem_app', async () => {
    const { svc, push, voz, realtime, chamadas } = montar();
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1 });
    const r = await svc.novaChamadaFacial('fac-12', '106');
    expect(r).toMatchObject({ ok: true, id: 1 });
    await soltar();
    expect(voz.portaria).toHaveBeenCalledWith(1);
    expect(chamadas[0]).toMatchObject({ motivo_portaria: 'sem_app', estado: 'portaria' });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', {
      id: 1,
      tipo: 'facial_unidade',
      unidade: 'Bloco A · Apto 106',
      motivo: 'sem_app',
      morador_nome: null,
      foto_url: null,
      portao: 'Portão social',
    });
  });

  it('interfone:chamada do facial transferido para a portaria leva portao com o nome do facial', async () => {
    const { svc, push, realtime } = montar();
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1 });
    await svc.novaChamadaFacial('fac-12', '106');
    await soltar();
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', expect.objectContaining({ id: 1, portao: 'Portão social' }));
  });

  it('ninguém tocou e não há porteiro online → grava sem_app mas não transfere', async () => {
    const { svc, push, voz, chamadas } = montar(bancoFalso(), false);
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 0 });
    await svc.novaChamadaFacial('fac-12', '106');
    await soltar();
    expect(voz.portaria).not.toHaveBeenCalled();
    expect(chamadas[0]).toMatchObject({ motivo_portaria: 'sem_app', estado: 'chamando' });
  });

  it('ninguém tocou mas a unidade tem monitor ativo → não transfere (o monitor toca)', async () => {
    const banco = bancoFalso();
    banco.monitores.push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Sala', senha: 'x', ativo: 1 });
    const { svc, push, voz } = montar(banco);
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 0 });
    const r = await svc.novaChamadaFacial('fac-12', '106');
    expect(r).toMatchObject({ ok: true, monitores: ['mon5'] });
    await soltar();
    expect(voz.portaria).not.toHaveBeenCalled();
  });

  it('dispara a foto sem esperar (falha da foto não derruba a chamada)', async () => {
    const { svc } = montar();
    svc.foto = { capturar: jest.fn(() => Promise.reject(new Error('offline'))) };
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toMatchObject({ ok: true });
    await soltar();
    expect(svc.foto.capturar).toHaveBeenCalledWith(1, expect.objectContaining({ id: 12 }));
  });

  it('responde ao serviço sem esperar o push (APNs lento não derruba a chamada)', async () => {
    const { svc, push, chamadas } = montar(bancoFalso(), true, { esperarSegundoPlano: false });
    push.tocar.mockImplementationOnce(nunca);
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({
      ok: true,
      id: 1,
      tipo: 'facial_unidade',
      estado: 'chamando',
      toque_s: 30,
      monitores: [],
    });
    expect(chamadas[0].estado).toBe('chamando');
  });

  it('número inexistente também conta para o limite por facial', async () => {
    const { svc } = montar();
    for (let i = 0; i < 5; i++) {
      await expect(svc.novaChamadaFacial('fac-12', `99${i}`)).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
    }
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toMatchObject({ ok: true });
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'limite' });
    // Passado o minuto, os erros saem da conta.
    svc.agora = () => AGORA + 61_000;
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toMatchObject({ ok: true });
  });

  it('toque fora da faixa vira o limite (15–60)', async () => {
    const { svc } = montar(bancoFalso({ cond: { interfone_toque_apto_s: 600 } }));
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toMatchObject({ toque_s: 60 });
  });
});

describe('InterfoneService.evento', () => {
  async function comChamada(banco = bancoFalso(), online = true) {
    const m = montar(banco, online);
    await m.svc.novaChamadaFacial('fac-12', '106');
    m.push.tocar.mockClear();
    return m;
  }

  it('toque_esgotado com transferir=0 → encerrar', async () => {
    const { svc, realtime } = await comChamada(bancoFalso({ cond: { interfone_transferir: 0 } }));
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
  });

  it('toque_esgotado sem porteiro online → encerrar', async () => {
    const { svc } = await comChamada(bancoFalso(), false);
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'encerrar' });
  });

  it('toque_esgotado com porteiro online → portaria, para o toque dos celulares e avisa o console', async () => {
    const { svc, push, realtime, chamadas } = await comChamada();
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'nao_atendeu' });
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', expect.objectContaining({ id: 1, motivo: 'nao_atendeu' }));
  });

  it('toque_esgotado responde portaria sem esperar o push fim', async () => {
    const m = montar(bancoFalso(), true, { esperarSegundoPlano: false });
    await m.svc.novaChamadaFacial('fac-12', '106');
    await m.svc.ociosos();
    m.push.fim.mockImplementationOnce(nunca);
    await expect(m.svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(m.chamadas[0].estado).toBe('portaria');
  });

  it('toque_esgotado mantém o motivo que já havia', async () => {
    const { svc, chamadas } = await comChamada();
    chamadas[0].motivo_portaria = 'recusou';
    await svc.evento(1, { evento: 'toque_esgotado' });
    expect(chamadas[0].motivo_portaria).toBe('recusou');
  });

  it('atendida grava quem atendeu, para os outros e avisa o console', async () => {
    const banco = bancoFalso({
      vinculos: [
        { id_apto: 100, id_user: 7, vencimento: null },
        { id_apto: 100, id_user: 8, vencimento: null },
      ],
    });
    const { svc, push, realtime, chamadas } = await comChamada(banco);
    await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 8 });
    expect(chamadas[0]).toMatchObject({
      estado: 'atendida',
      atendida_por_tipo: 'morador',
      atendida_por_id: 8,
      atendida_por_nome: 'Bruno Morador',
    });
    expect(chamadas[0].atendida_em).toEqual(new Date(AGORA));
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
  });

  it('atendida duas vezes → a segunda não sobrescreve', async () => {
    const { svc, push, chamadas } = await comChamada();
    await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
    push.fim.mockClear();
    await svc.evento(1, { evento: 'atendida', papel: 'portaria', uid: 3 });
    expect(chamadas[0]).toMatchObject({ atendida_por_tipo: 'morador', atendida_por_id: 7, atendida_por_nome: 'Ana Morador' });
    expect(push.fim).not.toHaveBeenCalled();
  });

  it('atendida pelo monitor IP grava tipo monitor e o nome do monitor', async () => {
    const banco = bancoFalso();
    banco.monitores.push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Monitor da sala', senha: 'x', ativo: 1 });
    const { svc, push, chamadas } = await comChamada(banco);
    await svc.evento(1, { evento: 'atendida', papel: 'monitor', uid: 5 });
    expect(chamadas[0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: 'monitor', atendida_por_id: 5, atendida_por_nome: 'Monitor da sala' });
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
  });

  it('reenvio do serviço: atendida repetida pelo mesmo papel/uid e encerrada repetida → 200 sem efeito', async () => {
    const { svc, push, realtime, chamadas } = await comChamada();
    await expect(svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 })).resolves.toEqual({ ok: true });
    const gravado = { ...chamadas[0] };
    push.fim.mockClear();
    realtime.emitirPortaria.mockClear();
    await expect(svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 })).resolves.toEqual({ ok: true });
    expect(chamadas[0]).toEqual(gravado);
    expect(push.fim).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();

    await expect(svc.evento(1, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 30 })).resolves.toEqual({ ok: true });
    const encerrada = { ...chamadas[0] };
    push.fim.mockClear();
    realtime.emitirPortaria.mockClear();
    for (let i = 0; i < 3; i++) {
      await expect(svc.evento(1, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 31 })).resolves.toEqual({ ok: true });
      await expect(svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 })).resolves.toEqual({ ok: true });
    }
    expect(chamadas[0]).toEqual(encerrada);
    expect(push.fim).not.toHaveBeenCalled();
    expect(push.perdida).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
  });

  it('encerrada nao_atendida reenviada não repete o aviso de perdida', async () => {
    const { svc, push } = await comChamada();
    await svc.evento(1, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    await svc.evento(1, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    expect(push.perdida).toHaveBeenCalledTimes(1);
    expect(push.fim).toHaveBeenCalledTimes(1);
  });

  it('atendida pela portaria grava o nome do porteiro', async () => {
    const { svc, chamadas } = await comChamada();
    await svc.evento(1, { evento: 'toque_esgotado' });
    await svc.evento(1, { evento: 'atendida', papel: 'portaria', uid: 3 });
    expect(chamadas[0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: 'portaria', atendida_por_nome: 'Carlos Porteiro' });
  });

  describe('atendida_por_nome (veio NULL numa chamada real)', () => {
    it('morador sem Users.name → nome do cadastro de morador no condomínio da chamada', async () => {
      const banco = bancoFalso();
      banco.usuarios[0].name = null;
      banco.moradores.push(
        { id: 1, id_user: 7, id_condominio: 2, nome: 'Ana de outro condomínio' },
        { id: 2, id_user: 7, id_condominio: 1, nome: 'Ana Souza' },
      );
      const { svc, chamadas } = await comChamada(banco);
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
      expect(chamadas[0].atendida_por_nome).toBe('Ana Souza');
    });

    it('Users.name em branco conta como sem nome', async () => {
      const banco = bancoFalso();
      banco.usuarios[0].name = '   ';
      banco.moradores.push({ id: 2, id_user: 7, id_condominio: 1, nome: ' Ana Souza ' });
      const { svc, chamadas } = await comChamada(banco);
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
      expect(chamadas[0].atendida_por_nome).toBe('Ana Souza');
    });

    it('sem nome no banco → usa o nome que o serviço de voz trouxe do token', async () => {
      const banco = bancoFalso();
      banco.usuarios[0].name = null;
      const { svc, chamadas } = await comChamada(banco);
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7, nome: '  Ana do Token  ' });
      expect(chamadas[0].atendida_por_nome).toBe('Ana do Token');
    });

    it('banco falhando na consulta do nome → nome do token, e a chamada fica atendida', async () => {
      const banco = bancoFalso();
      banco.prisma.users.findUnique.mockRejectedValueOnce(new Error('banco fora'));
      const { svc, chamadas } = await comChamada(banco);
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7, nome: 'Ana do Token' });
      expect(chamadas[0]).toMatchObject({ estado: 'atendida', atendida_por_nome: 'Ana do Token' });
    });

    it('o nome do banco vence o do token', async () => {
      const { svc, chamadas } = await comChamada();
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7, nome: 'Outro' });
      expect(chamadas[0].atendida_por_nome).toBe('Ana Morador');
    });

    it('porteiro fora de Funcionarios_Portaria → nome do token (cortado em 120)', async () => {
      const { svc, chamadas } = await comChamada();
      await svc.evento(1, { evento: 'toque_esgotado' });
      await svc.evento(1, { evento: 'atendida', papel: 'portaria', uid: 99, nome: 'P'.repeat(200) });
      expect(chamadas[0]).toMatchObject({ atendida_por_tipo: 'portaria', atendida_por_nome: 'P'.repeat(120) });
    });

    it('nome do token que não é texto é ignorado', async () => {
      const banco = bancoFalso();
      banco.usuarios[0].name = null;
      const { svc, chamadas } = await comChamada(banco);
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7, nome: 123 as any });
      expect(chamadas[0].atendida_por_nome).toBeNull();
    });
  });

  it('encerrada nao_atendida de facial → grava, para tudo e manda perdida com a hora de Brasília', async () => {
    const { svc, push, realtime, chamadas } = await comChamada();
    await expect(svc.evento(1, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 })).resolves.toEqual({ ok: true });
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
    expect(push.perdida).toHaveBeenCalledWith(1, [7], '14:05');
  });

  it('encerrada cancelada (visitante desligou) → para tudo sem aviso de perdida', async () => {
    const { svc, push, realtime } = await comChamada();
    await svc.evento(1, { evento: 'encerrada', resultado: 'cancelada', duracao_s: 4 });
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
    expect(push.perdida).not.toHaveBeenCalled();
  });

  it('encerrada repetida não regrava nem reenvia', async () => {
    const { svc, push, chamadas } = await comChamada();
    await svc.evento(1, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 40 });
    push.fim.mockClear();
    await svc.evento(1, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    expect(chamadas[0]).toMatchObject({ resultado: 'atendida_morador', duracao_s: 40 });
    expect(push.fim).not.toHaveBeenCalled();
    expect(push.perdida).not.toHaveBeenCalled();
  });

  it('evento ou resultado inválido → 400; chamada inexistente → 404', async () => {
    const { svc } = await comChamada();
    await expect(svc.evento(1, { evento: 'outro' } as any)).rejects.toMatchObject({ status: 400 });
    await expect(svc.evento(1, { evento: 'encerrada', resultado: 'xpto', duracao_s: 1 } as any)).rejects.toMatchObject({ status: 400 });
    await expect(svc.evento(1, { evento: 'atendida', papel: 'admin', uid: 1 } as any)).rejects.toMatchObject({ status: 400 });
    await expect(svc.evento(99, { evento: 'toque_esgotado' })).rejects.toMatchObject({ status: 404 });
  });
});

describe('InterfoneService — rotas internas do serviço de voz', () => {
  it('dadosParaServico devolve tipo, estado, condomínio, toques e monitores', async () => {
    const banco = bancoFalso();
    banco.monitores.push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Sala', senha: 'x', ativo: 1 });
    const { svc } = montar(banco);
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.dadosParaServico(1)).resolves.toEqual({
      id: 1,
      tipo: 'facial_unidade',
      estado: 'chamando',
      // 12/12 (C27): o voz limita as sessões de IA por condomínio.
      id_condominio: 1,
      toque_s: 30,
      toque_portaria_s: 45,
      monitores: ['mon5'],
    });
    await expect(svc.dadosParaServico(99)).rejects.toMatchObject({ status: 404 });
  });

  it('dadosParaServico: monitores também tocam quando a portaria liga para a unidade', async () => {
    const banco = bancoFalso();
    banco.monitores.push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Sala', senha: 'x', ativo: 1 });
    banco.chamadas.push(
      { id: 1, id_condominio: 1, tipo: 'portaria_unidade', estado: 'chamando', id_apartamento: 100, created_at: new Date(AGORA) },
      { id: 2, id_condominio: 1, tipo: 'unidade_portaria', estado: 'portaria', id_apartamento: 100, created_at: new Date(AGORA) },
    );
    const { svc } = montar(banco);
    await expect(svc.dadosParaServico(1)).resolves.toMatchObject({ tipo: 'portaria_unidade', monitores: ['mon5'] });
    await expect(svc.dadosParaServico(2)).resolves.toMatchObject({ tipo: 'unidade_portaria', monitores: [] });
  });

  it('contas: faciais habilitados (dtmf info para Intelbras/Dahua, rfc4733 para os demais) e monitores', async () => {
    const banco = bancoFalso();
    banco.faciais.push({ ...banco.faciais[0], id: 13, fabricante: 'dahua' }, { ...banco.faciais[0], id: 14, fabricante: 'hikvision' });
    banco.monitores.push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Sala', senha: 'm0n', ativo: 1 });
    const { svc } = montar(banco);
    const r = await svc.contas();
    expect(r.faciais).toEqual([
      { conta: 'fac12', senha: 's3nha', id_condominio: 1, dtmf_modo: 'info' },
      { conta: 'fac13', senha: 's3nha', id_condominio: 1, dtmf_modo: 'info' },
      { conta: 'fac14', senha: 's3nha', id_condominio: 1, dtmf_modo: 'rfc4733' },
    ]);
    expect(r.monitores).toEqual([{ conta: 'mon5', senha: 'm0n', id_condominio: 1, id_apartamento: 100 }]);
  });

  it('registros grava interfone_registrado e a hora só quando passa a 1', async () => {
    const { svc, faciais } = montar();
    await svc.registros([{ conta: 'fac-12', registrado: true }, { conta: 'lixo', registrado: true }]);
    expect(faciais[0]).toMatchObject({ interfone_registrado: 1, interfone_registrado_em: new Date(AGORA) });
    const antes = faciais[0].interfone_registrado_em;
    svc.agora = () => AGORA + 60_000;
    await svc.registros([{ conta: 'fac-12', registrado: true }]);
    expect(faciais[0].interfone_registrado_em).toBe(antes);
    await svc.registros([{ conta: 'fac-12', registrado: false }]);
    expect(faciais[0].interfone_registrado).toBe(0);
  });

  it('registros em lote; facial que saiu da lista (desabilitado) volta a 0', async () => {
    const banco = bancoFalso();
    banco.faciais.push({ ...banco.faciais[0], id: 13, interfone_registrado: 1 }, { ...banco.faciais[0], id: 14, interfone_registrado: 1 });
    const { svc, faciais, prisma } = montar(banco);
    const r = await svc.registros([
      { conta: 'fac-12', registrado: true },
      { conta: 'fac-13', registrado: false },
    ]);
    expect(faciais.map((f) => f.interfone_registrado)).toEqual([1, 0, 0]);
    expect(r).toEqual({ ok: true, atualizados: 3 });
    expect(prisma.facial_Devices.updateMany).toHaveBeenCalledTimes(3);
  });

  it('C23 (12/12): troca de IP do registro de um facial vira auditoria INTERFONE_CONTATO_TROCOU no condomínio dele', async () => {
    const banco = bancoFalso();
    const { push, voz, realtime } = montar(banco);
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const svc = new InterfoneService(banco.prisma, push as any, voz as any, realtime as any, undefined, undefined, undefined, auditoria as any);
    svc.agora = () => AGORA;
    await svc.registros([{ conta: 'fac12', registrado: true }], [
      { conta: 'fac12', de: '200.1.2.3', para: '45.6.7.8' },
      { conta: 'fac99', de: '1.1.1.1', para: '2.2.2.2' }, // facial que não existe: ignorado
      { conta: 'lixo', de: 'x', para: 'y' } as any,
      { conta: 'fac12', de: '200.1.2.3', para: 'não é IP' },
    ]);
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
    expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
      id_condominio: 1,
      acao: 'INTERFONE_CONTATO_TROCOU',
      modulo: 'interfone',
      entidade_id: 12,
      autor_tipo: 'sistema',
      detalhes: { conta: 'fac12', ip_anterior: '200.1.2.3', ip_novo: '45.6.7.8' },
    }));
    // Sem trocas (voz antigo) nada muda.
    await svc.registros([{ conta: 'fac12', registrado: true }]);
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });
});

describe('InterfoneService.fecharOrfas (serviço de voz reiniciou e perdeu o encerrada)', () => {
  it('fecha como falha as chamadas além do prazo do estado, para o toque e avisa o console', async () => {
    const { svc, push, realtime, chamadas } = montar();
    await svc.novaChamadaFacial('fac-12', '106'); // id 1, chamando
    await svc.novaChamadaFacial('fac-12', '106'); // id 2, atendida
    await svc.evento(2, { evento: 'atendida', papel: 'morador', uid: 7 });
    await svc.novaChamadaFacial('fac-12', '106'); // id 3, já encerrada
    await svc.evento(3, { evento: 'encerrada', resultado: 'cancelada', duracao_s: 2 });
    push.fim.mockClear();
    realtime.emitirPortaria.mockClear();

    svc.agora = () => AGORA + 7 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(2);
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
    expect(chamadas[1]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
    expect(chamadas[2]).toMatchObject({ resultado: 'cancelada' });
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 2 });
    expect(push.perdida).not.toHaveBeenCalled();
  });

  it('prazo por estado (pior caso + 60 s): chamando > 3 min, portaria > 4 min, atendida > 7 min', async () => {
    const { svc, chamadas } = montar();
    await svc.novaChamadaFacial('fac-12', '106'); // 1 chamando
    await svc.novaChamadaFacial('fac-12', '106'); // 2 portaria
    await svc.evento(2, { evento: 'toque_esgotado' });
    await svc.novaChamadaFacial('fac-12', '106'); // 3 atendida
    await svc.evento(3, { evento: 'atendida', papel: 'morador', uid: 7 });

    svc.agora = () => AGORA + 3 * 60_000;
    await expect(svc.fecharOrfas()).resolves.toBe(0);
    svc.agora = () => AGORA + 3 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas.map((c) => c.estado)).toEqual(['encerrada', 'portaria', 'atendida']);
    svc.agora = () => AGORA + 4 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas[2].estado).toBe('atendida');
    // Sem passar pela IA, a atendida continua com o prazo da Entrega 1.
    svc.agora = () => AGORA + 7 * 60_000;
    await expect(svc.fecharOrfas()).resolves.toBe(0);
    svc.agora = () => AGORA + 7 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas.every((c) => c.resultado === 'falha')).toBe(true);
  });

  it('ligação originada não atendida: falha em toque + 25 s (unidade: toque_apto; portaria: toque_portaria) e encerra no serviço', async () => {
    const { svc, push, voz, realtime, chamadas } = montar();
    chamadas.push(
      { id: 1, id_condominio: 1, tipo: 'portaria_unidade', estado: 'chamando', id_apartamento: 100, created_at: new Date(AGORA) },
      { id: 2, id_condominio: 1, tipo: 'unidade_portaria', estado: 'portaria', id_apartamento: 100, created_at: new Date(AGORA) },
      { id: 3, id_condominio: 1, tipo: 'unidade_portaria', estado: 'atendida', id_apartamento: 100, created_at: new Date(AGORA) },
    );
    svc.agora = () => AGORA + 55_000;
    await expect(svc.fecharOrfas()).resolves.toBe(0);
    svc.agora = () => AGORA + 55_001; // 30 + 25
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
    expect(voz.encerrar).toHaveBeenCalledWith(1);
    svc.agora = () => AGORA + 70_001; // 45 + 25
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(voz.encerrar).toHaveBeenCalledWith(2);
    expect(chamadas[1]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
    expect(chamadas[2].estado).toBe('atendida');
  });

  it('toque_esgotado com a chamada do facial já na portaria responde portaria', async () => {
    const { svc, chamadas } = montar();
    await svc.novaChamadaFacial('fac-12', '106');
    chamadas[0].estado = 'portaria';
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
  });

  it('encerrarComo com leitura velha (atendida entre a leitura e a escrita) não sobrescreve', async () => {
    const { svc, chamadas } = montar();
    await svc.novaChamadaFacial('fac-12', '106');
    const lida = await svc.carregar(1);
    await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
    await expect(svc.encerrarComo(lida!, 'recusada')).resolves.toBe(false);
    expect(chamadas[0]).toMatchObject({ estado: 'atendida', resultado: null });
  });

  it('rotina de órfãs não fecha a chamada que mudou de estado depois da leitura', async () => {
    const { svc, prisma, chamadas } = montar();
    await svc.novaChamadaFacial('fac-12', '106');
    svc.agora = () => AGORA + 3 * 60_000 + 1;
    const original = prisma.interfone_Chamadas.findMany.getMockImplementation();
    prisma.interfone_Chamadas.findMany.mockImplementationOnce(async (a: any) => {
      const r = await original(a);
      chamadas[0].estado = 'atendida'; // atendida logo depois da leitura
      return r;
    });
    await expect(svc.fecharOrfas()).resolves.toBe(0);
    expect(chamadas[0].estado).toBe('atendida');
  });

  it('reserva vale só no estado em que foi feita e é liberada ao transferir', async () => {
    const { svc } = montar();
    expect(await svc.reservar(1, 'morador:7', 'chamando', AGORA)).toBe(true);
    expect(await svc.reservar(1, 'morador:8', 'chamando', AGORA)).toBe(false);
    expect(await svc.reservar(1, 'portaria:3', 'portaria', AGORA)).toBe(true);
    await svc.liberarReserva(1, 'morador:7'); // não é dele: nada
    expect(await svc.reservar(1, 'portaria:4', 'portaria', AGORA)).toBe(false);
    await svc.liberarReserva(1);
    expect(await svc.reservar(1, 'portaria:4', 'portaria', AGORA)).toBe(true);
  });

  it('grava em tocou_ids os usuários em que o toque saiu', async () => {
    const { svc, push, chamadas } = montar();
    push.tocar.mockResolvedValueOnce({ tocou: 1, semApp: 1, ids: [7] } as any);
    await svc.novaChamadaFacial('fac-12', '106');
    expect(JSON.parse(chamadas[0].tocou_ids)).toEqual([7]);
  });
});

describe('InterfoneService — destino da portaria (local ou central)', () => {
  // AGORA é sexta (dia 5) às 14:05 em Brasília.
  const FAIXA_CENTRAL = { id: 1, id_condominio: 1, dia_semana: 5, inicio: '00:00', fim: '24:00', destino: 'central' };
  const FAIXA_LOCAL = { ...FAIXA_CENTRAL, destino: 'local' };
  const comCentral = (cond: Partial<Linha> = {}, agenda: Linha[] = [FAIXA_CENTRAL]) =>
    bancoFalso({ cond: { central_contratada: 1, interfone_numero_portaria: '0', ...cond }, agenda });
  const EVENTO_CENTRAL = {
    id: 1,
    tipo: 'facial_unidade',
    unidade: 'Bloco A · Apto 106',
    morador_nome: null,
    foto_url: null,
    id_condominio: 1,
    condominio: 'Residencial Teste',
    portao: 'Portão social',
    criada_em: new Date(AGORA).toISOString(),
  };
  const chamadasNaPortaria = (realtime: { emitirPortaria: jest.Mock }) =>
    realtime.emitirPortaria.mock.calls.filter((c: any[]) => c[1] === 'interfone:chamada');

  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    warn.mockRestore();
    log.mockRestore();
  });
  const registrouSemOperador = () => warn.mock.calls.some((c: any[]) => String(c[0]).includes('[central] sem_operador'));

  it('central_contratada=0: toque esgotado segue a regra de hoje', async () => {
    const banco = bancoFalso({ cond: { central_contratada: 0, interfone_transferir: 0 }, agenda: [FAIXA_CENTRAL] });
    const { svc, realtime, prisma, chamadas } = montar(banco, true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(chamadas[0].estado).toBe('chamando');
    expect(realtime.emitirCentral).not.toHaveBeenCalled();
    expect(chamadasNaPortaria(realtime)).toHaveLength(0);
    // Sem central contratada nem se consulta a agenda.
    expect(prisma.portaria_Agenda.findMany).not.toHaveBeenCalled();
    expect(realtime.centralOnline).not.toHaveBeenCalled();
  });

  it('destino central com interfone_transferir=0 transfere mesmo assim e emite na sala central', async () => {
    const { svc, realtime, push, chamadas } = montar(comCentral({ interfone_transferir: 0 }), false, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'nao_atendeu' });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', { ...EVENTO_CENTRAL, motivo: 'nao_atendeu' });
    // Porteiro offline: nada na sala do prédio.
    expect(chamadasNaPortaria(realtime)).toHaveLength(0);
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
  });

  it('destino central com porteiro online emite nas duas salas', async () => {
    const { svc, realtime } = montar(comCentral(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', {
      id: 1,
      tipo: 'facial_unidade',
      unidade: 'Bloco A · Apto 106',
      motivo: 'nao_atendeu',
      morador_nome: null,
      foto_url: null,
      portao: 'Portão social',
    });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', { ...EVENTO_CENTRAL, motivo: 'nao_atendeu' });
  });

  it('central contratada em horário local: transferir=0 não impede levar ao console do prédio', async () => {
    const { svc, realtime, chamadas } = montar(comCentral({ interfone_transferir: 0 }, [FAIXA_LOCAL]), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'nao_atendeu' });
    expect(chamadasNaPortaria(realtime)).toHaveLength(1);
    expect(realtime.emitirCentral).not.toHaveBeenCalledWith('interfone:chamada', expect.anything());
  });

  it('condomínio da central consulta o porteiro online uma vez só por decisão', async () => {
    for (const agenda of [[FAIXA_CENTRAL], [FAIXA_LOCAL]]) {
      const { svc, realtime } = montar(comCentral({}, agenda), true, { central: true });
      await svc.novaChamadaFacial('fac-12', '106');
      realtime.porteirosOnline.mockClear();
      await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
      expect(realtime.porteirosOnline).toHaveBeenCalledTimes(1);
    }
    const { svc, realtime } = montar(comCentral(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '0');
    expect(realtime.porteirosOnline).toHaveBeenCalledTimes(1);
  });

  it('destino central com porteiro online e central vazia ainda vai para a portaria do prédio', async () => {
    const { svc, realtime } = montar(comCentral(), true, { central: false });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(chamadasNaPortaria(realtime)).toHaveLength(1);
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', expect.objectContaining({ id: 1 }));
  });

  it('destino central sem ninguém online encerra e registra sem_operador', async () => {
    // Sem faixa na agenda e sem porteiro: a salvaguarda manda para a central, que também está vazia.
    const { svc, realtime, chamadas } = montar(comCentral({}, []), false, { central: false });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(chamadas[0].estado).toBe('chamando');
    expect(realtime.emitirCentral).not.toHaveBeenCalledWith('interfone:chamada', expect.anything());
    expect(warn).toHaveBeenCalledWith('[central] sem_operador condominio=1 chamada=1');
    const emf = log.mock.calls.map((c: any[]) => JSON.parse(c[0])).find((j: any) => j.CentralSemOperador === 1);
    expect(emf).toEqual({
      _aws: {
        Timestamp: AGORA,
        CloudWatchMetrics: [{ Namespace: 'Prestare/Interfone', Dimensions: [[]], Metrics: [{ Name: 'CentralSemOperador', Unit: 'Count' }] }],
      },
      CentralSemOperador: 1,
      condominio: 1,
      chamada: 1,
    });
  });

  it('agenda ilegível em condomínio da central: toca em todo lugar (central)', async () => {
    const banco = comCentral({ interfone_transferir: 0 }, []);
    banco.prisma.portaria_Agenda.findMany.mockRejectedValueOnce(new Error('banco fora'));
    const { svc, realtime } = montar(banco, true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
    expect(chamadasNaPortaria(realtime)).toHaveLength(1);
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', expect.objectContaining({ id: 1 }));
  });

  it('todos recusaram em condomínio central vai para a central', async () => {
    const { svc, realtime, voz, chamadas } = montar(comCentral({ interfone_transferir: 0 }), false, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    chamadas[0].recusas = JSON.stringify([7]);
    await svc.avaliarRecusas(1);
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'recusou' });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', { ...EVENTO_CENTRAL, motivo: 'recusou' });
    expect(voz.portaria).toHaveBeenCalledWith(1);
    expect(voz.encerrar).not.toHaveBeenCalled();
  });

  it('todos recusaram em condomínio central sem ninguém online: recusada e registra sem_operador', async () => {
    const { svc, realtime, voz, chamadas } = montar(comCentral(), false, { central: false });
    await svc.novaChamadaFacial('fac-12', '106');
    chamadas[0].recusas = JSON.stringify([7]);
    await svc.avaliarRecusas(1);
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'recusada' });
    expect(voz.encerrar).toHaveBeenCalledWith(1);
    expect(voz.portaria).not.toHaveBeenCalled();
    expect(realtime.emitirCentral).not.toHaveBeenCalledWith('interfone:chamada', expect.anything());
    expect(registrouSemOperador()).toBe(true);
  });

  it('sem app em condomínio central com interfone_transferir=0 vai para a central', async () => {
    const { svc, push, voz, realtime, chamadas } = montar(comCentral({ interfone_transferir: 0 }), false, { central: true });
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1, ids: [] } as any);
    await svc.novaChamadaFacial('fac-12', '106');
    await soltar();
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'sem_app' });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', { ...EVENTO_CENTRAL, motivo: 'sem_app' });
    expect(voz.portaria).toHaveBeenCalledWith(1);
  });

  it('sem app em condomínio central sem ninguém online: segue tocando e só o toque esgotado registra sem_operador', async () => {
    const { svc, push, voz, chamadas } = montar(comCentral(), false, { central: false });
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1, ids: [] } as any);
    await svc.novaChamadaFacial('fac-12', '106');
    await soltar();
    expect(chamadas[0]).toMatchObject({ estado: 'chamando', motivo_portaria: 'sem_app' });
    expect(voz.portaria).not.toHaveBeenCalled();
    expect(registrouSemOperador()).toBe(false);
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(warn.mock.calls.filter((c: any[]) => String(c[0]).includes('[central] sem_operador'))).toHaveLength(1);
  });

  it('discar o número da portaria cria facial_portaria em estado portaria sem apartamento', async () => {
    // Central contratada, horário local e porteiro no console: toca só no prédio.
    const { svc, push, realtime, chamadas } = montar(comCentral({}, [FAIXA_LOCAL]), true, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({
      ok: true,
      id: 1,
      tipo: 'facial_portaria',
      estado: 'portaria',
      toque_s: 0,
      monitores: [],
    });
    expect(chamadas[0]).toMatchObject({
      id_condominio: 1,
      tipo: 'facial_portaria',
      estado: 'portaria',
      id_facial: 12,
      numero_discado: '0',
      motivo_portaria: 'portaria',
    });
    expect(chamadas[0].id_apartamento ?? null).toBeNull();
    expect(push.tocar).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:chamada', {
      id: 1,
      tipo: 'facial_portaria',
      unidade: '',
      motivo: 'portaria',
      morador_nome: null,
      foto_url: null,
      portao: 'Portão social',
    });
    expect(realtime.emitirCentral).not.toHaveBeenCalled();
    await expect(svc.dadosParaServico(1)).resolves.toEqual({
      id: 1,
      tipo: 'facial_portaria',
      estado: 'portaria',
      id_condominio: 1,
      toque_s: 0,
      toque_portaria_s: 45,
      monitores: [],
    });
  });

  it('número da portaria em horário da central toca na central (e não no prédio sem porteiro)', async () => {
    const { svc, realtime } = montar(comCentral(), false, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toMatchObject({ ok: true, tipo: 'facial_portaria', estado: 'portaria' });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:chamada', {
      ...EVENTO_CENTRAL,
      tipo: 'facial_portaria',
      unidade: '',
      motivo: 'portaria',
    });
    expect(chamadasNaPortaria(realtime)).toHaveLength(0);
  });

  it('sem central contratada, discar o número da portaria segue o caminho do ramal como antes', async () => {
    // Sem unidade com esse ramal: nao_encontrado, mesmo com porteiro no console.
    const { svc, push, realtime, chamadas, prisma } = montar(bancoFalso({ cond: { interfone_numero_portaria: '0' } }), true, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
    expect(chamadas).toHaveLength(0);
    expect(push.tocar).not.toHaveBeenCalled();
    expect(realtime.emitirPortaria).not.toHaveBeenCalled();
    expect(realtime.emitirCentral).not.toHaveBeenCalled();
    expect(realtime.centralOnline).not.toHaveBeenCalled();
    expect(prisma.portaria_Agenda.findMany).not.toHaveBeenCalled();

    // Unidade com ramal igual ao número da portaria continua sendo chamada.
    const banco = bancoFalso({
      cond: { interfone_numero_portaria: '0' },
      aptos: [{ id: 100, id_condominio: 1, apto: '0', bloco: 'A', interfone_ramal: '0' }],
    });
    const comRamal = montar(banco, true, { central: true });
    await expect(comRamal.svc.novaChamadaFacial('fac-12', '0')).resolves.toMatchObject({ ok: true, tipo: 'facial_unidade', estado: 'chamando' });
    expect(comRamal.chamadas[0]).toMatchObject({ tipo: 'facial_unidade', id_apartamento: 100 });
  });

  it('número da portaria indisponível conta para o limite por facial (rediscar sem ninguém online)', async () => {
    const { svc } = montar(comCentral(), false, { central: false });
    for (let i = 0; i < 6; i++) {
      await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
    }
    await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({ ok: false, motivo: 'limite' });
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({ ok: false, motivo: 'limite' });
    // Passado o minuto, as tentativas saem da conta.
    svc.agora = () => AGORA + 61_000;
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toMatchObject({ ok: true });
  });

  it('número da portaria sem ninguém online responde indisponivel', async () => {
    const central = montar(comCentral(), false, { central: false });
    await expect(central.svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({ ok: false, motivo: 'indisponivel' });
    expect(central.chamadas).toHaveLength(0);
    expect(registrouSemOperador()).toBe(true);
  });

  it('ramal comum continua facial_unidade', async () => {
    const { svc, push, chamadas } = montar(comCentral(), true, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '106')).resolves.toEqual({
      ok: true,
      id: 1,
      tipo: 'facial_unidade',
      estado: 'chamando',
      toque_s: 30,
      monitores: [],
    });
    expect(chamadas[0]).toMatchObject({ tipo: 'facial_unidade', estado: 'chamando', id_apartamento: 100 });
    expect(push.tocar).toHaveBeenCalled();
  });

  it('operador da central atende: grava o nome do operador e aceita atendida_central', async () => {
    const { svc, chamadas } = montar(comCentral(), false, { central: true });
    await svc.novaChamadaFacial('fac-12', '0');
    await svc.evento(1, { evento: 'atendida', papel: 'central', uid: 21 });
    expect(chamadas[0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: 'central', atendida_por_id: 21, atendida_por_nome: 'Olga Central' });
    await expect(svc.evento(1, { evento: 'encerrada', resultado: 'atendida_central', duracao_s: 20 })).resolves.toEqual({ ok: true });
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'atendida_central' });
  });

  it('fim da chamada sai também na sala central (só em condomínio da central)', async () => {
    const central = montar(comCentral(), true, { central: true });
    await central.svc.novaChamadaFacial('fac-12', '106');
    await central.svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
    expect(central.realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id: 1 });
    await central.svc.novaChamadaFacial('fac-12', '106');
    await central.svc.evento(2, { evento: 'encerrada', resultado: 'cancelada', duracao_s: 3 });
    expect(central.realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id: 2 });

    const local = montar(bancoFalso(), true, { central: true });
    await local.svc.novaChamadaFacial('fac-12', '106');
    await local.svc.evento(1, { evento: 'encerrada', resultado: 'cancelada', duracao_s: 3 });
    expect(local.realtime.emitirCentral).not.toHaveBeenCalled();
  });
});

describe('InterfoneService — portaria virtual (IA no portão)', () => {
  // AGORA é sexta (dia 5) às 14:05 em Brasília.
  const FAIXA_CENTRAL = { id: 1, id_condominio: 1, dia_semana: 5, inicio: '00:00', fim: '24:00', destino: 'central' };
  const FAIXA_LOCAL = { ...FAIXA_CENTRAL, destino: 'local' };
  /** Central contratada + IA ligada no condomínio 1 (a lista da API vem do beforeEach). */
  const comIa = (cond: Partial<Linha> = {}, agenda: Linha[] = [FAIXA_CENTRAL]) =>
    bancoFalso({ cond: { central_contratada: 1, interfone_numero_portaria: '0', ia_portao_ativa: 1, ...cond }, agenda });
  const EVENTO_IA = {
    id: 1,
    tipo: 'facial_unidade',
    unidade: 'Bloco A · Apto 106',
    morador_nome: null,
    foto_url: null,
    id_condominio: 1,
    condominio: 'Residencial Teste',
    portao: 'Portão social',
    criada_em: new Date(AGORA).toISOString(),
    ia_iniciada_em: new Date(AGORA).toISOString(),
  };
  const eventos = (fn: jest.Mock, nome: string) => fn.mock.calls.filter((c: any[]) => c[c.length - 2] === nome);

  const ENV = 'IA_PORTAO_CONDOMINIOS';
  const envAntes = process.env[ENV];
  let warn: jest.SpyInstance;
  let log: jest.SpyInstance;
  beforeEach(() => {
    process.env[ENV] = '1';
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    if (envAntes === undefined) delete process.env[ENV];
    else process.env[ENV] = envAntes;
    warn.mockRestore();
    log.mockRestore();
  });
  const registrouSemOperador = () => warn.mock.calls.some((c: any[]) => String(c[0]).includes('[central] sem_operador'));

  it('toque esgotado com IA e sem porteiro → proximo ia, estado ia, sem interfone:chamada na central', async () => {
    // Operador humano conectado na central não conta: a central é operada só pela IA.
    const { svc, push, realtime, chamadas } = montar(comIa({ interfone_transferir: 0 }), false, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'ia' });
    expect(chamadas[0]).toMatchObject({
      estado: 'ia',
      motivo_portaria: 'nao_atendeu',
      destino: 'central',
      ia_iniciada_em: new Date(AGORA),
    });
    expect(eventos(realtime.emitirCentral, 'interfone:chamada')).toHaveLength(0);
    expect(eventos(realtime.emitirPortaria, 'interfone:chamada')).toHaveLength(0);
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:ia', { ...EVENTO_IA, motivo: 'nao_atendeu' });
    // Os celulares param, como na portaria.
    expect(push.fim).toHaveBeenCalledWith(1, [7]);
    expect(registrouSemOperador()).toBe(false);
    // O serviço de voz lê o estado no GET da chamada.
    await expect(svc.dadosParaServico(1)).resolves.toMatchObject({ estado: 'ia', tipo: 'facial_unidade' });
  });

  it('toque esgotado com IA sem porteiro nem operador → ia (não encerra nem registra sem_operador)', async () => {
    const { svc, realtime, chamadas } = montar(comIa(), false, { central: false });
    await svc.novaChamadaFacial('fac-12', '106');
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'ia' });
    expect(chamadas[0].estado).toBe('ia');
    expect(realtime.centralOnline).not.toHaveBeenCalled();
    expect(registrouSemOperador()).toBe(false);
  });

  it('toque esgotado responde ia sem esperar o push fim', async () => {
    const m = montar(comIa(), false, { esperarSegundoPlano: false });
    await m.svc.novaChamadaFacial('fac-12', '106');
    await m.svc.ociosos();
    m.push.fim.mockImplementationOnce(nunca);
    await expect(m.svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'ia' });
    expect(m.chamadas[0].estado).toBe('ia');
  });

  it('com IA e porteiro online → portaria no prédio (a central humana não recebe)', async () => {
    for (const agenda of [[FAIXA_CENTRAL], [FAIXA_LOCAL]]) {
      const { svc, realtime, chamadas } = montar(comIa({}, agenda), true, { central: true });
      await svc.novaChamadaFacial('fac-12', '106');
      await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'portaria' });
      expect(chamadas[0]).toMatchObject({ estado: 'portaria', motivo_portaria: 'nao_atendeu', destino: 'local' });
      expect(chamadas[0].ia_iniciada_em ?? null).toBeNull();
      expect(eventos(realtime.emitirPortaria, 'interfone:chamada')).toHaveLength(1);
      expect(eventos(realtime.emitirCentral, 'interfone:chamada')).toHaveLength(0);
      expect(eventos(realtime.emitirCentral, 'interfone:ia')).toHaveLength(0);
    }
  });

  it('portaria_esgotada com IA → ia e o console do prédio para de tocar', async () => {
    const { svc, realtime, chamadas } = montar(comIa(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await svc.evento(1, { evento: 'toque_esgotado' });
    realtime.emitirPortaria.mockClear();
    await expect(svc.evento(1, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'ia' });
    expect(chamadas[0]).toMatchObject({ estado: 'ia', destino: 'central', motivo_portaria: 'nao_atendeu', ia_iniciada_em: new Date(AGORA) });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:ia', { ...EVENTO_IA, motivo: 'nao_atendeu' });
  });

  it('porteiro que entrou no fim do toque da portaria (a API já gravou ia) → atendida aceito e o card da IA sai da central', async () => {
    // A resposta do portaria_esgotada chega ao voz fora da fila: quem entrou antes fica com a chamada.
    const { svc, realtime, chamadas } = montar(comIa(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await svc.evento(1, { evento: 'toque_esgotado' });
    await svc.evento(1, { evento: 'portaria_esgotada' });
    expect(chamadas[0].estado).toBe('ia');
    realtime.emitirCentral.mockClear();
    await expect(svc.evento(1, { evento: 'atendida', papel: 'portaria', uid: 3 })).resolves.toEqual({ ok: true });
    expect(chamadas[0]).toMatchObject({
      estado: 'atendida',
      atendida_por_tipo: 'portaria',
      atendida_por_id: 3,
      atendida_por_nome: 'Carlos Porteiro',
      atendida_em: new Date(AGORA),
    });
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id: 1 });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(1, 'interfone:fim', { id: 1 });
  });

  it('portaria_esgotada com IA vale para o facial_portaria (o visitante discou o console, 00, e o porteiro não atendeu)', async () => {
    const { svc, chamadas } = montar(comIa(), true, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '00')).resolves.toMatchObject({ estado: 'portaria' });
    await expect(svc.evento(1, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'ia' });
    expect(chamadas[0]).toMatchObject({ tipo: 'facial_portaria', estado: 'ia', destino: 'central', motivo_portaria: 'portaria' });
  });

  it('R-emerg: ia_lotada com porteiro online → portaria (estado volta, sem ia_iniciada_em) e o console toca', async () => {
    const { svc, realtime, chamadas } = montar(comIa(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await svc.evento(1, { evento: 'toque_esgotado' });
    await svc.evento(1, { evento: 'portaria_esgotada' });
    expect(chamadas[0].estado).toBe('ia');
    realtime.emitirPortaria.mockClear();
    await expect(svc.evento(1, { evento: 'ia_lotada' } as any)).resolves.toEqual({ proximo: 'portaria' });
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', destino: 'local' });
    expect(chamadas[0].ia_iniciada_em ?? null).toBeNull();
    expect(eventos(realtime.emitirPortaria, 'interfone:chamada')).toHaveLength(1);
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id: 1 });
  });

  it('R-emerg: ia_lotada sem porteiro online (ou fora de ia) → encerrar, nada muda', async () => {
    const { svc, realtime, chamadas } = montar(comIa(), false, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    await svc.evento(1, { evento: 'toque_esgotado' });
    expect(chamadas[0].estado).toBe('ia');
    await expect(svc.evento(1, { evento: 'ia_lotada' } as any)).resolves.toEqual({ proximo: 'encerrar' });
    expect(chamadas[0].estado).toBe('ia');
    realtime.porteirosOnline.mockResolvedValue(true);
    await svc.evento(1, { evento: 'encerrada', resultado: 'nao_atendida', duracao_s: 0 });
    await expect(svc.evento(1, { evento: 'ia_lotada' } as any)).resolves.toEqual({ proximo: 'encerrar' });
  });

  it('portaria_esgotada sem IA → encerrar (nada muda)', async () => {
    const semIa = [
      comIa({ ia_portao_ativa: 0 }),
      bancoFalso({ cond: { central_contratada: 1, interfone_numero_portaria: '0' }, agenda: [FAIXA_CENTRAL] }),
    ];
    for (const banco of semIa) {
      const { svc, realtime, chamadas } = montar(banco, true, { central: true });
      await svc.novaChamadaFacial('fac-12', '106');
      await svc.evento(1, { evento: 'toque_esgotado' });
      const antes = { ...chamadas[0] };
      realtime.emitirPortaria.mockClear();
      realtime.emitirCentral.mockClear();
      await expect(svc.evento(1, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'encerrar' });
      expect(chamadas[0]).toEqual(antes);
      expect(realtime.emitirPortaria).not.toHaveBeenCalled();
      expect(realtime.emitirCentral).not.toHaveBeenCalled();
    }
  });

  it('portaria_esgotada fora da portaria ou de chamada que não é do facial → encerrar', async () => {
    const { svc, chamadas } = montar(comIa(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106'); // chamando
    await expect(svc.evento(1, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(chamadas[0].estado).toBe('chamando');
    chamadas.push({ id: 2, id_condominio: 1, tipo: 'unidade_portaria', estado: 'portaria', id_apartamento: 100, created_at: new Date(AGORA) });
    await expect(svc.evento(2, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'encerrar' });
    expect(chamadas[1].estado).toBe('portaria');
  });

  it('facial_portaria com IA e ninguém online → nasce em ia (não indisponível)', async () => {
    const { svc, realtime, chamadas } = montar(comIa(), false, { central: false });
    await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({
      ok: true,
      id: 1,
      tipo: 'facial_portaria',
      estado: 'ia',
      toque_s: 0,
      monitores: [],
    });
    expect(chamadas[0]).toMatchObject({
      tipo: 'facial_portaria',
      estado: 'ia',
      motivo_portaria: 'portaria',
      destino: 'central',
      ia_iniciada_em: new Date(AGORA),
    });
    expect(chamadas[0].id_apartamento ?? null).toBeNull();
    expect(registrouSemOperador()).toBe(false);
    expect(eventos(realtime.emitirPortaria, 'interfone:chamada')).toHaveLength(0);
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:ia', { ...EVENTO_IA, tipo: 'facial_portaria', unidade: '', motivo: 'portaria' });
    await expect(svc.dadosParaServico(1)).resolves.toMatchObject({ tipo: 'facial_portaria', estado: 'ia', toque_s: 0 });
  });

  describe('cota diária de minutos da IA por condomínio (frente INFRA, 30/11)', () => {
    it('cota estourada: o 0 não vai à IA — toca o porteiro online como sem a IA', async () => {
      const { svc, chamadas } = montar(comIa({}, [FAIXA_LOCAL]), true, { central: true });
      svc.cotaMinutosIa = 10;
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      await expect(svc.somarMinutosIa(1, 600)).resolves.toBe(10);
      (console.log as jest.Mock).mockRestore();
      await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toMatchObject({ ok: true, estado: 'portaria' });
      expect(chamadas[0].ia_iniciada_em ?? null).toBeNull();
    });

    it('cota estourada: portaria_esgotada encerra em vez de levar à IA; toque esgotado sem porteiro não vai à IA', async () => {
      const m = montar(comIa(), true, { central: true });
      m.svc.cotaMinutosIa = 1;
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      await m.svc.somarMinutosIa(1, 60);
      (console.log as jest.Mock).mockRestore();
      await m.svc.novaChamadaFacial('fac-12', '106');
      await m.svc.evento(1, { evento: 'toque_esgotado' });
      await expect(m.svc.evento(1, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'encerrar' });
      expect(m.chamadas[0].ia_iniciada_em ?? null).toBeNull();
    });

    it('somarMinutosIa publica IaMinutosDia por condomínio e IaCotaEstourada quando passa do teto', async () => {
      const { svc } = montar(comIa(), true);
      svc.cotaMinutosIa = 2;
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        await svc.somarMinutosIa(1, 90);
        await svc.somarMinutosIa(1, 45);
        const linhas = log.mock.calls.map((c) => JSON.parse(String(c[0])));
        expect(linhas.map((l) => [l.IaMinutosDia, l.IaCotaEstourada, l.condominio])).toEqual([
          [1.5, 0, '1'],
          [2.25, 1, '1'],
        ]);
      } finally {
        log.mockRestore();
      }
      // Duração inválida não soma nem publica.
      await expect(svc.somarMinutosIa(1, -3)).resolves.toBeNull();
    });

    it('dentro da cota: nada muda (o 0 vai à IA)', async () => {
      const { svc } = montar(comIa({}, [FAIXA_LOCAL]), true, { central: true });
      await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toMatchObject({ estado: 'ia' });
    });

    // Achado C25 (12/12): a cota acabava em silêncio e um único portão (trote) podia gastar o dia do prédio.
    const semLog = async <T>(fn: () => Promise<T>): Promise<T> => {
      const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        return await fn();
      } finally {
        log.mockRestore();
      }
    };

    it('C25: cota estourada sem porteiro → `ia_cota` (o serviço toca "portaria virtual indisponível", não o do interfone)', async () => {
      const { svc } = montar(comIa({}, [FAIXA_LOCAL]), false, { central: false });
      svc.cotaMinutosIa = 1;
      await semLog(() => svc.somarMinutosIa(1, 60));
      await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({ ok: false, motivo: 'ia_cota' });
    });

    it('C25: ao cruzar 80% e 100% da cota, os responsáveis são avisados uma vez cada (chave do dia)', async () => {
      const { svc } = montar(comIa(), true);
      const avisar = jest.fn(async (..._a: any[]) => ({ avisados: 1 }));
      svc.alertaPlantao = { avisar } as any;
      svc.cotaMinutosIa = 10;
      await semLog(async () => {
        await svc.somarMinutosIa(1, 7 * 60); // 7 min: abaixo de 80%
        await svc.ociosos();
        expect(avisar).not.toHaveBeenCalled();
        await svc.somarMinutosIa(1, 60); // 8 min: cruzou 80%
        await svc.somarMinutosIa(1, 60); // 9 min: nada novo
        await svc.somarMinutosIa(1, 2 * 60); // 11 min: cruzou 100%
        await svc.somarMinutosIa(1, 60); // 12 min: já avisado
        await svc.ociosos();
      });
      expect(avisar).toHaveBeenCalledTimes(2);
      const [a80, a100] = avisar.mock.calls.map((c: any[]) => c[0]);
      expect(a80).toMatchObject({ idCondominio: 1, chave: expect.stringMatching(/^ia_cota_80:\d{4}-\d{2}-\d{2}$/) });
      expect(a100).toMatchObject({ idCondominio: 1, chave: expect.stringMatching(/^ia_cota_100:/), titulo: expect.stringContaining('parou') });
      expect(a100.corpo).toMatch(/número do apartamento/);
    });

    it('C25: teto de minutos por facial na hora — um portão (trote) não gasta o dia do prédio; os outros seguem', async () => {
      const { svc } = montar(comIa({}, [FAIXA_LOCAL]), true, { central: true });
      await semLog(() => svc.somarMinutosIa(1, svc.tetoMinutosIaFacialHora * 60, 12));
      await expect(svc.iaDentroDaCota(1, 12)).resolves.toBe(false);
      await expect(svc.iaDentroDaCota(1, 13)).resolves.toBe(true);
      await expect(svc.iaDentroDaCota(1)).resolves.toBe(true);
      // O 0 deste facial não vai à IA (toca o porteiro online, como sem a IA).
      await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toMatchObject({ ok: true, estado: 'portaria' });
      // Na hora seguinte, volta.
      svc.agora = () => AGORA + 61 * 60_000;
      await expect(svc.iaDentroDaCota(1, 12)).resolves.toBe(true);
    });

    // Lente regressão (12/12): 30 min fixos no código derrubavam o portão no pico do jantar; o teto é lido do
    // env como a cota do dia (IA_PORTAO_TETO_FACIAL_HORA_MIN). Revisão da integração (12/12): padrão 20, e só
    // a conversa sem unidade (perfil do trote) entra nele (interfone-ia.spec, "teto do facial na hora").
    it('teto do facial na hora: padrão 20 min; o env IA_PORTAO_TETO_FACIAL_HORA_MIN sobrescreve (inválido → padrão)', () => {
      const antes = process.env.IA_PORTAO_TETO_FACIAL_HORA_MIN;
      try {
        delete process.env.IA_PORTAO_TETO_FACIAL_HORA_MIN;
        expect(montar(comIa()).svc.tetoMinutosIaFacialHora).toBe(20);
        process.env.IA_PORTAO_TETO_FACIAL_HORA_MIN = '120';
        expect(montar(comIa()).svc.tetoMinutosIaFacialHora).toBe(120);
        process.env.IA_PORTAO_TETO_FACIAL_HORA_MIN = 'abc';
        expect(montar(comIa()).svc.tetoMinutosIaFacialHora).toBe(20);
      } finally {
        if (antes === undefined) delete process.env.IA_PORTAO_TETO_FACIAL_HORA_MIN;
        else process.env.IA_PORTAO_TETO_FACIAL_HORA_MIN = antes;
      }
    });
  });

  it('bancada 29/11 noite: com IA, discar 0 vai direto à IA MESMO com o console aberto (porteiro online)', async () => {
    for (const agenda of [[FAIXA_CENTRAL], [FAIXA_LOCAL]]) {
      const { svc, realtime, chamadas } = montar(comIa({}, agenda), true, { central: true });
      await expect(svc.novaChamadaFacial('fac-12', '0')).resolves.toEqual({
        ok: true,
        id: 1,
        tipo: 'facial_portaria',
        estado: 'ia',
        toque_s: 0,
        monitores: [],
      });
      expect(chamadas[0]).toMatchObject({ tipo: 'facial_portaria', estado: 'ia', destino: 'central', numero_discado: '0', motivo_portaria: 'portaria' });
      // O console não toca.
      expect(eventos(realtime.emitirPortaria, 'interfone:chamada')).toHaveLength(0);
      expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:ia', { ...EVENTO_IA, tipo: 'facial_portaria', unidade: '', motivo: 'portaria' });
    }
  });

  it('bancada 29/11 noite: com IA e ninguém online, 00 (console) cai na IA, como o 0 fazia', async () => {
    const { svc, chamadas } = montar(comIa(), false, { central: false });
    await expect(svc.novaChamadaFacial('fac-12', '00')).resolves.toMatchObject({ ok: true, tipo: 'facial_portaria', estado: 'ia' });
    expect(chamadas[0]).toMatchObject({ numero_discado: '00', estado: 'ia' });
  });

  it('bancada 29/11 noite: o número do console é o da portaria duas vezes (portaria 9 → 99 toca o console, 9 vai à IA)', async () => {
    const banco = () => comIa({ interfone_numero_portaria: '9' });
    const console99 = montar(banco(), true, { central: true });
    await expect(console99.svc.novaChamadaFacial('fac-12', '99')).resolves.toMatchObject({ tipo: 'facial_portaria', estado: 'portaria' });
    const ia9 = montar(banco(), true, { central: true });
    await expect(ia9.svc.novaChamadaFacial('fac-12', '9')).resolves.toMatchObject({ tipo: 'facial_portaria', estado: 'ia' });
    // 00 não é nada nesse condomínio: segue o caminho do ramal (não encontrado).
    const nada = montar(banco(), true, { central: true });
    await expect(nada.svc.novaChamadaFacial('fac-12', '00')).resolves.toEqual({ ok: false, motivo: 'nao_encontrado' });
  });

  it('bancada 29/11 noite: unidade com ramal igual ao número do console (00) continua sendo chamada', async () => {
    const banco = comIa({}, [FAIXA_CENTRAL]);
    banco.aptos.push({ id: 101, id_condominio: 1, apto: '00', bloco: 'A', interfone_ramal: '00' });
    const { svc, chamadas } = montar(banco, true, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '00')).resolves.toMatchObject({ ok: true, tipo: 'facial_unidade', estado: 'chamando' });
    expect(chamadas[0]).toMatchObject({ tipo: 'facial_unidade', id_apartamento: 101 });
  });

  it('facial_portaria com IA e porteiro online, discando o console (00) → toca no prédio, como o 0 fazia, sem a central', async () => {
    const { svc, realtime, chamadas } = montar(comIa(), true, { central: true });
    await expect(svc.novaChamadaFacial('fac-12', '00')).resolves.toEqual({
      ok: true,
      id: 1,
      tipo: 'facial_portaria',
      estado: 'portaria',
      toque_s: 0,
      monitores: [],
    });
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', destino: 'local' });
    expect(eventos(realtime.emitirPortaria, 'interfone:chamada')).toHaveLength(1);
    expect(realtime.emitirCentral).not.toHaveBeenCalled();
  });

  it('todos recusaram com IA → voz.ia', async () => {
    const { svc, realtime, voz, chamadas } = montar(comIa(), false, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    chamadas[0].recusas = JSON.stringify([7]);
    await svc.avaliarRecusas(1);
    expect(chamadas[0]).toMatchObject({ estado: 'ia', motivo_portaria: 'recusou', destino: 'central' });
    expect(voz.ia).toHaveBeenCalledWith(1);
    expect(voz.portaria).not.toHaveBeenCalled();
    expect(voz.encerrar).not.toHaveBeenCalled();
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:ia', { ...EVENTO_IA, motivo: 'recusou' });
  });

  it('todos recusaram com IA e porteiro online → portaria no prédio (voz.portaria)', async () => {
    const { svc, voz, chamadas } = montar(comIa(), true, { central: true });
    await svc.novaChamadaFacial('fac-12', '106');
    chamadas[0].recusas = JSON.stringify([7]);
    await svc.avaliarRecusas(1);
    expect(chamadas[0]).toMatchObject({ estado: 'portaria', destino: 'local' });
    expect(voz.portaria).toHaveBeenCalledWith(1);
    expect(voz.ia).not.toHaveBeenCalled();
  });

  it('sem app com IA → voz.ia (com as mesmas novas tentativas do voz.portaria)', async () => {
    const { svc, push, voz, chamadas } = montar(comIa(), false, { central: false });
    push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1, ids: [] } as any);
    voz.ia.mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    await svc.novaChamadaFacial('fac-12', '106');
    await soltar();
    expect(chamadas[0]).toMatchObject({ estado: 'ia', motivo_portaria: 'sem_app', destino: 'central' });
    expect(voz.ia).toHaveBeenCalledTimes(3);
    expect(voz.portaria).not.toHaveBeenCalled();
  });

  it('toque_esgotado com a chamada já levada à IA (o /ia do controle se perdeu) → segue na ia', async () => {
    const { svc, chamadas } = montar(comIa(), false);
    await svc.novaChamadaFacial('fac-12', '106');
    chamadas[0].estado = 'ia';
    await expect(svc.evento(1, { evento: 'toque_esgotado' })).resolves.toEqual({ proximo: 'ia' });
  });

  describe('morador chamado pela IA', () => {
    async function naIa(online = false) {
      const m = montar(comIa(), online);
      await m.svc.novaChamadaFacial('fac-12', '106');
      await m.svc.evento(1, { evento: 'toque_esgotado' });
      m.push.fim.mockClear();
      return m;
    }

    it('morador que entrou no 29º s (a API já gravou ia, sem ia_chamando_em) → atendida aceito e o card da IA sai da central', async () => {
      // O voz controla quem entra em `ia`: a resposta do toque_esgotado chega fora da fila e quem
      // entrou antes dela fica com a chamada.
      const { svc, push, realtime, chamadas } = await naIa();
      expect(chamadas[0].ia_chamando_em ?? null).toBeNull();
      realtime.emitirCentral.mockClear();
      await expect(svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 })).resolves.toEqual({ ok: true });
      expect(chamadas[0]).toMatchObject({
        estado: 'atendida',
        atendida_por_tipo: 'morador',
        atendida_por_id: 7,
        atendida_por_nome: 'Ana Morador',
        atendida_em: new Date(AGORA),
      });
      expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id: 1 });
      // Quem atendeu não recebe o fim do toque.
      expect(push.fim).toHaveBeenCalledWith(1, []);
    });

    it('atendida de morador em ia depois de chamado → atendida comum (o morador fala com o visitante)', async () => {
      const banco = comIa();
      banco.vinculos.push({ id_apto: 100, id_user: 8, vencimento: null });
      const m = montar(banco, false);
      await m.svc.novaChamadaFacial('fac-12', '106');
      await m.svc.evento(1, { evento: 'toque_esgotado' });
      m.push.fim.mockClear();
      m.chamadas[0].ia_chamando_em = new Date(AGORA);
      await m.svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 8 });
      expect(m.chamadas[0]).toMatchObject({
        estado: 'atendida',
        atendida_por_tipo: 'morador',
        atendida_por_id: 8,
        atendida_por_nome: 'Bruno Morador',
        atendida_em: new Date(AGORA),
      });
      expect(m.push.fim).toHaveBeenCalledWith(1, [7]);
      await m.svc.evento(1, { evento: 'encerrada', resultado: 'atendida_morador', duracao_s: 40 });
      expect(m.chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'atendida_morador' });
    });

    it('em ia o atendida vale para qualquer papel que atende (o voz decide quem entra); o primeiro ganha', async () => {
      for (const [papel, uid, nome] of [
        ['monitor', 5, 'Monitor da sala'],
        ['portaria', 3, 'Carlos Porteiro'],
        ['central', 21, 'Olga Central'],
      ] as const) {
        const banco = comIa();
        banco.monitores.push({ id: 5, id_condominio: 1, id_apartamento: 100, nome: 'Monitor da sala', senha: 'x', ativo: 1 });
        const m = montar(banco, false);
        await m.svc.novaChamadaFacial('fac-12', '106');
        await m.svc.evento(1, { evento: 'toque_esgotado' });
        expect(m.chamadas[0].estado).toBe('ia');
        await m.svc.evento(1, { evento: 'atendida', papel, uid });
        expect(m.chamadas[0]).toMatchObject({ estado: 'atendida', atendida_por_tipo: papel, atendida_por_id: uid, atendida_por_nome: nome });
        // O segundo não sobrescreve.
        await m.svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
        expect(m.chamadas[0]).toMatchObject({ atendida_por_tipo: papel, atendida_por_id: uid });
      }
    });

    it('ia_toque_esgotado → push.fim dos moradores chamados e zera ia_chamando_em', async () => {
      const { svc, push, chamadas } = await naIa();
      chamadas[0].ia_chamando_em = new Date(AGORA);
      await expect(svc.evento(1, { evento: 'ia_toque_esgotado' })).resolves.toEqual({ ok: true });
      expect(chamadas[0]).toMatchObject({ estado: 'ia', ia_chamando_em: null });
      expect(push.fim).toHaveBeenCalledWith(1, [7]);
      // Reenvio (o serviço tenta de novo): sem segundo push.
      push.fim.mockClear();
      await expect(svc.evento(1, { evento: 'ia_toque_esgotado' })).resolves.toEqual({ ok: true });
      expect(push.fim).not.toHaveBeenCalled();
      expect(chamadas[0].estado).toBe('ia');
    });

    it('ia_toque_esgotado atrasado com o morador já atendendo não derruba a tela dele', async () => {
      const { svc, push, chamadas } = await naIa();
      chamadas[0].ia_chamando_em = new Date(AGORA);
      await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
      push.fim.mockClear();
      await expect(svc.evento(1, { evento: 'ia_toque_esgotado' })).resolves.toEqual({ ok: true });
      expect(push.fim).not.toHaveBeenCalled();
      expect(chamadas[0].estado).toBe('atendida');
    });

    it('todos os chamados pela IA recusaram → avisa a IA, zera ia_chamando_em e não encerra', async () => {
      const { svc, voz, chamadas } = await naIa();
      Object.assign(chamadas[0], { ia_chamando_em: new Date(AGORA), tocou_ids: JSON.stringify([7]), recusas: JSON.stringify([7]) });
      await svc.avaliarRecusas(1);
      expect(voz.avisoIa).toHaveBeenCalledWith(1, 'O morador não atendeu.');
      expect(chamadas[0]).toMatchObject({ estado: 'ia', ia_chamando_em: null });
      expect(voz.encerrar).not.toHaveBeenCalled();
      expect(voz.ia).not.toHaveBeenCalled();
      // Reavaliar não avisa de novo.
      await svc.avaliarRecusas(1);
      expect(voz.avisoIa).toHaveBeenCalledTimes(1);
    });

    it('recusa parcial em ia não avisa; sem ia_chamando_em não avisa', async () => {
      const { svc, voz, chamadas } = await naIa();
      Object.assign(chamadas[0], { ia_chamando_em: new Date(AGORA), tocou_ids: JSON.stringify([7, 8]), recusas: JSON.stringify([7]) });
      await svc.avaliarRecusas(1);
      Object.assign(chamadas[0], { ia_chamando_em: null, recusas: JSON.stringify([7, 8]) });
      await svc.avaliarRecusas(1);
      expect(voz.avisoIa).not.toHaveBeenCalled();
      expect(chamadas[0].estado).toBe('ia');
    });

    // Ciclos 14/12 (item 10): o toque não saiu em nenhum aparelho — a IA ouve que ninguém atendeu, em vez de esperar o toque inteiro.
    it('semAparelhoNoToque: zera o ia_chamando_em da própria rodada e avisa a IA (morador e responsável); repetir não avisa de novo', async () => {
      const { svc, voz, chamadas } = await naIa();
      const T = new Date(AGORA);
      Object.assign(chamadas[0], { ia_chamando_em: T, ia_responsavel_motivo: null });
      await svc.semAparelhoNoToque(1, 'morador', T);
      expect(chamadas[0]).toMatchObject({ estado: 'ia', ia_chamando_em: null });
      expect(voz.avisoIa).toHaveBeenCalledWith(1, 'O morador não atendeu.');
      await svc.semAparelhoNoToque(1, 'morador', T);
      expect(voz.avisoIa).toHaveBeenCalledTimes(1);
      Object.assign(chamadas[0], { ia_chamando_em: T, ia_responsavel_motivo: 'condominio' });
      await svc.semAparelhoNoToque(1, 'responsavel', T);
      expect(voz.avisoIa).toHaveBeenLastCalledWith(1, 'O responsável não atendeu.');
      expect(chamadas[0].ia_chamando_em).toBeNull();
    });

    it('semAparelhoNoToque: outra rodada no lugar (outro horário, ou o mesmo segundo com o tipo trocado) ou fora de ia não zera nem avisa', async () => {
      const m = await naIa();
      const T1 = new Date(AGORA);
      const T2 = new Date(AGORA + 3000);
      // Rodada mais nova do responsável gravou T2: o toque velho do morador (T1) não a apaga.
      Object.assign(m.chamadas[0], { ia_chamando_em: T2, ia_responsavel_motivo: 'emergencia' });
      await m.svc.semAparelhoNoToque(1, 'morador', T1);
      expect(m.chamadas[0].ia_chamando_em).toEqual(T2);
      // Mesmo segundo (horário truncado), mas a rodada agora é do responsável: o toque do morador não a apaga.
      m.chamadas[0].ia_chamando_em = T1;
      await m.svc.semAparelhoNoToque(1, 'morador', T1);
      expect(m.chamadas[0].ia_chamando_em).toEqual(T1);
      // E o contrário: rodada do morador no lugar, toque velho do responsável.
      m.chamadas[0].ia_responsavel_motivo = null;
      await m.svc.semAparelhoNoToque(1, 'responsavel', T1);
      expect(m.chamadas[0].ia_chamando_em).toEqual(T1);
      m.chamadas[0].estado = 'atendida';
      await m.svc.semAparelhoNoToque(1, 'morador', T1);
      expect(m.chamadas[0].ia_chamando_em).toEqual(T1);
      expect(m.voz.avisoIa).not.toHaveBeenCalled();
    });
  });

  it('encerrada atendida_ia é aceita e não manda aviso de perdida', async () => {
    const { svc, push, realtime, chamadas } = montar(comIa(), false);
    await svc.novaChamadaFacial('fac-12', '106');
    await svc.evento(1, { evento: 'toque_esgotado' });
    push.fim.mockClear();
    await expect(svc.evento(1, { evento: 'encerrada', resultado: 'atendida_ia', duracao_s: 95 })).resolves.toEqual({ ok: true });
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'atendida_ia', duracao_s: 95 });
    expect(push.perdida).not.toHaveBeenCalled();
    expect(realtime.emitirCentral).toHaveBeenCalledWith('interfone:fim', { id: 1 });
  });

  it('atendida que passou pela IA: órfã só depois de 12 min (300 s de IA); a que não passou continua com 7 min', async () => {
    const { svc, chamadas } = montar(comIa(), false);
    await svc.novaChamadaFacial('fac-12', '106'); // 1: foi para a IA e o morador atendeu
    await svc.evento(1, { evento: 'toque_esgotado' });
    await svc.evento(1, { evento: 'atendida', papel: 'morador', uid: 7 });
    expect(chamadas[0]).toMatchObject({ estado: 'atendida', ia_iniciada_em: new Date(AGORA) });
    // 2: atendida pelo morador sem passar pela IA (Entrega 1).
    chamadas.push({ id: 2, id_condominio: 1, tipo: 'facial_unidade', estado: 'atendida', id_apartamento: 100, created_at: new Date(AGORA) });

    svc.agora = () => AGORA + 7 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas[1]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
    expect(chamadas[0].estado).toBe('atendida');
    svc.agora = () => AGORA + 12 * 60_000;
    await expect(svc.fecharOrfas()).resolves.toBe(0);
    svc.agora = () => AGORA + 12 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
  });

  it('órfã em ia depois de 9 min (300 s de IA) → falha', async () => {
    const { svc, chamadas } = montar(comIa(), false);
    await svc.novaChamadaFacial('fac-12', '106');
    await svc.evento(1, { evento: 'toque_esgotado' });
    expect(chamadas[0].estado).toBe('ia');
    svc.agora = () => AGORA + 9 * 60_000;
    await expect(svc.fecharOrfas()).resolves.toBe(0);
    svc.agora = () => AGORA + 9 * 60_000 + 1;
    await expect(svc.fecharOrfas()).resolves.toBe(1);
    expect(chamadas[0]).toMatchObject({ estado: 'encerrada', resultado: 'falha' });
  });

  describe('Review Focus 5: travas desligadas = Entrega 1', () => {
    /** O que um cenário deixa: resposta, linhas, eventos, controle do voz e pushes. */
    async function rodar(
      banco: ReturnType<typeof bancoFalso>,
      online: boolean,
      central: boolean,
      passos: (m: ReturnType<typeof montar>) => Promise<unknown>,
    ) {
      warn.mockClear();
      log.mockClear();
      const m = montar(banco, online, { central });
      const resposta = await passos(m);
      await soltar();
      await m.svc.ociosos();
      return {
        resposta,
        chamadas: m.chamadas.map((c) => ({ ...c })),
        portaria: m.realtime.emitirPortaria.mock.calls,
        central: m.realtime.emitirCentral.mock.calls,
        voz: [m.voz.portaria.mock.calls, m.voz.ia.mock.calls, m.voz.avisoIa.mock.calls, m.voz.encerrar.mock.calls],
        push: [m.push.tocar.mock.calls, m.push.fim.mock.calls, m.push.perdida.mock.calls],
        semOperador: registrouSemOperador(),
      };
    }

    type Passos = (m: ReturnType<typeof montar>) => Promise<unknown>;
    const toqueEsgotado: Passos = async (m) => {
      await m.svc.novaChamadaFacial('fac-12', '106');
      return m.svc.evento(1, { evento: 'toque_esgotado' });
    };
    const todosRecusaram: Passos = async (m) => {
      await m.svc.novaChamadaFacial('fac-12', '106');
      m.chamadas[0].recusas = JSON.stringify([7]);
      return m.svc.avaliarRecusas(1);
    };
    const CENARIOS: [string, boolean, boolean, Linha[], Passos][] = [
      ['toque esgotado sem porteiro, operador na central', false, true, [FAIXA_CENTRAL], toqueEsgotado],
      ['toque esgotado sem ninguém online', false, false, [FAIXA_CENTRAL], toqueEsgotado],
      ['toque esgotado com porteiro (agenda central)', true, true, [FAIXA_CENTRAL], toqueEsgotado],
      ['toque esgotado com porteiro (agenda local)', true, true, [FAIXA_LOCAL], toqueEsgotado],
      [
        'portaria_esgotada depois de o porteiro não atender',
        true,
        true,
        [FAIXA_CENTRAL],
        async (m) => {
          await toqueEsgotado(m);
          return m.svc.evento(1, { evento: 'portaria_esgotada' });
        },
      ],
      ['discar a portaria sem ninguém online', false, false, [FAIXA_CENTRAL], (m) => m.svc.novaChamadaFacial('fac-12', '0')],
      ['discar a portaria com operador na central', false, true, [FAIXA_CENTRAL], (m) => m.svc.novaChamadaFacial('fac-12', '0')],
      ['discar a portaria com porteiro (agenda local)', true, true, [FAIXA_LOCAL], (m) => m.svc.novaChamadaFacial('fac-12', '0')],
      ['discar a portaria com porteiro (agenda central)', true, true, [FAIXA_CENTRAL], (m) => m.svc.novaChamadaFacial('fac-12', '0')],
      // Sem IA, 00 não é o console: segue o caminho do ramal, como na Entrega 1.
      ['discar 00 com porteiro', true, true, [FAIXA_LOCAL], (m) => m.svc.novaChamadaFacial('fac-12', '00')],
      ['discar 00 sem ninguém online', false, false, [FAIXA_CENTRAL], (m) => m.svc.novaChamadaFacial('fac-12', '00')],
      ['todos recusaram, operador na central', false, true, [FAIXA_CENTRAL], todosRecusaram],
      ['todos recusaram sem ninguém online', false, false, [FAIXA_CENTRAL], todosRecusaram],
      [
        'sem app, operador na central',
        false,
        true,
        [FAIXA_CENTRAL],
        async (m) => {
          m.push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1, ids: [] } as any);
          return m.svc.novaChamadaFacial('fac-12', '106');
        },
      ],
      [
        'sem app sem ninguém online (depois o toque esgota)',
        false,
        false,
        [FAIXA_CENTRAL],
        async (m) => {
          m.push.tocar.mockResolvedValueOnce({ tocou: 0, semApp: 1, ids: [] } as any);
          await m.svc.novaChamadaFacial('fac-12', '106');
          await soltar();
          return m.svc.evento(1, { evento: 'toque_esgotado' });
        },
      ],
    ];
    const DESLIGADAS: [string, string | undefined, number][] = [
      ['IA_PORTAO_CONDOMINIOS vazio', '', 1],
      ['IA_PORTAO_CONDOMINIOS ausente', undefined, 1],
      ['condomínio fora da lista', '7', 1],
      ['ia_portao_ativa=0', '1', 0],
    ];

    it.each(CENARIOS)('%s: igual à Entrega 1 com qualquer trava desligada', async (_nome, online, central, agenda, passos) => {
      // Referência: o condomínio da Entrega 1 (sem a coluna da IA) e sem a lista.
      delete process.env[ENV];
      const referencia = await rodar(
        bancoFalso({ cond: { central_contratada: 1, interfone_numero_portaria: '0' }, agenda }),
        online,
        central,
        passos,
      );
      for (const [, lista, ativa] of DESLIGADAS) {
        if (lista === undefined) delete process.env[ENV];
        else process.env[ENV] = lista;
        const r = await rodar(comIa({ ia_portao_ativa: ativa }, agenda), online, central, passos);
        expect(r).toEqual(referencia);
      }
      // Nenhum cenário da Entrega 1 passa pela IA.
      expect(referencia.chamadas.every((c) => c.estado !== 'ia' && (c.ia_iniciada_em ?? null) === null)).toBe(true);
      expect(referencia.voz[1]).toHaveLength(0);
      expect(referencia.central.some((c: any[]) => c[0] === 'interfone:ia')).toBe(false);
    });

    it('portaria_esgotada com as travas desligadas responde encerrar (a API antiga dava 400, que o voz trata como encerrar)', async () => {
      process.env[ENV] = '';
      const { svc } = montar(comIa(), true, { central: true });
      await svc.novaChamadaFacial('fac-12', '106');
      await svc.evento(1, { evento: 'toque_esgotado' });
      await expect(svc.evento(1, { evento: 'portaria_esgotada' })).resolves.toEqual({ proximo: 'encerrar' });
    });
  });
});
