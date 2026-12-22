import { BadRequestException } from '@nestjs/common';
import { ComunicadosService } from './comunicados.service';
import { StorageService } from '../common/storage/storage.service';

jest.mock('./avisar-moradores.util', () => ({ avisarMoradoresDoCondominio: jest.fn(async () => undefined) }));

/**
 * Anexos do comunicado (Task 3): até 5, PDF ou imagem, 10 MB cada, no bucket
 * privado (pasta comunicados/), pelo mesmo caminho dos anexos de assembleia.
 */
describe('ComunicadosService — anexos', () => {
  const BUCKET = 'prestare-arquivos-teste';
  const BASE = `https://${BUCKET}.s3.sa-east-1.amazonaws.com`;
  const GRAVADO = `${BASE}/comunicados/1700000000000-gravado.pdf`;
  const ALHEIO = `${BASE}/assembleias/1700000000000-alheio.pdf`;
  const sindico: any = { sub: 1, typeAccess: 'Sindico', user: { id: 1 } };
  const ambienteOriginal = { ...process.env };
  const PDF = 'data:application/pdf;base64,JVBERi0xLjQK';
  const PNG = 'data:image/png;base64,iVBORw0KGgo=';

  afterEach(() => {
    process.env = { ...ambienteOriginal };
  });

  function criarStorage() {
    process.env.AWS_ACCESS_KEY_ID = 'AKIAEXEMPLOEXEMPLO00';
    process.env.AWS_SECRET_ACCESS_KEY = 'segredo-de-teste-que-nao-existe-na-aws';
    process.env.AWS_S3_BUCKET_NAME = BUCKET;
    process.env.AWS_S3_BASE_URL = BASE;
    process.env.AWS_S3_BUCKET_REGION = 'sa-east-1';
    for (const k of ['R2_ACCESS_KEY_ID', 'R2_BUCKET', 'R2_PUBLIC_URL', 'R2_ENDPOINT']) delete process.env[k];
    const storage = new StorageService();
    let n = 0;
    jest.spyOn(storage, 'uploadDataUrl').mockImplementation(async (_d: string, prefix: string) => `${BASE}/${prefix}/novo-${++n}.pdf`);
    jest.spyOn(storage, 'deleteUrl').mockImplementation(async () => true);
    return storage;
  }

  function build(antes: Record<string, unknown> = {}) {
    const linhaAntes = { id: 11, id_condominio: 1, titulo: 'a', descricao: 'b', alvo: 'todos', anexos: GRAVADO, ...antes };
    const prisma: any = {
      isConnected: true,
      comunicados: {
        create: jest.fn(async (a: any) => ({ id: 11, ...a.data })),
        update: jest.fn(async (a: any) => ({ ...linhaAntes, ...a.data })),
        findUnique: jest.fn(async () => linhaAntes),
        findFirst: jest.fn(async () => linhaAntes),
        delete: jest.fn(async () => linhaAntes),
      },
      apartamentos: { findMany: jest.fn(async () => []) },
      users: { findMany: jest.fn(async () => []) },
    };
    const tenant: any = {
      assertCondominio: jest.fn(async () => undefined),
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
    };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const storage = criarStorage();
    const service = new ComunicadosService(
      prisma,
      auditoria as any,
      tenant,
      { sendPushNotification: jest.fn() } as any,
      storage,
    );
    return { service, prisma, storage, auditoria };
  }

  it('data URLs de PDF e imagem sobem em comunicados/ e a coluna grava as URLs com ";"', async () => {
    const { service, prisma, storage } = build();
    await service.create({ titulo: 'Obra', anexos: [PDF, PNG], id_condominio: 1 } as any, sindico);
    expect((storage.uploadDataUrl as jest.Mock).mock.calls.map((c) => c[1])).toEqual(['comunicados', 'comunicados']);
    expect(prisma.comunicados.create.mock.calls[0][0].data.anexos).toBe(
      `${BASE}/comunicados/novo-1.pdf;${BASE}/comunicados/novo-2.pdf`,
    );
  });

  it('6 anexos → 400 sem subir nada', async () => {
    const { service, prisma, storage } = build();
    await expect(
      service.create({ titulo: 'Obra', anexos: Array(6).fill(PDF), id_condominio: 1 } as any, sindico),
    ).rejects.toThrow(new BadRequestException('Anexe no máximo 5 arquivos.'));
    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it.each([
    ['data:text/html;base64,PGgxPm9pPC9oMT4='],
    ['data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='],
    ['data:application/msword;base64,AAAA'],
  ])('%s → 400 "Anexo deve ser PDF ou imagem."', async (anexo) => {
    const { service, prisma, storage } = build();
    await expect(service.create({ titulo: 'Obra', anexos: [PDF, anexo], id_condominio: 1 } as any, sindico)).rejects.toThrow(
      new BadRequestException('Anexo deve ser PDF ou imagem.'),
    );
    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  const dataUrl = (mime: string, bytes: Buffer | string) =>
    `data:${mime};base64,${Buffer.from(bytes as any).toString('base64')}`;
  const BYTES_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const BYTES_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  const BYTES_WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);
  const BYTES_PDF = Buffer.from('%PDF-1.7 %...');

  it.each([
    ['PNG com bytes de HTML', dataUrl('image/png', '<html><script>alert(1)</script></html>')],
    ['JPEG com SVG', dataUrl('image/jpeg', '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')],
    ['PNG com bytes de PDF', dataUrl('image/png', BYTES_PDF)],
    ['PDF com bytes de PNG', dataUrl('application/pdf', BYTES_PNG)],
    ['data URL vazia', 'data:application/pdf;base64,'],
    ['image/gif (fora da lista)', dataUrl('image/gif', Buffer.from('GIF89a......'))],
    ['image/heic (fora da lista)', dataUrl('image/heic', Buffer.from('....ftypheic'))],
  ])('conteúdo conferido: %s → 400 sem upload', async (_nome, anexo) => {
    const { service, prisma, storage } = build();
    await expect(service.create({ titulo: 'Obra', anexos: [anexo], id_condominio: 1 } as any, sindico)).rejects.toThrow(
      new BadRequestException('Anexo deve ser PDF ou imagem.'),
    );
    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it.each([
    ['image/png', BYTES_PNG],
    ['image/jpeg', BYTES_JPEG],
    ['image/jpg', BYTES_JPEG],
    ['image/webp', BYTES_WEBP],
    ['application/pdf', BYTES_PDF],
  ])('%s com cabeçalho real → aceito', async (mime, bytes) => {
    const { service, storage } = build();
    await service.create({ titulo: 'Obra', anexos: [dataUrl(mime, bytes)], id_condominio: 1 } as any, sindico);
    expect(storage.uploadDataUrl).toHaveBeenCalledTimes(1);
  });

  it('anexo já gravado repetido na edição entra uma vez só', async () => {
    const { service, prisma } = build();
    await service.update(11, { anexos: [GRAVADO, `${GRAVADO}?X-Amz-Signature=x`] } as any, sindico);
    expect(prisma.comunicados.update.mock.calls[0][0].data.anexos).toBe(GRAVADO);
  });

  it('anexo acima de 10 MB → 400', async () => {
    const { service, storage } = build();
    const grande = `data:application/pdf;base64,${'A'.repeat(Math.ceil((10 * 1024 * 1024 * 4) / 3) + 8)}`;
    await expect(service.create({ titulo: 'Obra', anexos: [grande], id_condominio: 1 } as any, sindico)).rejects.toThrow(
      new BadRequestException('Anexo acima de 10 MB.'),
    );
    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
  });

  it('URL do bucket que não é do comunicado → recusada (exigirArquivoDoRegistro)', async () => {
    const { service, prisma, storage } = build();
    const spy = jest.spyOn(storage, 'exigirArquivoDoRegistro');
    await expect(service.update(11, { anexos: [ALHEIO] } as any, sindico)).rejects.toThrow(
      new BadRequestException('Arquivo inválido.'),
    );
    expect(spy).toHaveBeenCalled();
    expect(prisma.comunicados.update).not.toHaveBeenCalled();
    // Na criação não há anexo gravado: qualquer URL do bucket é recusada.
    await expect(service.create({ titulo: 'Obra', anexos: [GRAVADO], id_condominio: 1 } as any, sindico)).rejects.toThrow(
      'Arquivo inválido.',
    );
  });

  it('URL fora do bucket é recusada (só data URL ou anexo já gravado)', async () => {
    const { service, prisma } = build();
    await expect(
      service.create({ titulo: 'Obra', anexos: ['https://exemplo.com/a.pdf'], id_condominio: 1 } as any, sindico),
    ).rejects.toThrow('Arquivo inválido.');
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it('"externo;URL do bucket" num item só não passa (cada parte é conferida)', async () => {
    const { service } = build();
    await expect(
      service.update(11, { anexos: [`${GRAVADO};${ALHEIO}`] } as any, sindico),
    ).rejects.toThrow('Arquivo inválido.');
  });

  it('edição mantém o anexo já gravado (mesmo assinado), sobe o novo e apaga do bucket o que saiu da lista', async () => {
    const outro = `${BASE}/comunicados/1700000000001-outro.pdf`;
    const { service, prisma, storage } = build({ anexos: `${GRAVADO};${outro}` });
    await service.update(11, { anexos: [`${GRAVADO}?X-Amz-Signature=abc`, PNG] } as any, sindico);
    expect(prisma.comunicados.update.mock.calls[0][0].data.anexos).toBe(`${GRAVADO};${BASE}/comunicados/novo-1.pdf`);
    expect(storage.deleteUrl).toHaveBeenCalledTimes(1);
    expect(storage.deleteUrl).toHaveBeenCalledWith(outro, ['comunicados/']);
  });

  it('edição sem "anexos" não mexe na coluna', async () => {
    const { service, prisma, storage } = build();
    await service.update(11, { titulo: 'Novo' } as any, sindico);
    expect(prisma.comunicados.update.mock.calls[0][0].data).toEqual({ titulo: 'Novo' });
    expect(storage.uploadDataUrl).not.toHaveBeenCalled();
    expect(storage.deleteUrl).not.toHaveBeenCalled();
  });

  it('upload feito e a gravação falha (create) → arquivos enviados são apagados', async () => {
    const { service, prisma, storage } = build();
    prisma.comunicados.create.mockRejectedValueOnce(new Error('banco fora'));
    await expect(service.create({ titulo: 'Obra', anexos: [PDF, PNG], id_condominio: 1 } as any, sindico)).rejects.toThrow(
      'banco fora',
    );
    expect(storage.deleteUrl).toHaveBeenCalledWith(`${BASE}/comunicados/novo-1.pdf`, ['comunicados/']);
    expect(storage.deleteUrl).toHaveBeenCalledWith(`${BASE}/comunicados/novo-2.pdf`, ['comunicados/']);
  });

  it('upload feito e a gravação falha (update) → só os enviados nesta chamada são apagados', async () => {
    const { service, prisma, storage } = build();
    prisma.comunicados.update.mockRejectedValueOnce(new Error('banco fora'));
    await expect(service.update(11, { anexos: [GRAVADO, PDF] } as any, sindico)).rejects.toThrow();
    expect(storage.deleteUrl).toHaveBeenCalledTimes(1);
    expect(storage.deleteUrl).toHaveBeenCalledWith(`${BASE}/comunicados/novo-1.pdf`, ['comunicados/']);
  });

  it('upload que não devolve URL do bucket → erro e o que já subiu é apagado', async () => {
    const { service, prisma, storage } = build();
    (storage.uploadDataUrl as jest.Mock)
      .mockResolvedValueOnce(`${BASE}/comunicados/novo-a.pdf`)
      .mockResolvedValueOnce(PNG); // fallback do storage quando o S3 falha
    await expect(service.create({ titulo: 'Obra', anexos: [PDF, PNG], id_condominio: 1 } as any, sindico)).rejects.toThrow(
      'Não foi possível enviar o anexo. Tente de novo.',
    );
    expect(storage.deleteUrl).toHaveBeenCalledWith(`${BASE}/comunicados/novo-a.pdf`, ['comunicados/']);
    expect(prisma.comunicados.create).not.toHaveBeenCalled();
  });

  it('auditoria registra a quantidade de anexos, nunca o conteúdo', async () => {
    const { service, auditoria } = build();
    await service.create({ titulo: 'Obra', anexos: [PDF], id_condominio: 1 } as any, sindico);
    const reg = (auditoria.registrar.mock.calls as any[])[0][0];
    expect(reg.detalhes.recorte.anexos).toBe(1);
    expect(JSON.stringify(reg)).not.toContain('base64');
  });

  it('remove apaga o comunicado e, depois, os anexos dele do bucket', async () => {
    const { service, prisma, storage } = build();
    await service.remove(11, sindico);
    expect(prisma.comunicados.delete).toHaveBeenCalledWith({ where: { id: 11 } });
    expect(storage.deleteUrl).toHaveBeenCalledWith(GRAVADO, ['comunicados/']);
  });
});
