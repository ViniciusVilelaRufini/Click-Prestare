import { ConflictException } from '@nestjs/common';
import { AvisosService } from './avisos.service';

const GRADE = JSON.stringify(Array.from({ length: 7 }, () => ({ nome: 'Dia', horarios: [{ horarioDe: '08:00', horarioAte: '22:00' }] })));
const em = (hora: string) => new Date(`2026-12-22T${hora}-03:00`);
const NOITE = em('23:42:00');
const mais = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
const porteiro = { sub: 9, nome: 'Ana', tipo_sub: 'funcionario_portaria', id_condominio: 5 } as any;

/** Prisma de mentira só com o que o serviço usa (where por igualdade, in, gte, lt, gt). */
function tabela(linhas: any[]) {
  const copia = (l: any) => (l ? { ...l } : null);
  const bate = (l: any, w: any = {}) =>
    Object.entries(w).every(([k, v]: any) => {
      if (v === null || typeof v !== 'object' || v instanceof Date) return (l[k] ?? null) === v;
      return (!v.in || v.in.includes(l[k])) && (!v.gte || (l[k] && l[k] >= v.gte)) && (!v.lt || l[k] < v.lt) && (v.gt === undefined || l[k] > v.gt);
    });
  return {
    linhas,
    findFirst: jest.fn(async ({ where }: any) => copia(linhas.find((l) => bate(l, where)))),
    findUnique: jest.fn(async ({ where }: any) => copia(linhas.find((l) => bate(l, where)))),
    findMany: jest.fn(async ({ where, take }: any) => linhas.filter((l) => bate(l, where)).slice(0, take)),
    count: jest.fn(async ({ where }: any) => linhas.filter((l) => bate(l, where)).length),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const alvo = linhas.filter((l) => bate(l, where));
      alvo.forEach((l) => Object.assign(l, data));
      return { count: alvo.length };
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      for (const l of linhas.filter((x) => bate(x, where))) linhas.splice(linhas.indexOf(l), 1);
    }),
    create: jest.fn(async ({ data }: any) => {
      if (data.chave_aberta && linhas.some((l) => l.chave_aberta === data.chave_aberta)) throw Object.assign(new Error('dup'), { code: 'P2002' });
      const l = { id: linhas.length + 1, situacao: 'aberto', foto: null, resolvido_em: null, resolvido_por: null, ...data };
      linhas.push(l);
      return l;
    }),
  };
}

function montar(cam: any = {}) {
  const prisma: any = {
    monitoramento_Cameras: tabela([{
      id: 1, id_condominio: 5, nome: 'Piscina', area: null, avisar_parado: 0, parado_seg: 120, parado_de: '22:00', parado_ate: '06:00',
      avisar_sem_imagem: 1, avisar_carona: 0, id_device_passagem: null, sem_imagem_desde: null, visto_em: null, ...cam,
    }]),
    monitoramento_Avisos: tabela([]),
    acessos_Facial: tabela([]),
    ocorrencias: { update: jest.fn() },
  };
  const storage = {
    uploadDataUrl: jest.fn(async (_: string, p: string) => `https://b/${p.replace(/\/$/, '')}/1.jpg`),
    ehArquivoDoBucket: () => true, deleteUrl: jest.fn(async () => true), lerArquivoBytes: jest.fn(async () => Buffer.from('x')),
  };
  const realtime = { emitirPortaria: jest.fn() };
  const ocorrencias = { exigirCategoria: jest.fn(), create: jest.fn(async (_d?: any, _a?: any) => ({ id: 77 })) };
  const s = new AvisosService(prisma, storage as any, realtime as any, ocorrencias as any, { registrar: jest.fn() } as any);
  return { s, prisma, storage, realtime, ocorrencias, avisos: prisma.monitoramento_Avisos.linhas as any[], cam: prisma.monitoramento_Cameras.linhas[0] };
}
const piscina = { area: { nome: 'Piscina', horarios: GRADE } };

describe('AvisosService: leitura', () => {
  it('pessoa em área fechada: um aviso, foto pedida, console avisado', async () => {
    const { s, avisos, realtime } = montar(piscina);
    expect(await s.leitura(5, 1, { pessoa: true, ha_ms: 0 }, NOITE)).toEqual({ aviso: 1, quer_foto: true });
    expect(avisos[0]).toMatchObject({ tipo: 'area_fechada', texto: 'Pessoa em Piscina (fechada desde 22:00)', camera_nome: 'Piscina' });
    expect(realtime.emitirPortaria).toHaveBeenCalledWith(5, 'monitoramento:aviso', { id: 1 });
    await s.leitura(5, 1, { pessoa: true, ha_ms: 60_000 }, mais(NOITE, 1));
    expect(avisos).toHaveLength(1);
    expect(realtime.emitirPortaria).toHaveBeenCalledTimes(1);
  });

  it('aberta, sem ninguém, sem horário cadastrado ou de outro condomínio: nada', async () => {
    const { s, avisos, cam } = montar(piscina);
    await s.leitura(5, 1, { pessoa: true }, em('15:00:00'));
    await s.leitura(5, 1, { pessoa: false }, NOITE);
    cam.area = { nome: 'Piscina', horarios: null };
    await s.leitura(5, 1, { pessoa: true }, NOITE);
    await expect(s.leitura(6, 1, { pessoa: true }, NOITE)).rejects.toThrow('não encontrada');
    expect(avisos).toHaveLength(0);
  });

  it('dois consoles ao mesmo tempo: um aviso só', async () => {
    const { s, avisos } = montar(piscina);
    await Promise.all([1, 2, 3].map(() => s.leitura(5, 1, { pessoa: true }, NOITE)));
    expect(avisos).toHaveLength(1);
  });

  it('resolvido silencia 30 min; aberto e esquecido vira outro aviso', async () => {
    const { s, avisos } = montar(piscina);
    await s.leitura(5, 1, { pessoa: true }, NOITE);
    Object.assign(avisos[0], { situacao: 'ok', chave_aberta: null, resolvido_em: NOITE });
    await s.leitura(5, 1, { pessoa: true }, mais(NOITE, 29));
    expect(avisos).toHaveLength(1);
    await s.leitura(5, 1, { pessoa: true }, mais(NOITE, 31));
    expect(avisos).toHaveLength(2);
    await s.leitura(5, 1, { pessoa: true }, mais(NOITE, 62));
    expect(avisos.map((a) => a.situacao)).toEqual(['ok', 'sem_resposta', 'aberto']);
  });

  it('parado: só depois do tempo, só na faixa e só com a regra ligada', async () => {
    const { s, avisos, cam } = montar({ avisar_parado: 1 });
    await s.leitura(5, 1, { pessoa: true, ha_ms: 119_000 }, NOITE);
    await s.leitura(5, 1, { pessoa: true, ha_ms: 500_000 }, em('15:00:00'));
    cam.avisar_parado = 0;
    await s.leitura(5, 1, { pessoa: true, ha_ms: 500_000 }, NOITE);
    expect(avisos).toHaveLength(0);
    cam.avisar_parado = 1;
    await s.leitura(5, 1, { pessoa: true, ha_ms: 121_000 }, NOITE);
    expect(avisos[0].texto).toBe('Alguém parado há 2 min');
  });

  it('sem imagem: espera 2 min, não pede foto, fecha quando volta, e resolvido não repete na mesma queda', async () => {
    const { s, avisos } = montar();
    await s.leitura(5, 1, { sem_imagem_ms: 60_000 }, NOITE);
    expect(avisos).toHaveLength(0);
    expect(await s.leitura(5, 1, { sem_imagem_ms: 0 }, mais(NOITE, 1.5))).toEqual({ aviso: null, quer_foto: false }); // agente reiniciou: vale a queda de antes
    expect(avisos[0]).toMatchObject({ tipo: 'sem_imagem', situacao: 'aberto' });
    Object.assign(avisos[0], { situacao: 'ok', chave_aberta: null, resolvido_em: mais(NOITE, 2) });
    await s.leitura(5, 1, { sem_imagem_ms: 9_000_000 }, mais(NOITE, 150));
    expect(avisos).toHaveLength(1);
    await s.leitura(5, 1, {}, mais(NOITE, 151));
    await s.leitura(5, 1, { sem_imagem_ms: 130_000 }, mais(NOITE, 160));
    expect(avisos).toHaveLength(2);
    await s.leitura(5, 1, {}, mais(NOITE, 161));
    expect(avisos[1]).toMatchObject({ situacao: 'voltou', chave_aberta: null });
  });

  it('carona: mais gente do que acessos; sem acesso nenhum não dá para dizer', async () => {
    const { s, avisos, prisma } = montar({ avisar_carona: 1, id_device_passagem: 3 });
    await s.leitura(5, 1, { cruzou: 2 }, NOITE);
    expect(avisos).toHaveLength(0);
    const acesso = { id_condominio: 5, id_device: 3, evento: 'entrada', timestamp: mais(NOITE, -0.25) };
    prisma.acessos_Facial.linhas.push(acesso, { ...acesso, id_device: 4 }, { ...acesso, evento: 'negado' }, { ...acesso, timestamp: mais(NOITE, -5) });
    await s.leitura(5, 1, { cruzou: 1 }, NOITE);
    expect(avisos).toHaveLength(0);
    await s.leitura(5, 1, { cruzou: 2 }, NOITE);
    expect(avisos[0].texto).toBe('Possível carona: 2 pessoas passaram, 1 acesso liberado');
  });
});

describe('AvisosService: foto, resolver e retenção', () => {
  const comAviso = async () => {
    const m = montar(piscina);
    await m.s.leitura(5, 1, { pessoa: true }, NOITE);
    return m;
  };

  it('guarda uma foto só, e só do próprio condomínio', async () => {
    const { s, avisos, storage } = await comAviso();
    expect(await s.foto(6, 1, Buffer.from('a'))).toEqual({ ok: false });
    expect(await s.foto(5, 1, Buffer.from('a'))).toEqual({ ok: true });
    expect(avisos[0].foto).toBe('https://b/monitoramento/1.jpg');
    expect(await s.foto(5, 1, Buffer.from('a'))).toEqual({ ok: false });
    expect(storage.uploadDataUrl).toHaveBeenCalledTimes(1);
  });

  it('está tudo certo: fecha com o nome; o segundo clique sabe quem foi', async () => {
    const { s, avisos } = await comAviso();
    await s.resolver(5, 1, { acao: 'ok' }, porteiro);
    expect(avisos[0]).toMatchObject({ situacao: 'ok', resolvido_por: 'Ana', chave_aberta: null });
    await expect(s.resolver(5, 1, { acao: 'ok' }, porteiro)).rejects.toThrow(new ConflictException('Este aviso já foi resolvido por Ana.'));
    await expect(s.resolver(6, 1, { acao: 'ok' }, porteiro)).rejects.toThrow('não encontrado');
  });

  it('registrar ocorrência: autoria do token e cópia da foto; se falhar, o aviso continua aberto', async () => {
    const { s, avisos, ocorrencias, prisma } = await comAviso();
    await s.foto(5, 1, Buffer.from('a'));
    ocorrencias.create.mockRejectedValueOnce(new Error('banco'));
    await expect(s.resolver(5, 1, { acao: 'ocorrencia', tipo: 2 }, porteiro)).rejects.toThrow('banco');
    expect(avisos[0]).toMatchObject({ situacao: 'aberto', chave_aberta: '1:area_fechada', resolvido_por: null });
    expect(await s.resolver(5, 1, { acao: 'ocorrencia', tipo: 2 }, porteiro)).toEqual({ ok: true, id_ocorrencia: 77 });
    expect(ocorrencias.create).toHaveBeenLastCalledWith(
      { descricao: 'Pessoa em Piscina (fechada desde 22:00) (Piscina)', tipo: 2, id_condominio: 5 },
      { origem: 'portaria', id_funcionario_portaria: 9 },
    );
    expect(prisma.ocorrencias.update).toHaveBeenCalledWith({ where: { id: 77 }, data: { anexos: 'https://b/ocorrencias/1.jpg' } });
    expect(avisos[0]).toMatchObject({ situacao: 'ocorrencia', id_ocorrencia: 77 });
  });

  it('30 dias: apaga a foto e depois a linha; foto que não saiu segura a linha', async () => {
    const { s, avisos, storage } = await comAviso();
    await s.foto(5, 1, Buffer.from('a'));
    expect(await s.expurgar(mais(NOITE, 29 * 1440))).toBe(true);
    expect(avisos).toHaveLength(1);
    storage.deleteUrl.mockResolvedValueOnce(false);
    expect(await s.expurgar(mais(NOITE, 31 * 1440))).toBe(false);
    expect(avisos).toHaveLength(1);
    expect(await s.expurgar(mais(NOITE, 31 * 1440))).toBe(true);
    expect(avisos).toHaveLength(0);
  });
});
