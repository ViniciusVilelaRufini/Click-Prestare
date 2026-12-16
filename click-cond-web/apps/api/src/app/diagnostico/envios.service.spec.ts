import { Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { comLock } from '../common/lock-distribuido';
import { ContextoFicha } from './diagnostico.tipos';
import { EnviosService, JANELA_ENVIO_MS, TETO_CONDOMINIO_POR_HORA, refFoto } from './envios.service';

jest.mock('../common/lock-distribuido', () => ({
  comLock: jest.fn(async (_p: unknown, _nome: string, fn: () => Promise<unknown>) => ({ obtido: true, valor: await fn() })),
}));
const lock = comLock as jest.MockedFunction<typeof comLock>;

// 16/12/2026 12:00 UTC = 09:00 em Brasília.
const AGORA = new Date('2026-12-16T12:00:00.000Z');
const porteiro: ContextoFicha = { idCondominio: 1, quem: { tipo: 'porteiro', id: 5, nome: 'Zé' }, idConversa: 9 };

interface Linha {
  id: number; id_condominio: number; tipo: string; alvo_tipo: string; alvo_id: number; id_user: number | null;
  ref: string | null; motivo: string | null; resultado: string; pedido_por_tipo: string; pedido_por_id: number | null; criado_em: Date;
}

/** Banco falso de diagnostico_envios: igualdade, `gte`/`not`, orderBy criado_em e take. */
function bancoFalso() {
  const linhas: Linha[] = [];
  let seq = 0;
  const casa = (l: any, where: any): boolean =>
    Object.entries(where ?? {}).every(([k, v]: [string, any]) => {
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('gte' in v && !(l[k] >= v.gte)) return false;
        if ('not' in v && l[k] === v.not) return false;
        if ('in' in v && !v.in.includes(l[k])) return false;
        return true;
      }
      return l[k] === v;
    });
  const ordenar = (rs: Linha[], orderBy: any) => {
    const dir = orderBy?.criado_em ?? (Array.isArray(orderBy) ? orderBy[0]?.criado_em : undefined);
    return dir === 'asc' ? [...rs].sort((a, b) => +a.criado_em - +b.criado_em) : [...rs].sort((a, b) => +b.criado_em - +a.criado_em || b.id - a.id);
  };
  const tabela = {
    create: jest.fn(async ({ data }: any) => {
      const l = { id: ++seq, criado_em: new Date(Date.now()), ...data };
      linhas.push(l);
      return l;
    }),
    findFirst: jest.fn(async ({ where, orderBy }: any) => ordenar(linhas.filter((l) => casa(l, where)), orderBy)[0] ?? null),
    findMany: jest.fn(async ({ where, orderBy, take }: any) => {
      const r = ordenar(linhas.filter((l) => casa(l, where)), orderBy);
      return take ? r.slice(0, take) : r;
    }),
    count: jest.fn(async ({ where }: any) => linhas.filter((l) => casa(l, where)).length),
  };
  return { prisma: { diagnostico_Envios: tabela } as any, linhas, tabela };
}

const enviado = (extra: object = {}) => async () => ({ resultado: 'enviado' as const, texto: 'Enviado.', idUser: 40, ...extra });

describe('EnviosService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => {
    jest.useFakeTimers({ now: AGORA });
    lock.mockClear();
    lock.mockImplementation(async (_p: unknown, _nome: string, fn: () => Promise<unknown>) => ({ obtido: true, valor: await fn() }) as any);
  });
  afterEach(() => jest.useRealTimers());

  it('janelas e teto do condomínio (R2)', () => {
    expect(JANELA_ENVIO_MS).toEqual({
      push_teste: 10 * 60_000,
      link_senha: 15 * 60_000,
      foto_nova: 24 * 3600_000,
      lembrete_biometria: 7 * 86_400_000,
      aviso_sindico: 6 * 3600_000,
    });
    expect(TETO_CONDOMINIO_POR_HORA).toBe(30);
  });

  it('refFoto é o sha256 hex do valor aparado', () => {
    const h = createHash('sha256').update('https://x/f.jpg').digest('hex');
    expect(refFoto('  https://x/f.jpg ')).toBe(h);
    expect(refFoto(null)).toBe(createHash('sha256').update('').digest('hex'));
    expect(refFoto(undefined)).toHaveLength(64);
  });

  it('segundo envio dentro da janela é recusado sem chamar envio', async () => {
    const { prisma, linhas } = bancoFalso();
    const s = new EnviosService(prisma);
    const alvo = { tipo: 'morador' as const, id: 10 };
    expect(await s.liberadoEm('link_senha', alvo, 1)).toBeNull();
    const r1 = await s.enviar('link_senha', alvo, porteiro, enviado());
    expect(r1).toEqual({ ok: true, texto: 'Enviado.' });
    expect(linhas[0]).toMatchObject({
      id_condominio: 1, tipo: 'link_senha', alvo_tipo: 'morador', alvo_id: 10, id_user: 40,
      resultado: 'enviado', pedido_por_tipo: 'porteiro', pedido_por_id: 5,
    });

    jest.setSystemTime(AGORA.getTime() + 5 * 60_000);
    const envio2 = jest.fn(enviado());
    const r2 = await s.enviar('link_senha', alvo, porteiro, envio2);
    expect(envio2).not.toHaveBeenCalled();
    // Enviado às 09:00 (Brasília); janela de 15 min.
    expect(r2).toEqual({ ok: false, texto: 'Já enviado às 09:00; dá para mandar de novo às 09:15.' });
    expect(linhas).toHaveLength(1);
    expect(await s.liberadoEm('link_senha', alvo, 1)).toEqual(new Date(AGORA.getTime() + 15 * 60_000));

    // Passada a janela, libera.
    jest.setSystemTime(AGORA.getTime() + 15 * 60_000 + 1);
    expect(await s.liberadoEm('link_senha', alvo, 1)).toBeNull();
  });

  it('o teto é por alvo e por condomínio: outro morador e outro condomínio não são afetados', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    await s.enviar('foto_nova', { tipo: 'morador', id: 10 }, porteiro, enviado());
    expect(await s.liberadoEm('foto_nova', { tipo: 'morador', id: 11 }, 1)).toBeNull();
    expect(await s.liberadoEm('push_teste', { tipo: 'morador', id: 10 }, 1)).toBeNull();
    expect(await s.liberadoEm('foto_nova', { tipo: 'morador', id: 10 }, 2)).toBeNull();
  });

  it('falha não conta para o teto', async () => {
    const { prisma, linhas } = bancoFalso();
    const s = new EnviosService(prisma);
    const alvo = { tipo: 'usuario' as const, id: 40 };
    const r1 = await s.enviar('push_teste', alvo, porteiro, async () => ({ resultado: 'falhou', texto: 'Não chegou.' }));
    expect(r1).toEqual({ ok: false, texto: 'Não chegou.' });
    const r2 = await s.enviar('push_teste', alvo, porteiro, async () => ({ resultado: 'sem_aparelho', texto: 'Sem celular.' }));
    expect(r2.ok).toBe(false);
    const envio3 = jest.fn(enviado());
    expect(await s.enviar('push_teste', alvo, porteiro, envio3)).toEqual({ ok: true, texto: 'Enviado.' });
    expect(envio3).toHaveBeenCalledTimes(1);
    expect(linhas.map((l) => l.resultado)).toEqual(['falhou', 'sem_aparelho', 'enviado']);
  });

  it('31º envio do condomínio na hora é recusado', async () => {
    const { prisma, linhas } = bancoFalso();
    const s = new EnviosService(prisma);
    for (let i = 0; i < 30; i++) {
      jest.setSystemTime(AGORA.getTime() + i * 60_000);
      expect((await s.enviar('foto_nova', { tipo: 'morador', id: 100 + i }, porteiro, enviado())).ok).toBe(true);
    }
    jest.setSystemTime(AGORA.getTime() + 30 * 60_000);
    const envio31 = jest.fn(enviado());
    const r = await s.enviar('lembrete_biometria', { tipo: 'morador', id: 999 }, porteiro, envio31);
    expect(envio31).not.toHaveBeenCalled();
    expect(r.ok).toBe(false);
    // O primeiro dos 30 saiu às 09:00: o teto libera às 10:00.
    expect(r.texto).toBe('O condomínio já fez 30 envios na última hora; dá para mandar de novo às 10:00.');
    expect(linhas).toHaveLength(30);
    expect(await s.liberadoEm('push_teste', { tipo: 'usuario', id: 1 }, 1)).toEqual(new Date(AGORA.getTime() + 3600_000));
    // Outro condomínio segue livre.
    expect(await s.liberadoEm('push_teste', { tipo: 'usuario', id: 1 }, 2)).toBeNull();
  });

  it('alvo e condomínio no teto: o texto é o do bloqueio que libera mais tarde', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    for (let i = 0; i < 29; i++) {
      jest.setSystemTime(AGORA.getTime() + i * 60_000);
      await s.enviar('foto_nova', { tipo: 'morador', id: 100 + i }, porteiro, enviado());
    }
    jest.setSystemTime(AGORA.getTime() + 29 * 60_000);
    await s.enviar('push_teste', { tipo: 'usuario', id: 40 }, porteiro, enviado());
    jest.setSystemTime(AGORA.getTime() + 30 * 60_000);
    // push_teste: alvo libera 09:39, condomínio 10:00 → vale o do condomínio.
    const r = await s.enviar('push_teste', { tipo: 'usuario', id: 40 }, porteiro, jest.fn(enviado()));
    expect(r).toEqual({ ok: false, texto: 'O condomínio já fez 30 envios na última hora; dá para mandar de novo às 10:00.' });
  });

  it('alvo e condomínio no teto: alvo de janela longa dá o texto do alvo', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    for (let i = 0; i < 29; i++) {
      jest.setSystemTime(AGORA.getTime() + i * 60_000);
      await s.enviar('foto_nova', { tipo: 'morador', id: 100 + i }, porteiro, enviado());
    }
    jest.setSystemTime(AGORA.getTime() + 29 * 60_000);
    await s.enviar('lembrete_biometria', { tipo: 'morador', id: 999 }, porteiro, enviado());
    jest.setSystemTime(AGORA.getTime() + 30 * 60_000);
    const r = await s.enviar('lembrete_biometria', { tipo: 'morador', id: 999 }, porteiro, jest.fn(enviado()));
    expect(r).toEqual({ ok: false, texto: 'Já enviado às 09:29; dá para mandar de novo em 23/12 às 09:29.' });
  });

  it('aviso_sindico não conta no teto do condomínio', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    for (let i = 0; i < 30; i++) {
      await s.enviar('aviso_sindico', { tipo: 'condominio', id: 1 }, porteiro, enviado(), refFoto(`unidade_sem_app:${i}`));
    }
    // 30 avisos não bloqueiam envio a morador...
    const r = await s.enviar('push_teste', { tipo: 'usuario', id: 40 }, porteiro, enviado());
    expect(r.ok).toBe(true);
  });

  it('aviso_sindico: o teto é por ref (motivo + unidade)', async () => {
    const { prisma, linhas } = bancoFalso();
    const s = new EnviosService(prisma);
    const alvo = { tipo: 'condominio' as const, id: 1 };
    const ref101 = refFoto('unidade_sem_app:101');
    const ref102 = refFoto('unidade_sem_app:102');
    expect((await s.enviar('aviso_sindico', alvo, porteiro, enviado({ motivo: 'unidade_sem_app' }), ref101)).ok).toBe(true);
    expect(linhas[0]).toMatchObject({ ref: ref101, motivo: 'unidade_sem_app', alvo_tipo: 'condominio', alvo_id: 1 });
    const repetido = jest.fn(enviado());
    const r = await s.enviar('aviso_sindico', alvo, porteiro, repetido, ref101);
    expect(repetido).not.toHaveBeenCalled();
    expect(r).toEqual({ ok: false, texto: 'Já enviado às 09:00; dá para mandar de novo às 15:00.' });
    expect((await s.enviar('aviso_sindico', alvo, porteiro, enviado(), ref102)).ok).toBe(true);
    expect(await s.liberadoEm('aviso_sindico', alvo, 1, ref102)).toEqual(new Date(AGORA.getTime() + 6 * 3600_000));
  });

  it('ultimoEnviado: só enviado, dentro da janela, por alvo', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    const alvo = { tipo: 'usuario' as const, id: 40 };
    expect(await s.ultimoEnviado('push_teste', alvo, 1)).toBeNull();
    await s.enviar('push_teste', alvo, porteiro, async () => ({ resultado: 'falhou', texto: 'x' }));
    expect(await s.ultimoEnviado('push_teste', alvo, 1)).toBeNull();
    await s.enviar('push_teste', alvo, porteiro, enviado());
    expect(await s.ultimoEnviado('push_teste', alvo, 1)).toEqual(AGORA);
    expect(await s.ultimoEnviado('push_teste', { tipo: 'usuario', id: 41 }, 1)).toBeNull();
    jest.setSystemTime(AGORA.getTime() + 10 * 60_000 + 1);
    expect(await s.ultimoEnviado('push_teste', alvo, 1)).toBeNull();
  });

  it('fotoPedida some quando a foto muda', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    const fotoRuim = 'https://bucket/moradores/ruim.jpg';
    expect(await s.fotoPedida(10, 1, fotoRuim)).toBeNull();
    await s.enviar('foto_nova', { tipo: 'morador', id: 10 }, porteiro, enviado({ ref: refFoto(fotoRuim), motivo: 'escura' }));
    expect(await s.fotoPedida(10, 1, fotoRuim)).toEqual({ pedidaEm: AGORA, motivo: 'escura' });
    // Outro condomínio não vê o pedido.
    expect(await s.fotoPedida(10, 2, fotoRuim)).toBeNull();
    // O morador mandou foto nova: o estado some sozinho.
    expect(await s.fotoPedida(10, 1, 'https://bucket/moradores/nova.jpg')).toBeNull();
  });

  it('fotoPedida ignora pedido que não foi enviado', async () => {
    const { prisma } = bancoFalso();
    const s = new EnviosService(prisma);
    await s.enviar('foto_nova', { tipo: 'morador', id: 10 }, porteiro, async () => ({ resultado: 'sem_aparelho', texto: 'x', ref: refFoto(null), motivo: 'sem_foto' }));
    expect(await s.fotoPedida(10, 1, null)).toBeNull();
  });

  it('envio que lança grava falhou e devolve ok=false', async () => {
    const { prisma, linhas } = bancoFalso();
    const s = new EnviosService(prisma);
    const r = await s.enviar('link_senha', { tipo: 'morador', id: 10 }, porteiro, async () => {
      throw new Error('SMTP fora do ar');
    });
    expect(r).toEqual({ ok: false, texto: 'Não consegui enviar agora; tente de novo em instantes.' });
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ resultado: 'falhou', tipo: 'link_senha', alvo_id: 10, pedido_por_tipo: 'porteiro' });
  });

  it('erro ao gravar não faz o enviar lançar', async () => {
    const { prisma, tabela } = bancoFalso();
    tabela.create.mockRejectedValueOnce(new Error('tabela ausente'));
    const s = new EnviosService(prisma);
    await expect(s.enviar('push_teste', { tipo: 'usuario', id: 40 }, porteiro, enviado())).resolves.toEqual({ ok: true, texto: 'Enviado.' });
  });

  it('erro ao conferir o teto não envia e não lança', async () => {
    const { prisma, tabela } = bancoFalso();
    tabela.findFirst.mockRejectedValueOnce(new Error('banco fora'));
    const s = new EnviosService(prisma);
    const envio = jest.fn(enviado());
    const r = await s.enviar('push_teste', { tipo: 'usuario', id: 40 }, porteiro, envio);
    expect(r.ok).toBe(false);
    expect(envio).not.toHaveBeenCalled();
  });

  it('lock ocupado → Já está sendo enviado', async () => {
    const { prisma, linhas } = bancoFalso();
    lock.mockResolvedValueOnce({ obtido: false });
    const s = new EnviosService(prisma);
    const envio = jest.fn(enviado());
    const r = await s.enviar('foto_nova', { tipo: 'morador', id: 10 }, porteiro, envio);
    expect(r).toEqual({ ok: false, texto: 'Já está sendo enviado.' });
    expect(envio).not.toHaveBeenCalled();
    expect(linhas).toHaveLength(0);
    expect(lock).toHaveBeenCalledWith(prisma, 'diag-envio:foto_nova:morador:10', expect.any(Function), expect.objectContaining({ esperaSegundos: 0 }));
  });

  it('lock que lança não faz o enviar lançar', async () => {
    const { prisma } = bancoFalso();
    lock.mockRejectedValueOnce(new Error('pool cheio'));
    const s = new EnviosService(prisma);
    const r = await s.enviar('foto_nova', { tipo: 'morador', id: 10 }, porteiro, enviado());
    expect(r).toEqual({ ok: false, texto: 'Não consegui enviar agora; tente de novo em instantes.' });
  });
});
