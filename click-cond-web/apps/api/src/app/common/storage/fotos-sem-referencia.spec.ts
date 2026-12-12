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

  it('apaga só o objeto velho e sem referência; o recente (upload em curso) e o referenciado ficam', async () => {
    const { svc, storage } = montar(
      {
        'visitantes/': [
          { Key: 'visitantes/velho-orfao.jpg', LastModified: new Date(agora - 30 * DIA) },
          { Key: 'visitantes/recente.jpg', LastModified: new Date(agora - 3_600_000) },
          { Key: 'visitantes/velho-em-uso.jpg', LastModified: new Date(agora - 30 * DIA) },
        ],
      },
      { pessoas: ['https://pub.example.com/visitantes/velho-em-uso.jpg'] },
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
    const muitos = Array.from({ length: 10 }, (_, i) => ({ Key: `moradores/${i}.jpg`, LastModified: new Date(agora - 30 * DIA) }));
    const { svc, storage } = montar({ 'moradores/': muitos });
    svc.lote = 3;
    await svc.varrer();
    expect(chavesApagadas(storage)).toHaveLength(3);
  });

  it('sem permissão de listar o bucket: registra e não apaga nada (nunca lança)', async () => {
    const { svc, storage } = montar({});
    storage.client.send.mockRejectedValue(Object.assign(new Error('Access Denied'), { name: 'AccessDenied' }));
    await expect(svc.varrer()).resolves.toMatchObject({ apagados: 0 });
  });
});
