import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { detectarMime } from '../chat-ia/anexo-ia';
import { IaClient } from '../chat-ia/ia.client';
import { INSTRUCAO_DOCUMENTO, PROMPT_DOCUMENTO, respostaDocumentoVazia } from './ler-documento';
import {
  LeituraDocumentoService,
  LIMITE_IMAGEM_DOCUMENTO,
  MODELO_DOCUMENTO_PADRAO,
  PRAZO_LEITURA_DOCUMENTO_MS,
} from './leitura-documento.service';

/** Imagens de verdade: a foto passa pelo sharp antes da IA. */
let JPEG: Buffer;
let PNG: Buffer;
let WEBP: Buffer;
let img: string;
beforeAll(async () => {
  const base = () => sharp({ create: { width: 60, height: 40, channels: 3, background: '#7a7a7a' } });
  JPEG = await base().jpeg().toBuffer();
  PNG = await base().png().toBuffer();
  WEBP = await base().webp().toBuffer();
  img = 'data:image/jpeg;base64,' + JPEG.toString('base64');
});

/** O que foi para a IA: mime e bytes decodificados. */
function enviada(ia: any, chamada = 0): { mimeType: string; bytes: Buffer } {
  const d = ia.gerarComFerramentas.mock.calls[chamada][0][0].parts[1].inlineData;
  return { mimeType: d.mimeType, bytes: Buffer.from(d.data, 'base64') };
}
const operador: any = { sub: 1, id_condominio: 1, typeAccess: 'portaria' };
const morador: any = { sub: 7, user: { id: 7, typeAccess: 'morador' } };
const ok = '{"tipo":"RG","nome":"ANA SOUZA","cpf":"52998224725","nascimento":"19/04/1980"}';

const BUCKET = 'https://bucket.s3.sa-east-1.amazonaws.com/';
const PUBLICA = 'https://arquivos.prestare/';

/** Vínculos de Apartamentos_Users: (apto, usuário, tipo, condomínio do apto). */
const VINCULOS = [
  { id_apto: 10, id_user: 7, tipo: 'Proprietário', id_condominio: 1 },
  { id_apto: 11, id_user: 7, tipo: 'inquilino', id_condominio: 1 },
  { id_apto: 20, id_user: 7, tipo: 'proprietario', id_condominio: 2 },
];

function montar(opcoes: { fotos?: Record<string, { id_condominio: number; foto_documento: string }[]>; ia?: any } = {}) {
  const fotos = opcoes.fotos ?? {};
  const contar = (tabela: string) =>
    jest.fn(async ({ where }: any) =>
      (fotos[tabela] ?? []).filter(
        (f) => f.id_condominio === where.id_condominio && where.foto_documento.in.includes(f.foto_documento),
      ).length,
    );
  const prisma: any = {
    apartamentos_Users: {
      findFirst: jest.fn(async ({ where }: any) => {
        const v = VINCULOS.find(
          (x) =>
            x.id_apto === where.id_apto &&
            x.id_user === where.id_user &&
            x.id_condominio === where.apartamento?.id_condominio,
        );
        return v ? { tipo: v.tipo } : null;
      }),
    },
    moradores: { count: contar('moradores') },
    pessoas: { count: contar('pessoas') },
    visitantes: { count: contar('visitantes') },
    prestadores_servico: { count: contar('prestadores_servico') },
  };
  const chave = (v: unknown) =>
    typeof v === 'string' && v.startsWith(BUCKET) ? v.slice(BUCKET.length).split('?')[0] : null;
  const storage: any = {
    isDataUrl: (v: unknown) => typeof v === 'string' && v.startsWith('data:') && v.includes('base64,'),
    chaveDoArquivo: jest.fn(chave),
    normalizarUrl: jest.fn((v: any) => (chave(v) ? PUBLICA + chave(v) : v)),
    urlPublicaDaChave: jest.fn((c: string) => PUBLICA + c.replace(/^\/+/, '')),
    lerArquivoBytes: jest.fn(async () => JPEG),
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const tenant: any = { assertCondominio: jest.fn(async () => undefined) };
  const ia: any =
    opcoes.ia === undefined
      ? { isConfigured: true, provedorAtual: 'bedrock', gerarComFerramentas: jest.fn(async () => ({ texto: ok })) }
      : opcoes.ia;
  const svc = new LeituraDocumentoService(prisma, storage, auditoria, tenant, ia ?? undefined);
  return { svc, prisma, storage, auditoria, tenant, ia };
}

describe('LeituraDocumentoService.ler', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it('operador com data URL: chama a IA uma vez, sem thinking e com prazo, e devolve campos validados', async () => {
    const { svc, ia } = montar();
    const r = await svc.ler(1, operador, { imagem: img });
    expect(r.leitura).toMatchObject({ tipo: 'rg', nome: 'Ana Souza', cpf: '52998224725', nascimento: '1980-04-19' });
    expect(r.confianca).toEqual({ nome: 'alta', cpf: 'alta', nascimento: 'alta' });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
    const [conteudo, ferramentas, instrucao, opcoes] = ia.gerarComFerramentas.mock.calls[0];
    expect(conteudo[0].parts[0]).toEqual({ text: PROMPT_DOCUMENTO });
    expect(conteudo[0].parts[1].inlineData.mimeType).toBe('image/jpeg');
    expect(detectarMime(enviada(ia).bytes)).toBe('image/jpeg');
    expect(ferramentas).toEqual([]);
    expect(instrucao).toBe(INSTRUCAO_DOCUMENTO);
    expect(opcoes).toMatchObject({ semThinking: true, maxTokens: 500, modelo: 'qwen.qwen3-vl-235b-a22b' });
    expect(opcoes.signal).toBeInstanceOf(AbortSignal);
    expect(PRAZO_LEITURA_DOCUMENTO_MS).toBe(20000);
    expect(MODELO_DOCUMENTO_PADRAO).toBe('qwen.qwen3-vl-235b-a22b');
  });

  it('DOCUMENTO_MODELO_ID troca o modelo da chamada', async () => {
    process.env['DOCUMENTO_MODELO_ID'] = 'google.gemma-3-27b-it';
    const { svc, ia } = montar();
    await svc.ler(1, operador, { imagem: img });
    expect(ia.gerarComFerramentas.mock.calls[0][3].modelo).toBe('google.gemma-3-27b-it');
    process.env['DOCUMENTO_MODELO_ID'] = ' amazon.nova-lite-v1:0 ';
    await svc.ler(1, operador, { imagem: img });
    expect(ia.gerarComFerramentas.mock.calls[1][3].modelo).toBe('amazon.nova-lite-v1:0');
  });

  it('sem modelo regional (vazio ou perfil global./us.): 503 sem IA e sem cota', async () => {
    for (const valor of [
      '',
      '  ',
      'global.anthropic.claude-sonnet-4-6',
      'us.amazon.nova-pro-v1:0',
      'apac.amazon.nova-lite-v1:0',
      'sa.amazon.nova-lite-v1:0',
      'arn:aws:bedrock:sa-east-1:850401152034:inference-profile/x',
      'arn:aws:bedrock:sa-east-1::foundation-model/qwen.qwen3-vl-235b-a22b',
      'qwen',
      'Qwen.Qwen3-VL',
      'qwen.qwen3 vl',
      'qwen.qwen3/vl',
    ]) {
      process.env['DOCUMENTO_MODELO_ID'] = valor;
      process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
      const { svc, ia } = montar();
      await expect(svc.ler(1, operador, { imagem: img })).rejects.toMatchObject({
        status: 503,
        message: 'Leitura de documento indisponível',
      });
      expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
      // A cota não foi gasta: com modelo de novo, a primeira leitura do dia passa.
      process.env['DOCUMENTO_MODELO_ID'] = MODELO_DOCUMENTO_PADRAO;
      await svc.ler(1, operador, { imagem: img });
      expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
    }
  });

  it('morador proprietário da unidade deste condomínio: pode; sem id_apartamento, inquilino ou unidade de outro condomínio: 403 sem IA', async () => {
    const { svc, ia } = montar();
    const r = await svc.ler(1, morador, { imagem: img, id_apartamento: 10 });
    expect(r.leitura.cpf).toBe('52998224725');
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);

    for (const body of [{ imagem: img }, { imagem: img, id_apartamento: 11 }, { imagem: img, id_apartamento: 20 }, { imagem: img, id_apartamento: 'x' }]) {
      const m = montar();
      await expect(m.svc.ler(1, morador, body)).rejects.toMatchObject({
        status: 403,
        message: 'Leitura de documento só no cadastro de dependente da sua unidade.',
      });
      expect(m.ia.gerarComFerramentas).not.toHaveBeenCalled();
    }
  });

  it('id_apartamento como texto numérico também vale para o proprietário', async () => {
    const { svc, ia } = montar();
    await svc.ler(1, morador, { imagem: img, id_apartamento: '10' });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
  });

  it('morador mandando URL do bucket: 400 sem IA', async () => {
    const { svc, ia, storage, prisma } = montar({
      fotos: { visitantes: [{ id_condominio: 1, foto_documento: PUBLICA + 'visitantes/a.jpg' }] },
    });
    await expect(
      svc.ler(1, morador, { imagem: BUCKET + 'visitantes/a.jpg?X-Amz-Signature=x', id_apartamento: 10 }),
    ).rejects.toMatchObject({ status: 400, message: 'Envie a foto do documento como imagem (jpeg, png ou webp).' });
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    expect(storage.lerArquivoBytes).not.toHaveBeenCalled();
    expect(prisma.visitantes.count).not.toHaveBeenCalled();
  });

  it('operador com URL assinada do foto_documento de um cadastro deste condomínio: lê do bucket', async () => {
    const { svc, ia, storage } = montar({
      fotos: { visitantes: [{ id_condominio: 1, foto_documento: PUBLICA + 'visitantes/a.jpg' }] },
    });
    await svc.ler(1, operador, { imagem: BUCKET + 'visitantes/a.jpg?X-Amz-Signature=x' });
    expect(storage.lerArquivoBytes).toHaveBeenCalledWith(expect.any(String), LIMITE_IMAGEM_DOCUMENTO);
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
    const { mimeType, bytes } = enviada(ia);
    expect(mimeType).toBe('image/jpeg');
    expect(await sharp(bytes).metadata()).toMatchObject({ format: 'jpeg', width: 60, height: 40 });
  });

  it('chave crua gravada em pessoas; png/webp detectados pelos bytes vão à IA como jpeg reduzido', async () => {
    const { svc, ia, storage } = montar({
      fotos: { pessoas: [{ id_condominio: 1, foto_documento: 'pessoas/b.png' }] },
    });
    storage.lerArquivoBytes.mockResolvedValueOnce(PNG);
    await svc.ler(1, operador, { imagem: 'pessoas/b.png' });
    expect(enviada(ia, 0).mimeType).toBe('image/jpeg');
    expect(detectarMime(enviada(ia, 0).bytes)).toBe('image/jpeg');

    storage.lerArquivoBytes.mockResolvedValueOnce(WEBP);
    await svc.ler(1, operador, { imagem: 'pessoas/b.png' });
    expect(detectarMime(enviada(ia, 1).bytes)).toBe('image/jpeg');
  });

  it('chave crua casa com a URL canônica gravada (${publicUrl}/${chave}), com ou sem barra inicial', async () => {
    const { svc, ia, prisma } = montar({
      fotos: { visitantes: [{ id_condominio: 1, foto_documento: PUBLICA + 'visitantes/e.jpg' }] },
    });
    await svc.ler(1, operador, { imagem: 'visitantes/e.jpg' });
    await svc.ler(1, operador, { imagem: '/visitantes/e.jpg' });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(2);
    const candidatos = prisma.moradores.count.mock.calls[1][0].where.foto_documento.in;
    expect(candidatos).toEqual(expect.arrayContaining([PUBLICA + 'visitantes/e.jpg', 'visitantes/e.jpg']));
  });

  it('erro do S3 que não é 404: 400 "Não consegui abrir a foto do documento.", sem 500 e sem gastar cota', async () => {
    process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
    const { svc, ia, storage } = montar({
      fotos: { moradores: [{ id_condominio: 1, foto_documento: PUBLICA + 'moradores/c.jpg' }] },
    });
    storage.lerArquivoBytes.mockRejectedValueOnce(
      Object.assign(new Error('Access Denied'), { name: 'AccessDenied', $metadata: { httpStatusCode: 403 } }),
    );
    await expect(svc.ler(1, operador, { imagem: BUCKET + 'moradores/c.jpg' })).rejects.toMatchObject({
      status: 400,
      message: 'Não consegui abrir a foto do documento.',
    });
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    await svc.ler(1, operador, { imagem: BUCKET + 'moradores/c.jpg' });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
  });

  it('arquivo do bucket que não é imagem, ou que não veio (passa de 5 MB / sumiu): 400 sem IA', async () => {
    const { svc, ia, storage } = montar({
      fotos: { moradores: [{ id_condominio: 1, foto_documento: PUBLICA + 'moradores/c.jpg' }] },
    });
    storage.lerArquivoBytes.mockResolvedValueOnce(Buffer.from('%PDF-1.4'));
    await expect(svc.ler(1, operador, { imagem: BUCKET + 'moradores/c.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    storage.lerArquivoBytes.mockResolvedValueOnce(null);
    await expect(svc.ler(1, operador, { imagem: BUCKET + 'moradores/c.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
  });

  it('URL do bucket que não é foto_documento deste condomínio (outro condomínio, foto_pessoa): 400 sem ler o bucket', async () => {
    const { svc, ia, storage, prisma } = montar({
      fotos: { prestadores_servico: [{ id_condominio: 2, foto_documento: PUBLICA + 'prestadores/d.jpg' }] },
    });
    // De outro condomínio.
    await expect(svc.ler(1, operador, { imagem: BUCKET + 'prestadores/d.jpg?X-Amz-Signature=y' })).rejects.toMatchObject({
      status: 400,
      message: 'Envie a foto do documento como imagem (jpeg, png ou webp).',
    });
    // A foto_pessoa não está em foto_documento de ninguém.
    await expect(svc.ler(1, operador, { imagem: BUCKET + 'visitantes/rosto.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    // URL de fora do bucket e lixo.
    await expect(svc.ler(1, operador, { imagem: 'https://outro.site/doc.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.ler(1, operador, { imagem: 123 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.ler(1, operador, {})).rejects.toBeInstanceOf(BadRequestException);
    expect(storage.lerArquivoBytes).not.toHaveBeenCalled();
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    // As 4 tabelas são consultadas, sempre filtrando o condomínio da rota.
    for (const t of ['moradores', 'pessoas', 'visitantes', 'prestadores_servico']) {
      expect(prisma[t].count).toHaveBeenCalledWith({
        where: {
          id_condominio: 1,
          foto_documento: { in: expect.arrayContaining([PUBLICA + 'prestadores/d.jpg', 'prestadores/d.jpg']) },
        },
      });
    }
  });

  it('data URL de text/plain, ou acima de 5 MB: 400', async () => {
    const { svc, ia } = montar();
    await expect(svc.ler(1, operador, { imagem: 'data:text/plain;base64,AAAA' })).rejects.toMatchObject({
      status: 400,
      message: 'Envie a foto do documento como imagem (jpeg, png ou webp).',
    });
    const grande = 'data:image/png;base64,' + 'A'.repeat(7 * 1024 * 1024);
    await expect(svc.ler(1, operador, { imagem: grande })).rejects.toMatchObject({
      status: 400,
      message: 'A foto passa de 5 MB.',
    });
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
  });

  it('data URL conferida pelos bytes: rótulo jpeg com png/pdf/lixo, ou pdf rotulado, dá 400 sem gastar cota', async () => {
    process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
    const { svc, ia } = montar();
    const pdf = Buffer.from('%PDF-1.4\n%\xe2\xe3\n1 0 obj');
    for (const imagem of [
      'data:image/jpeg;base64,' + PNG.toString('base64'),
      'data:image/jpeg;base64,' + pdf.toString('base64'),
      'data:image/png;base64,' + JPEG.toString('base64'),
      'data:image/webp;base64,' + Buffer.from('nada de imagem aqui').toString('base64'),
      'data:application/pdf;base64,' + pdf.toString('base64'),
    ]) {
      await expect(svc.ler(1, operador, { imagem })).rejects.toMatchObject({
        status: 400,
        message: 'Envie a foto do documento como imagem (jpeg, png ou webp).',
      });
    }
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    // Rótulo jpg (sem e) com bytes jpeg passa; e a cota segue inteira.
    await svc.ler(1, operador, { imagem: 'data:image/jpg;base64,' + JPEG.toString('base64') });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
  });

  it('foto de ~4,5 MB chega à IA com menos de 3,75 MB, em jpeg e com lado maior até 2000 px', async () => {
    const ruido = await sharp(randomBytes(1300 * 1200 * 3), { raw: { width: 1300, height: 1200, channels: 3 } })
      .png({ compressionLevel: 0 })
      .toBuffer();
    expect(ruido.length).toBeGreaterThan(4.3 * 1024 * 1024);
    expect(ruido.length).toBeLessThan(LIMITE_IMAGEM_DOCUMENTO);
    const { svc, ia } = montar();
    await svc.ler(1, operador, { imagem: 'data:image/png;base64,' + ruido.toString('base64') });
    const { mimeType, bytes } = enviada(ia);
    expect(mimeType).toBe('image/jpeg');
    expect(bytes.length).toBeLessThan(3.75 * 1024 * 1024);
    expect(detectarMime(bytes)).toBe('image/jpeg');

    const grande = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#7a7a7a' } }).jpeg().toBuffer();
    await svc.ler(1, operador, { imagem: 'data:image/jpeg;base64,' + grande.toString('base64') });
    expect(await sharp(enviada(ia, 1).bytes).metadata()).toMatchObject({ width: 2000, height: 1500 });
  });

  it('imagem que não abre (cabeçalho jpeg, corpo quebrado): 400 "Não consegui abrir a foto do documento." e a cota não muda', async () => {
    process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
    const { svc, ia, auditoria } = montar();
    const quebrada = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('corpo quebrado')]);
    await expect(svc.ler(1, operador, { imagem: 'data:image/jpeg;base64,' + quebrada.toString('base64') })).rejects.toMatchObject({
      status: 400,
      message: 'Não consegui abrir a foto do documento.',
    });
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
    await svc.ler(1, operador, { imagem: img });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
  });

  it('IA_PROVEDOR=gemini ou IA não configurada: vazia, sem cota e sem IA', async () => {
    process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
    const gemini = { isConfigured: true, provedorAtual: 'gemini', gerarComFerramentas: jest.fn() };
    const m1 = montar({ ia: gemini });
    expect(await m1.svc.ler(1, operador, { imagem: img })).toEqual(respostaDocumentoVazia());
    expect(gemini.gerarComFerramentas).not.toHaveBeenCalled();

    const naoConfigurada = { isConfigured: false, provedorAtual: 'bedrock', gerarComFerramentas: jest.fn() };
    const m2 = montar({ ia: naoConfigurada });
    expect(await m2.svc.ler(1, operador, { imagem: img })).toEqual(respostaDocumentoVazia());
    expect(naoConfigurada.gerarComFerramentas).not.toHaveBeenCalled();
    // Não gastou a cota (1/dia): ligada a IA, a leitura passa.
    naoConfigurada.isConfigured = true;
    naoConfigurada.gerarComFerramentas.mockResolvedValue({ texto: ok });
    await m2.svc.ler(1, operador, { imagem: img });
    expect(naoConfigurada.gerarComFerramentas).toHaveBeenCalledTimes(1);

    const m3 = montar({ ia: null });
    expect(await m3.svc.ler(1, operador, { imagem: img })).toEqual(respostaDocumentoVazia());
    expect(m3.auditoria.registrar).not.toHaveBeenCalled();
  });

  it('cota estourada: 429 e a IA não é chamada; outro condomínio segue livre', async () => {
    process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
    const { svc, ia } = montar();
    await svc.ler(1, operador, { imagem: img });
    await expect(svc.ler(1, operador, { imagem: img })).rejects.toMatchObject({
      status: 429,
      message: 'Limite diário do assistente atingido. Tente novamente amanhã.',
    });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
    await svc.ler(2, { ...operador, id_condominio: 2 }, { imagem: img });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(2);
  });

  it('imagem inválida não consome cota', async () => {
    process.env['DOCUMENTO_IA_COTA_CONDOMINIO_DIA'] = '1';
    const { svc, ia } = montar();
    await expect(svc.ler(1, operador, { imagem: 'lixo' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.ler(1, operador, { imagem: img });
    expect(ia.gerarComFerramentas).toHaveBeenCalledTimes(1);
  });

  it('redução falha: loga só o nome do erro, sem imagem nem mensagem', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { svc } = montar();
    const brokenImg =
      'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('corpo quebrado')]).toString('base64');
    await expect(svc.ler(1, operador, { imagem: brokenImg })).rejects.toBeInstanceOf(BadRequestException);
    const msgs = warn.mock.calls.map((c) => String(c[0]));
    expect(msgs).toContain('leitura de documento: redução falhou (Error)');
    for (const m of msgs) expect(m).not.toContain('corpo');
    warn.mockRestore();
  });

  it('erro da IA: vazia; o log não contém a imagem nem o nome lido', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const ia = {
      isConfigured: true,
      provedorAtual: 'bedrock',
      gerarComFerramentas: jest.fn(async () => {
        throw new Error(`falhou ${img} ANA SOUZA`);
      }),
    };
    const { svc, auditoria } = montar({ ia });
    expect(await svc.ler(1, operador, { imagem: img })).toEqual(respostaDocumentoVazia());
    expect(warn).toHaveBeenCalled();
    const trecho = JPEG.toString('base64').slice(20, 60);
    for (const c of warn.mock.calls) {
      expect(String(c[0])).not.toContain(trecho);
      expect(String(c[0])).not.toMatch(/ANA SOUZA/);
    }
    // A chamada aconteceu: a linha da auditoria sai como não legível.
    expect(auditoria.registrar.mock.calls[0][0]).toMatchObject({ descricao: 'Leu documento (não legível)', detalhes: { tipo: null } });
  });

  it('auditoria: DOCUMENTO_LIDO com detalhes só { tipo }, sem nome nem CPF; falha da auditoria não derruba', async () => {
    const { svc, auditoria } = montar();
    await svc.ler(1, operador, { imagem: img });
    const reg = auditoria.registrar.mock.calls[0][0];
    expect(reg).toMatchObject({
      id_condominio: 1,
      acao: 'DOCUMENTO_LIDO',
      modulo: 'leitura_documento',
      descricao: 'Leu documento (RG)',
      detalhes: { tipo: 'rg' },
    });
    expect(Object.keys(reg.detalhes)).toEqual(['tipo']);
    expect(JSON.stringify(reg)).not.toMatch(/Ana|52998224725|1980/);

    auditoria.registrar.mockRejectedValueOnce(new Error('banco fora'));
    const r = await svc.ler(1, operador, { imagem: img });
    expect(r.leitura.cpf).toBe('52998224725');
  });

  it('auditoria do morador leva o autor do token', async () => {
    const { svc, auditoria } = montar();
    await svc.ler(1, morador, { imagem: img, id_apartamento: 10 });
    expect(auditoria.registrar.mock.calls[0][0]).toMatchObject({ autor_id: 7, autor_tipo: 'user' });
  });

  it('tenant proibido propaga antes de tudo', async () => {
    const { svc, ia, prisma, tenant, storage } = montar();
    tenant.assertCondominio.mockRejectedValue(new ForbiddenException());
    await expect(svc.ler(9, morador, { imagem: img, id_apartamento: 10 })).rejects.toBeInstanceOf(ForbiddenException);
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    expect(prisma.apartamentos_Users.findFirst).not.toHaveBeenCalled();
    expect(storage.chaveDoArquivo).not.toHaveBeenCalled();
  });
});

describe('IaClient.provedorAtual', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });
  it('lê IA_PROVEDOR como o provedor interno (padrão bedrock, sem diferença de caixa)', () => {
    const ia = new IaClient({} as any, {} as any);
    delete process.env['IA_PROVEDOR'];
    expect(ia.provedorAtual).toBe('bedrock');
    process.env['IA_PROVEDOR'] = 'GEMINI';
    expect(ia.provedorAtual).toBe('gemini');
    process.env['IA_PROVEDOR'] = 'outro';
    expect(ia.provedorAtual).toBe('bedrock');
  });
});
