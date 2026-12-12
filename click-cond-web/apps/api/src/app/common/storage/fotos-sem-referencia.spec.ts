import { StorageService } from './storage.service';
import {
  COLUNAS_COM_ARQUIVO,
  PREFIXOS_VARREDURA_FOTOS,
  VarreduraFotosOrfasService,
  apagarFotosSemReferencia,
  arquivoAindaReferenciado,
} from './fotos-sem-referencia';

/**
 * C10 (12/12): excluir conta, morador, pessoa ou prestador, trocar a foto ou purgar o condomínio
 * deixava o rosto no bucket para sempre. O arquivo sai junto — só quando nenhuma outra linha ainda
 * aponta para ele (a mesma URL é copiada entre Pessoa, Visitantes, convite e pedido do interfone).
 */

function storageDeTeste() {
  const OLD = { ...process.env };
  process.env.R2_ACCESS_KEY_ID = 'k';
  process.env.R2_SECRET_ACCESS_KEY = 's';
  process.env.R2_BUCKET = 'bkt';
  process.env.R2_PUBLIC_URL = 'https://pub.example.com';
  const svc: any = new StorageService();
  process.env = OLD;
  svc.client = { send: jest.fn().mockResolvedValue({}) };
  return svc as StorageService & { client: { send: jest.Mock } };
}

/** Prisma com todas as colunas de arquivo; `refs` = valores gravados em cada uma. */
function prismaComRefs(refs: Record<string, string[]> = {}) {
  const prisma: any = { isConnected: true };
  for (const [modelo, campos] of COLUNAS_COM_ARQUIVO) {
    prisma[modelo] = {
      count: jest.fn(async ({ where }: any) => {
        const valores = refs[modelo] ?? [];
        const termos: string[] = where.OR.map((c: any) => Object.values(c)[0] as any).map((f: any) => f.contains);
        return valores.filter((v) => termos.some((t) => v.includes(t))).length;
      }),
      findMany: jest.fn(async ({ select }: any) => {
        const campo = Object.keys(select)[0];
        return (refs[modelo] ?? []).map((v) => ({ [campo]: v }));
      }),
    };
    void campos;
  }
  return prisma;
}

const chavesApagadas = (s: { client: { send: jest.Mock } }) =>
  s.client.send.mock.calls.map((c: any) => c[0]?.input?.Key).filter(Boolean);

describe('apagarFotosSemReferencia', () => {
  it('apaga a foto que mais nada referencia', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    const r = await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r.apagadas).toBe(1);
    expect(chavesApagadas(storage)).toEqual(['visitantes/1-a.jpg']);
  });

  it('nunca apaga a foto ainda referenciada por outra linha (Visitantes copiou a URL da Pessoa)', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs({ visitantes: ['https://pub.example.com/visitantes/1-a.jpg'] });
    const r = await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r).toMatchObject({ apagadas: 0, mantidas: 1 });
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('referência pela URL assinada ou por outro host do bucket também segura o arquivo (busca pela chave)', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs({ interfone_Pedidos: ['https://bkt.s3.sa-east-1.amazonaws.com/interfone/9-z.jpg?X-Amz=1'] });
    await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/interfone/9-z.jpg'], ['interfone/']);
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('fora do prefixo do dono, data URL, nulo e URL de outro host: não apaga nada', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    await apagarFotosSemReferencia(
      prisma,
      storage,
      ['https://pub.example.com/documentos/ata.pdf', 'data:image/jpeg;base64,AAAA', null, undefined, '', 'https://outro.com/visitantes/x.jpg'],
      ['visitantes/'],
    );
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('a mesma URL repetida vira uma exclusão só', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    const u = 'https://pub.example.com/moradores/1-a.jpg';
    await apagarFotosSemReferencia(prisma, storage, [u, u], ['moradores/']);
    expect(chavesApagadas(storage)).toEqual(['moradores/1-a.jpg']);
  });

  it('falha ao conferir as referências: na dúvida, mantém (e nunca lança)', async () => {
    const storage = storageDeTeste();
    const prisma = prismaComRefs();
    prisma.pessoas.count.mockRejectedValueOnce(new Error('banco fora'));
    const r = await apagarFotosSemReferencia(prisma, storage, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r.falhas).toBe(1);
    expect(storage.client.send).not.toHaveBeenCalled();
  });

  it('modelo faltando no cliente do banco conta como referenciado (nunca apaga às cegas)', async () => {
    const prisma = prismaComRefs();
    delete prisma.interfone_Chamadas;
    await expect(arquivoAindaReferenciado(prisma, 'interfone/1.jpg')).rejects.toThrow();
  });

  it('storage desligado: não faz nada', async () => {
    const prisma = prismaComRefs();
    const r = await apagarFotosSemReferencia(prisma, { enabled: false } as any, ['https://pub.example.com/visitantes/1-a.jpg'], ['visitantes/']);
    expect(r.apagadas).toBe(0);
    expect(prisma.pessoas.count).not.toHaveBeenCalled();
  });
});

describe('VarreduraFotosOrfasService (rede de segurança: órfãos antigos e exclusões que falharam)', () => {
  const DIA = 24 * 3_600_000;
  const agora = Date.UTC(2026, 11, 12, 12);

  function montar(objetos: Record<string, Array<{ Key: string; LastModified: Date }>>, refs: Record<string, string[]> = {}) {
    const storage = storageDeTeste();
    storage.client.send.mockImplementation(async (cmd: any) => {
      if (cmd?.input?.Prefix !== undefined) {
        return { Contents: objetos[cmd.input.Prefix] ?? [], IsTruncated: false };
      }
      return {};
    });
    const prisma = prismaComRefs(refs);
    const svc = new VarreduraFotosOrfasService(prisma, storage);
    svc.agora = () => agora;
    return { svc, storage, prisma };
  }

  /** `n` objetos velhos em uso na pasta, todos referenciados por `pessoas` (para a proporção de órfãos ficar baixa). */
  function emUso(prefixo: string, n: number) {
    const objetos = Array.from({ length: n }, (_, i) => ({ Key: `${prefixo}em-uso-${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const refs = objetos.map((o) => `https://pub.example.com/${o.Key}`);
    return { objetos, refs };
  }

  it('apaga só o objeto velho e sem referência; o recente (upload em curso) e o referenciado ficam', async () => {
    const uso = emUso('visitantes/', 8);
    const { svc, storage } = montar(
      {
        'visitantes/': [
          { Key: 'visitantes/velho-orfao.jpg', LastModified: new Date(agora - 30 * DIA) },
          { Key: 'visitantes/recente.jpg', LastModified: new Date(agora - 3_600_000) },
          ...uso.objetos,
        ],
      },
      { pessoas: uso.refs },
    );
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual(['visitantes/velho-orfao.jpg']);
    expect(r.apagados).toBe(1);
  });

  it('varre as pastas de biometria (moradores, visitantes, convites, interfone, prestadores)', async () => {
    const { svc, storage } = montar({});
    await svc.varrer();
    const prefixos = storage.client.send.mock.calls.map((c: any) => c[0]?.input?.Prefix).filter((p: any) => p !== undefined);
    expect(prefixos).toEqual([...PREFIXOS_VARREDURA_FOTOS]);
  });

  it('respeita o teto do lote por passada', async () => {
    const uso = emUso('moradores/', 60);
    const orfaos = Array.from({ length: 10 }, (_, i) => ({ Key: `moradores/${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const { svc, storage } = montar({ 'moradores/': [...orfaos, ...uso.objetos] }, { moradores: uso.refs });
    svc.lote = 3;
    await svc.varrer();
    expect(chavesApagadas(storage)).toHaveLength(3);
  });

  // 12/12 (revisão da integração): a varredura apaga o que o banco DESTE processo não referencia. Um
  // processo ligado a outro banco (API local contra o RDS com outro bucket, restauração de backup,
  // staging) veria quase tudo como órfão. As travas abortam a passada inteira, antes de apagar qualquer coisa.
  it('trava de sanidade: pasta com objetos e NENHUMA referência no banco aborta a passada inteira', async () => {
    const uso = emUso('moradores/', 9);
    const { svc, storage } = montar(
      {
        'moradores/': [{ Key: 'moradores/orfao.jpg', LastModified: new Date(agora - 30 * DIA) }, ...uso.objetos],
        'visitantes/': [{ Key: 'visitantes/x.jpg', LastModified: new Date(agora - 30 * DIA) }],
      },
      { moradores: uso.refs },
    );
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r).toMatchObject({ apagados: 0, abortada: expect.stringContaining('visitantes/') });
  });

  it('trava de sanidade: mais de 20% dos objetos da pasta como candidatos a órfão aborta a passada', async () => {
    const uso = emUso('visitantes/', 7);
    const orfaos = Array.from({ length: 3 }, (_, i) => ({ Key: `visitantes/orfao-${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const { svc, storage } = montar({ 'visitantes/': [...orfaos, ...uso.objetos] }, { pessoas: uso.refs });
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
    expect(r).toMatchObject({ apagados: 0, abortada: expect.stringContaining('visitantes/') });
  });

  it('exatamente 20% de candidatos ainda passa (o limite é "mais de")', async () => {
    const uso = emUso('visitantes/', 8);
    const orfaos = Array.from({ length: 2 }, (_, i) => ({ Key: `visitantes/orfao-${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const { svc, storage } = montar({ 'visitantes/': [...orfaos, ...uso.objetos] }, { pessoas: uso.refs });
    const r = await svc.varrer();
    expect(chavesApagadas(storage)).toHaveLength(2);
    expect(r.abortada).toBeUndefined();
  });

  it('a trava olha a pasta toda antes de apagar: o problema numa pasta posterior não deixa apagar nada na anterior', async () => {
    const usoM = emUso('moradores/', 9);
    const usoV = emUso('visitantes/', 2);
    const { svc, storage } = montar(
      {
        'moradores/': [{ Key: 'moradores/orfao.jpg', LastModified: new Date(agora - 30 * DIA) }, ...usoM.objetos],
        'visitantes/': [{ Key: 'visitantes/orfao.jpg', LastModified: new Date(agora - 30 * DIA) }, ...usoV.objetos],
      },
      { moradores: usoM.refs, pessoas: usoV.refs },
    );
    await svc.varrer();
    expect(chavesApagadas(storage)).toEqual([]);
  });

  it('sem permissão de listar o bucket: registra e não apaga nada (nunca lança)', async () => {
    const { svc, storage } = montar({});
    storage.client.send.mockRejectedValue(Object.assign(new Error('Access Denied'), { name: 'AccessDenied' }));
    await expect(svc.varrer()).resolves.toMatchObject({ apagados: 0 });
  });
});

describe('VarreduraFotosOrfasService — só liga com FOTOS_ORFAS_VARREDURA=on (opt-in, 12/12)', () => {
  const OLD = process.env['FOTOS_ORFAS_VARREDURA'];
  afterEach(() => {
    if (OLD === undefined) delete process.env['FOTOS_ORFAS_VARREDURA'];
    else process.env['FOTOS_ORFAS_VARREDURA'] = OLD;
    jest.restoreAllMocks();
  });

  function iniciar(valor: string | undefined) {
    if (valor === undefined) delete process.env['FOTOS_ORFAS_VARREDURA'];
    else process.env['FOTOS_ORFAS_VARREDURA'] = valor;
    const intervalo = jest.spyOn(global, 'setInterval');
    const svc = new VarreduraFotosOrfasService({} as any, { enabled: true } as any);
    svc.onModuleInit();
    svc.onModuleDestroy();
    return intervalo;
  }

  it.each([undefined, '', 'off', 'true', '1'])('variável %p: não agenda nada (API local, staging, restauração)', (valor) => {
    expect(iniciar(valor)).not.toHaveBeenCalled();
  });

  it.each(['on', 'ON', ' on '])('variável %p: agenda a passada diária', (valor) => {
    expect(iniciar(valor)).toHaveBeenCalledTimes(1);
  });
});
