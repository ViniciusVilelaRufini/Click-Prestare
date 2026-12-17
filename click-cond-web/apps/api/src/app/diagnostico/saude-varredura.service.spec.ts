import { Logger } from '@nestjs/common';
import { SaudeVarreduraService, baseDoMorador, naJanela } from './saude-varredura.service';
import { refFoto } from './envios.service';
import { REVOGADO_PELO_OPERADOR } from '../consentimentos/consentimentos.service';
import { MARCA_TERMO_RESPONSAVEL } from '../common/idade.util';
import { DiagnosticoModule } from './diagnostico.module';

// 03:00 de Brasília (UTC-3).
const AGORA = new Date('2026-12-16T06:00:00.000Z');
const HORA = 3_600_000;
const FOTO = (n: number | string) => `https://arquivos/moradores/${n}.jpg`;

/** Avalia o `where` do Prisma nos operadores que a varredura usa. */
function casa(linha: any, where: any): boolean {
  for (const [k, cond] of Object.entries(where ?? {})) {
    if (k === 'OR') {
      if (!(cond as any[]).some((w) => casa(linha, w))) return false;
      continue;
    }
    const v = linha[k];
    if (cond === null) {
      if (v !== null && v !== undefined) return false;
    } else if (cond instanceof Date) {
      if (!(v instanceof Date) || v.getTime() !== cond.getTime()) return false;
    } else if (typeof cond === 'object') {
      const c: any = cond;
      if ('in' in c && !c.in.includes(v)) return false;
      if ('gte' in c && !(v != null && v >= c.gte)) return false;
      if ('not' in c && (c.not === null ? v === null || v === undefined : v === c.not)) return false;
    } else if (v !== cond) {
      return false;
    }
  }
  return true;
}

function tabela(linhas: any[]) {
  let seq = 1000;
  return {
    linhas,
    findMany: jest.fn(async (a: any = {}) => linhas.filter((l) => casa(l, a.where)).map((l) => ({ ...l }))),
    findFirst: jest.fn(async (a: any = {}) => {
      const l = linhas.find((x) => casa(x, a.where));
      return l ? { ...l } : null;
    }),
    create: jest.fn(async ({ data }: any) => {
      const l = { id: seq++, ...data };
      linhas.push(l);
      return { ...l };
    }),
    update: jest.fn(async ({ where, data }: any) => {
      const l = linhas.find((x) => casa(x, where));
      if (l) Object.assign(l, data);
      return l;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      let count = 0;
      for (let i = linhas.length - 1; i >= 0; i--) {
        if (casa(linhas[i], where)) {
          linhas.splice(i, 1);
          count++;
        }
      }
      return { count };
    }),
    upsert: jest.fn(async ({ where, create, update }: any) => {
      const chave = where.pessoa_tipo_pessoa_id;
      const l = linhas.find((x) => x.pessoa_tipo === chave.pessoa_tipo && x.pessoa_id === chave.pessoa_id);
      if (l) Object.assign(l, update);
      else linhas.push({ id: seq++, ...create });
      return l;
    }),
  };
}

const adulto = new Date('1980-01-01');
const morador = (id: number, extra: any = {}) => ({
  id, id_condominio: 1, id_user: 1000 + id, foto_pessoa: FOTO(id), face_sync_error: null, data_nascimento: adulto, extra2: null, ...extra,
});
const aceite = (idUser: number, aceito = 1) => ({ id: idUser, id_user: idUser, tipo: 'biometria', aceito, registrado_em: AGORA });

function montar(d: Partial<Record<string, any[]>> = {}, opcoes: { condominios?: any[]; devices?: any[]; colecao?: any } = {}) {
  const prisma: any = {
    saude_Fotos: tabela(d.saude_Fotos ?? []),
    saude_Varreduras: tabela(d.saude_Varreduras ?? []),
    moradores: tabela(d.moradores ?? []),
    pessoas: tabela(d.pessoas ?? []),
    prestadores_servico: tabela(d.prestadores_servico ?? []),
    visitantes: tabela(d.visitantes ?? []),
    consentimentos: tabela(d.consentimentos ?? []),
    condominios: tabela(opcoes.condominios ?? [{ id: 1, ativo: 1, saude_varredura: 1 }]),
  };
  const devices = opcoes.devices ?? [{ id_condominio: 1, ativo: 1, tipo: 'facial' }];
  // Relação `facialDevices: { some }` avaliada à mão.
  prisma.condominios.findMany.mockImplementation(async (a: any) => {
    const { facialDevices, ...resto } = a.where;
    return prisma.condominios.linhas
      .filter((c: any) => casa(c, resto))
      .filter((c: any) => !facialDevices || devices.some((dv: any) => dv.id_condominio === c.id && casa(dv, facialDevices.some)))
      .map((c: any) => ({ id: c.id }));
  });
  const fotos: any = { avaliar: jest.fn(async () => ({ estado: 'boa', hash: 'h'.repeat(64), doCache: false })) };
  const terceiros: any = { autorizouBiometria: jest.fn(async () => true) };
  const diagnostico: any = { marcarVoltaDoPainel: jest.fn(async () => 0) };
  const saude: any = { levantar: jest.fn(async () => ({ geradoEm: '', ultimaVarreduraEm: null, grupos: [] })) };
  const svc = new SaudeVarreduraService(prisma, fotos, terceiros, diagnostico, saude, opcoes.colecao);
  return { prisma, fotos, terceiros, diagnostico, saude, svc };
}

describe('naJanela', () => {
  it('01:00 ≤ hora de Brasília < 05:00', () => {
    expect(naJanela(new Date('2026-12-16T03:59:00Z'))).toBe(false); // 00:59
    expect(naJanela(new Date('2026-12-16T04:00:00Z'))).toBe(true); // 01:00
    expect(naJanela(new Date('2026-12-16T07:59:00Z'))).toBe(true); // 04:59
    expect(naJanela(new Date('2026-12-16T08:00:00Z'))).toBe(false); // 05:00
  });
});

describe('SaudeVarreduraService', () => {
  beforeAll(() => Logger.overrideLogger(false));
  afterEach(() => {
    delete process.env.SAUDE_VARREDURA_POR_COND;
    delete process.env.SAUDE_VARREDURA;
  });

  describe('tick e escolha', () => {
    it('fora da janela não roda', async () => {
      const { svc, prisma } = montar();
      const passada = jest.spyOn(svc, 'passada');
      await svc.tick(new Date('2026-12-16T15:00:00Z'));
      expect(passada).not.toHaveBeenCalled();
      expect(prisma.condominios.findMany).not.toHaveBeenCalled();
    });

    it('escolhe o condomínio com a varredura mais antiga e pula quem rodou há 5 h', async () => {
      const { svc } = montar(
        {
          saude_Varreduras: [
            { id: 1, id_condominio: 1, iniciada_em: new Date(AGORA.getTime() - 5 * HORA) },
            { id: 2, id_condominio: 2, iniciada_em: new Date(AGORA.getTime() - 48 * HORA) },
            { id: 3, id_condominio: 3, iniciada_em: new Date(AGORA.getTime() - 24 * HORA) },
            { id: 4, id_condominio: 2, iniciada_em: new Date(AGORA.getTime() - 30 * HORA) },
          ],
        },
        {
          condominios: [1, 2, 3].map((id) => ({ id, ativo: 1, saude_varredura: 1 })),
          devices: [1, 2, 3].map((id) => ({ id_condominio: id, ativo: 1, tipo: 'facial' })),
        },
      );
      const passada = jest.spyOn(svc, 'passada').mockResolvedValue({} as any);
      await svc.tick(AGORA);
      expect(passada).toHaveBeenCalledWith(2, AGORA);
    });

    it('nunca rodou vem primeiro; sem facial ativo ou condomínio inativo fica fora', async () => {
      const { svc } = montar(
        { saude_Varreduras: [{ id: 1, id_condominio: 1, iniciada_em: new Date(AGORA.getTime() - 48 * HORA) }] },
        {
          condominios: [{ id: 1, ativo: 1, saude_varredura: 1 }, { id: 2, ativo: 1, saude_varredura: 1 }, { id: 3, ativo: 0, saude_varredura: 1 }, { id: 4, ativo: 1, saude_varredura: 1 }],
          devices: [
            { id_condominio: 1, ativo: 1, tipo: 'facial' }, { id_condominio: 2, ativo: 1, tipo: 'facial' },
            { id_condominio: 3, ativo: 1, tipo: 'facial' }, { id_condominio: 4, ativo: 0, tipo: 'facial' },
          ],
        },
      );
      const passada = jest.spyOn(svc, 'passada').mockResolvedValue({} as any);
      await svc.tick(AGORA);
      expect(passada).toHaveBeenCalledWith(2, AGORA);
    });

    it('condomínio com saude_varredura=0 nunca é escolhido', async () => {
      const { svc } = montar({}, { condominios: [{ id: 1, ativo: 1, saude_varredura: 0 }] });
      const passada = jest.spyOn(svc, 'passada').mockResolvedValue({} as any);
      await svc.tick(AGORA);
      expect(passada).not.toHaveBeenCalled();
    });

    it('SAUDE_VARREDURA=0 não agenda; senão agenda com unref e o destroy limpa', () => {
      jest.useFakeTimers();
      try {
        process.env.SAUDE_VARREDURA = '0';
        const a = montar().svc;
        a.onModuleInit();
        expect((a as any).timers).toHaveLength(0);
        delete process.env.SAUDE_VARREDURA;
        const b = montar().svc;
        b.onModuleInit();
        expect((b as any).timers).toHaveLength(2);
        b.onModuleDestroy();
        expect((b as any).timers).toHaveLength(0);
        expect(jest.getTimerCount()).toBe(0);
      } finally {
        jest.useRealTimers();
      }
    });

    it('o módulo registra o serviço', () => {
      expect(Reflect.getMetadata('providers', DiagnosticoModule)).toContain(SaudeVarreduraService);
    });
  });

  describe('passada', () => {
    it('grava a linha no início e fecha no fim com as contagens', async () => {
      const { svc, prisma } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      const r = await svc.passada(1, AGORA);
      expect(prisma.saude_Varreduras.create).toHaveBeenCalledWith(expect.objectContaining({ data: { id_condominio: 1, iniciada_em: AGORA } }));
      const linha = prisma.saude_Varreduras.linhas[0];
      expect(linha).toMatchObject({ candidatas: 1, avaliadas: 1, parou: 'fim', erro: null });
      expect(linha.terminada_em).toBeInstanceOf(Date);
      expect(r.parou).toBeNull();
    });

    it('desligado no meio da passada: lido de novo a cada 20 pessoas e para com parou=desligada', async () => {
      const moradores = Array.from({ length: 45 }, (_, i) => morador(i + 1));
      const { svc, prisma, fotos } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      prisma.condominios.findFirst.mockImplementation(async () => ({ saude_varredura: fotos.avaliar.mock.calls.length >= 20 ? 0 : 1 }));
      const r = await svc.passada(1, AGORA);
      expect(r.parou).toBe('desligada');
      expect(fotos.avaliar.mock.calls.length).toBeLessThanOrEqual(22);
      expect(fotos.avaliar.mock.calls.length).toBeGreaterThanOrEqual(19);
      expect(prisma.saude_Fotos.linhas).toHaveLength(0);
      expect(prisma.saude_Varreduras.linhas[0].parou).toBe('desligada');
    });

    it('desligado depois da primeira leitura, com menos de 20 candidatas: nada fica guardado', async () => {
      const moradores = Array.from({ length: 5 }, (_, i) => morador(i + 1));
      const { svc, prisma, fotos } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      let leituras = 0;
      prisma.condominios.findFirst.mockImplementation(async () => ({ saude_varredura: ++leituras >= 2 ? 0 : 1 }));
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).toHaveBeenCalled();
      expect(r.parou).toBe('desligada');
      expect(prisma.saude_Fotos.linhas.filter((l: any) => l.id_condominio === 1)).toHaveLength(0);
      expect(prisma.saude_Varreduras.linhas[0].parou).toBe('desligada');
    });

    // Revisão final: o interruptor ilegível no meio da passada conta como desligado (falha fechada).
    // 3 moradores, 2 trabalhadores: leitura 1 = trabalhador, 2-4 = antes de gravar cada pessoa, 5 = releitura final.
    it.each([
      ['no trabalhador', 1],
      ['antes de gravar a pessoa', 3],
      ['na releitura final', 5],
    ])('interruptor que lança %s conta como desligado: relê no fim e apaga os vereditos', async (_onde, falha) => {
      const moradores = Array.from({ length: 3 }, (_, i) => morador(i + 1));
      const { svc, prisma } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      prisma.saude_Fotos.linhas.push({ id: 900, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: 'antiga', estado: 'ruim' });
      let leituras = 0;
      prisma.condominios.findFirst.mockImplementation(async () => {
        if (++leituras === falha) throw new Error('banco caiu');
        return { saude_varredura: 1 };
      });
      const r = await svc.passada(1, AGORA);
      expect(leituras).toBeGreaterThanOrEqual(falha);
      expect(r.parou).toBe('desligada');
      expect(prisma.saude_Fotos.deleteMany).toHaveBeenCalledWith({ where: { id_condominio: 1 } });
      expect(prisma.saude_Fotos.linhas.filter((l: any) => l.id_condominio === 1)).toHaveLength(0);
      expect(prisma.saude_Varreduras.linhas[0].parou).toBe('desligada');
    });

    it('revoga/menor sem termo: apaga a linha antiga de morador sem base no início da passada', async () => {
      process.env.SAUDE_VARREDURA_POR_COND = '0'; // a passada para na primeira com base; a limpeza vem antes
      const { svc, prisma } = montar({
        moradores: [morador(1), morador(9)],
        consentimentos: [aceite(1001), aceite(1009, 0)],
        saude_Fotos: [
          { id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 9, ref: 'x', estado: 'ruim' },
          { id: 8, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: 'y', estado: 'ruim' },
        ],
      });
      await svc.passada(1, AGORA);
      expect(prisma.saude_Fotos.linhas.map((l: any) => l.id)).toEqual([8]);
    });

    it('morador sem aceite: não baixa nem avalia e apaga a linha antiga', async () => {
      const { svc, prisma, fotos } = montar({
        moradores: [morador(1)],
        saude_Fotos: [{ id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: 'x', estado: 'ruim' }],
      });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).not.toHaveBeenCalled();
      expect(r.semBase).toBe(1);
      expect(prisma.saude_Fotos.linhas).toHaveLength(0);
    });

    it('morador revogado pelo operador: idem', async () => {
      const { svc, prisma, fotos } = montar({
        moradores: [morador(1, { face_sync_error: REVOGADO_PELO_OPERADOR })],
        consentimentos: [aceite(1001)],
        saude_Fotos: [{ id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: 'x', estado: 'ruim' }],
      });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).not.toHaveBeenCalled();
      expect(r.semBase).toBe(1);
      expect(prisma.saude_Fotos.linhas).toHaveLength(0);
    });

    it('menor sem termo: idem; menor com termo: avalia', async () => {
      const menor = new Date('2015-01-01');
      const { svc, prisma, fotos } = montar({
        moradores: [
          morador(1, { data_nascimento: menor }),
          morador(2, { data_nascimento: menor, extra2: `${MARCA_TERMO_RESPONSAVEL}=2026-01-01` }),
          morador(3, { data_nascimento: null }),
        ],
        consentimentos: [aceite(1001), aceite(1002), aceite(1003)],
        saude_Fotos: [{ id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: 'x', estado: 'ruim' }],
      });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar.mock.calls.map((c: any[]) => c[0])).toEqual([FOTO(2)]);
      expect(r.semBase).toBe(2);
      expect(prisma.saude_Fotos.linhas.map((l: any) => l.pessoa_id)).toEqual([2]);
    });

    it('terceiro sem declaração: idem (e a consulta é feita com o tipo certo)', async () => {
      const { svc, prisma, fotos, terceiros } = montar({
        pessoas: [{ id: 5, id_condominio: 1, bloqueado: 0, foto_pessoa: FOTO('p5'), tipo_pessoa: 'prestador', doc_identificacao: '1' }],
        prestadores_servico: [{ id: 6, id_condominio: 1, bloqueado: 0, foto_pessoa: FOTO('s6'), data_hora_termino: null }],
        visitantes: [{ id: 7, id_condominio: 1, bloqueado: 0, foto_pessoa: FOTO('v7'), data_hora_termino: new Date(AGORA.getTime() + HORA), is_prestador: 0, doc_identificacao: null }],
        saude_Fotos: [{ id: 9, id_condominio: 1, pessoa_tipo: 'pessoa', pessoa_id: 5, ref: 'x', estado: 'ruim' }],
      });
      terceiros.autorizouBiometria.mockImplementation(async (a: any) => a.idPessoa !== 5);
      const r = await svc.passada(1, AGORA);
      expect(terceiros.autorizouBiometria).toHaveBeenCalledWith({ idCondominio: 1, tipoPessoa: 'prestador', idPessoa: 5, doc: '1' });
      expect(terceiros.autorizouBiometria).toHaveBeenCalledWith({ idCondominio: 1, tipoPessoa: 'visitante', idPessoa: 7, doc: null });
      expect(fotos.avaliar.mock.calls.map((c: any[]) => c[0]).sort()).toEqual([FOTO('s6'), FOTO('v7')]);
      expect(r.semBase).toBe(1);
      expect(prisma.saude_Fotos.linhas.find((l: any) => l.pessoa_tipo === 'pessoa')).toBeUndefined();
    });

    it('foto só de registro: fora', async () => {
      const { svc, fotos, terceiros } = montar({
        pessoas: [{ id: 5, id_condominio: 1, bloqueado: 0, foto_pessoa: 'visitantes/registro/abc.jpg', tipo_pessoa: 'visitante' }],
      });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).not.toHaveBeenCalled();
      expect(terceiros.autorizouBiometria).not.toHaveBeenCalled();
      expect(r.candidatas).toBe(0);
    });

    it('ref igual: pula sem chamar avaliar', async () => {
      const { svc, fotos } = montar({
        moradores: [morador(1)],
        consentimentos: [aceite(1001)],
        saude_Fotos: [{ id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: refFoto(FOTO(1)), estado: 'boa' }],
      });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).not.toHaveBeenCalled();
      expect(r.iguais).toBe(1);
    });

    it('ref diferente: avalia e grava saude_fotos com hash', async () => {
      const { svc, prisma, fotos } = montar({
        moradores: [morador(1)],
        consentimentos: [aceite(1001)],
        saude_Fotos: [{ id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: 'antiga', estado: 'boa' }],
      });
      fotos.avaliar.mockResolvedValue({ estado: 'ruim', motivo: 'escuro', hash: 'a'.repeat(64), doCache: true });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).toHaveBeenCalledWith(FOTO(1), { origem: 'varredura', idCondominio: 1 });
      expect(prisma.saude_Fotos.linhas[0]).toMatchObject({ ref: refFoto(FOTO(1)), hash: 'a'.repeat(64), estado: 'ruim', motivo: 'escuro', id_condominio: 1 });
      expect(r).toMatchObject({ avaliadas: 1, doCache: 1, ruins: 1 });
    });

    it('nao_verificado não grava', async () => {
      const { svc, prisma, fotos } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] });
      fotos.avaliar.mockResolvedValue({ estado: 'nao_verificado', motivo: 'não consegui abrir a foto' });
      const r = await svc.passada(1, AGORA);
      expect(prisma.saude_Fotos.upsert).not.toHaveBeenCalled();
      expect(r.naoVerificadas).toBe(1);
      expect(r.parou).toBeNull();
    });

    it('151º candidato fica de fora com parou=teto', async () => {
      const moradores = Array.from({ length: 151 }, (_, i) => morador(i + 1));
      const { svc, fotos } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).toHaveBeenCalledTimes(150);
      expect(fotos.avaliar.mock.calls.map((c: any[]) => c[0])).not.toContain(FOTO(151));
      expect(r.parou).toBe('teto');
    });

    it('SAUDE_VARREDURA_POR_COND muda o teto', async () => {
      process.env.SAUDE_VARREDURA_POR_COND = '3';
      const moradores = Array.from({ length: 5 }, (_, i) => morador(i + 1));
      const { svc, fotos } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).toHaveBeenCalledTimes(3);
      expect(r.parou).toBe('teto');
    });

    it('teto do dia → parou=teto_dia', async () => {
      const moradores = Array.from({ length: 5 }, (_, i) => morador(i + 1));
      const { svc, fotos, prisma } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      fotos.avaliar.mockResolvedValue({ estado: 'nao_verificado', motivo: 'limite de conferências do dia atingido; tente amanhã' });
      const r = await svc.passada(1, AGORA);
      expect(r.parou).toBe('teto_dia');
      expect(fotos.avaliar.mock.calls.length).toBeLessThanOrEqual(2);
      expect(prisma.saude_Varreduras.linhas[0].parou).toBe('teto_dia');
      // A avaliação recusada pelo teto do dia não conta como avaliada.
      expect(r.avaliadas).toBe(0);
      expect(prisma.saude_Varreduras.linhas[0].avaliadas).toBe(0);
    });

    it('tempo: passou de 6 min → parou=tempo', async () => {
      const moradores = Array.from({ length: 5 }, (_, i) => morador(i + 1));
      const { svc, fotos } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) });
      let t = 0;
      svc.agoraMs = () => t;
      fotos.avaliar.mockImplementation(async () => {
        t += 4 * 60_000;
        return { estado: 'boa', hash: 'h' };
      });
      const r = await svc.passada(1, AGORA);
      expect(r.parou).toBe('tempo');
      expect(fotos.avaliar.mock.calls.length).toBeLessThan(5);
    });

    it('pessoa apagada some de saude_fotos', async () => {
      const { svc, prisma } = montar({
        moradores: [morador(1)],
        consentimentos: [aceite(1001)],
        saude_Fotos: [
          { id: 7, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 1, ref: refFoto(FOTO(1)), estado: 'boa' },
          { id: 8, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 99, ref: 'x', estado: 'ruim' },
          { id: 9, id_condominio: 1, pessoa_tipo: 'visitante', pessoa_id: 5, ref: 'x', estado: 'ruim' },
          { id: 10, id_condominio: 2, pessoa_tipo: 'morador', pessoa_id: 50, ref: 'x', estado: 'ruim' },
        ],
      });
      await svc.passada(1, AGORA);
      expect(prisma.saude_Fotos.linhas.map((l: any) => l.id).sort()).toEqual([10, 7]);
    });

    it('voltas: item aberto com E1 resolvida há 2 dias → marcarVoltaDoPainel chamado', async () => {
      const { svc, saude, diagnostico } = montar();
      saude.levantar.mockResolvedValue({
        geradoEm: '', ultimaVarreduraEm: null,
        grupos: [
          { tipo: 'relogio', titulo: '', total: 1, itens: [{ tipo: 'relogio', alvo: { tipo: 'aparelho', id: 12 } }] },
          { tipo: 'foto_ruim', titulo: '', total: 1, itens: [{ tipo: 'foto_ruim', alvo: { tipo: 'morador', id: 3 } }] },
          { tipo: 'foto_a_refazer', titulo: '', total: 1, itens: [{ tipo: 'foto_a_refazer', alvo: { tipo: 'morador', id: 4 } }] },
          { tipo: 'aguardando_aceite', titulo: '', total: 1, itens: [{ tipo: 'aguardando_aceite', alvo: { tipo: 'morador', id: 5 } }] },
          { tipo: 'rosto_erro', titulo: '', total: 0, itens: [], naoVerificado: true },
        ],
      });
      diagnostico.marcarVoltaDoPainel.mockImplementation(async (_c: number, ficha: string) => (ficha === 'aparelhos' ? 1 : 0));
      const r = await svc.passada(1, AGORA);
      expect(saude.levantar).toHaveBeenCalledWith(1, { semCache: true });
      expect(diagnostico.marcarVoltaDoPainel).toHaveBeenCalledWith(1, 'aparelhos', { tipo: 'aparelho', id: 12 }, 'relogio:12', AGORA);
      expect(diagnostico.marcarVoltaDoPainel).toHaveBeenCalledWith(1, 'pessoa', { tipo: 'morador', id: 3 }, 'foto', AGORA);
      expect(diagnostico.marcarVoltaDoPainel).toHaveBeenCalledTimes(2);
      expect(r.voltas).toBe(1);
    });

    it('erro numa pessoa não para a passada', async () => {
      const { svc, fotos, prisma } = montar({ moradores: [morador(1), morador(2), morador(3)], consentimentos: [aceite(1001), aceite(1002), aceite(1003)] });
      fotos.avaliar.mockImplementation(async (f: string) => {
        if (f === FOTO(1)) throw new Error('caiu');
        return { estado: 'boa', hash: 'h' };
      });
      const r = await svc.passada(1, AGORA);
      expect(fotos.avaliar).toHaveBeenCalledTimes(3);
      expect(prisma.saude_Fotos.linhas.map((l: any) => l.pessoa_id).sort()).toEqual([2, 3]);
      expect(r.parou).toBeNull();
    });

    it('erro geral → parou=erro com a mensagem cortada em 255', async () => {
      const { svc, prisma } = montar();
      prisma.moradores.findMany.mockRejectedValue(new Error('x'.repeat(400)));
      const r = await svc.passada(1, AGORA);
      expect(r.parou).toBe('erro');
      expect(prisma.saude_Varreduras.linhas[0].parou).toBe('erro');
      expect(prisma.saude_Varreduras.linhas[0].erro).toHaveLength(255);
    });

    it('toda consulta filtra pelo condomínio', async () => {
      const { svc, prisma } = montar({ moradores: [morador(1), morador(2, { id_condominio: 2 })], consentimentos: [aceite(1001), aceite(1002)] });
      const r = await svc.passada(1, AGORA);
      expect(r.candidatas).toBe(1);
      for (const t of ['moradores', 'pessoas', 'prestadores_servico', 'visitantes', 'saude_Fotos']) {
        for (const [a] of prisma[t].findMany.mock.calls) expect(a.where.id_condominio).toBe(1);
      }
    });
  });

  describe('coleção de rostos (Entrega C)', () => {
    const colecaoFalsa = (resultado: string = 'indexada') => ({
      conferirPessoa: jest.fn(async () => resultado),
      reconciliar: jest.fn(async () => ({ removidas: 0, orfas: 0 })),
    });

    it('candidata com base e foto boa → conferirPessoa chamado; sem base → não chamado', async () => {
      const colecao = colecaoFalsa();
      const { svc } = montar(
        {
          moradores: [morador(1), morador(2), morador(3)],
          consentimentos: [aceite(1001), aceite(1003)],
          // O 3 tem o veredito de sempre (iguais): a coleção é conferida mesmo assim.
          saude_Fotos: [{ id: 9, id_condominio: 1, pessoa_tipo: 'morador', pessoa_id: 3, ref: refFoto(FOTO(3)) }],
        },
        { colecao },
      );
      const r = await svc.passada(1, AGORA);
      expect(colecao.conferirPessoa.mock.calls.map((c) => c.join(':')).sort()).toEqual(['morador:1', 'morador:3']);
      expect(r.indexadas).toBe(2);
      expect(r.iguais).toBe(1);
    });

    it('conferirPessoa "teto" → não é chamado de novo na passada e as fotos seguem avaliadas', async () => {
      const colecao = colecaoFalsa('teto');
      const moradores = Array.from({ length: 6 }, (_, i) => morador(i + 1));
      const { svc, fotos } = montar({ moradores, consentimentos: moradores.map((m) => aceite(m.id_user)) }, { colecao });
      const r = await svc.passada(1, AGORA);
      // Dois trabalhadores: no máximo um pedido em voo de cada um antes do "teto".
      expect(colecao.conferirPessoa.mock.calls.length).toBeLessThanOrEqual(2);
      expect(fotos.avaliar).toHaveBeenCalledTimes(6);
      expect(r.avaliadas).toBe(6);
      expect(r.indexadas).toBe(0);
    });

    it('conferirPessoa que lança: só aviso no log, naoVerificadas não muda', async () => {
      const colecao = colecaoFalsa();
      colecao.conferirPessoa.mockRejectedValue(new Error('caiu'));
      const { svc } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] }, { colecao });
      const r = await svc.passada(1, AGORA);
      expect(r.naoVerificadas).toBe(0);
      expect(r.avaliadas).toBe(1);
      expect(r.parou).toBeNull();
    });

    it('fim da passada chama reconciliar; passada desligada não chama', async () => {
      const a = colecaoFalsa();
      const ligada = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] }, { colecao: a });
      await ligada.svc.passada(1, AGORA);
      expect(a.reconciliar).toHaveBeenCalledWith(1);

      const b = colecaoFalsa();
      const desligada = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] }, { colecao: b });
      desligada.prisma.condominios.findFirst.mockImplementation(async () => ({ saude_varredura: 0 }));
      const r = await desligada.svc.passada(1, AGORA);
      expect(r.parou).toBe('desligada');
      expect(b.reconciliar).not.toHaveBeenCalled();
    });

    it('reconciliar que lança não derruba a passada', async () => {
      const colecao = colecaoFalsa();
      colecao.reconciliar.mockRejectedValue(new Error('x'));
      const { svc } = montar({ moradores: [morador(1)], consentimentos: [aceite(1001)] }, { colecao });
      const r = await svc.passada(1, AGORA);
      expect(r.parou).toBeNull();
    });

    it('baseDoMorador: mesmas respostas que a regra de antes (maior com aceite, menor com termo, marca do operador)', () => {
      const menor = new Date(Date.now() - 10 * 365 * 86_400_000);
      const m = (extra: any) => ({ data_nascimento: adulto, extra2: null, face_sync_error: null, ...extra });
      expect(baseDoMorador(m({}), true)).toBe(true);
      expect(baseDoMorador(m({}), false)).toBe(false);
      expect(baseDoMorador(m({ data_nascimento: null }), true)).toBe(false);
      expect(baseDoMorador(m({ data_nascimento: menor }), true)).toBe(false);
      expect(baseDoMorador(m({ data_nascimento: menor, extra2: MARCA_TERMO_RESPONSAVEL }), true)).toBe(true);
      expect(baseDoMorador(m({ data_nascimento: menor, extra2: MARCA_TERMO_RESPONSAVEL }), false)).toBe(false);
      expect(baseDoMorador(m({ face_sync_error: REVOGADO_PELO_OPERADOR }), true)).toBe(false);
    });
  });
});
