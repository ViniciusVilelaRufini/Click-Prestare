import { BadRequestException, ForbiddenException } from '@nestjs/common';
import sharp from 'sharp';
import { extrairLeituraPrestador, INSTRUCAO_PRESTADOR, prestadorVazio } from './ler-prestador';
import { LeituraDocumentoService } from './leitura-documento.service';

describe('extrairLeituraPrestador', () => {
  it('lê os campos e tira o ";" que separa categorias', () => {
    const r = extrairLeituraPrestador('{"nome":"CARLOS LIMA","empresa":"NET; Claro","servico":"Internet","numero_os":123,"apto":302,"bloco":"null"}');
    expect(r).toEqual({ nome: 'Carlos Lima', empresa: 'NET Claro', servico: 'Internet', numero_os: '123', apto: '302', bloco: null });
  });
  it('resposta sem JSON ou lista -> tudo vazio; texto comprido é cortado', () => {
    expect(extrairLeituraPrestador('não consegui')).toEqual(prestadorVazio());
    expect(extrairLeituraPrestador('[1]')).toEqual(prestadorVazio());
    expect(extrairLeituraPrestador(JSON.stringify({ servico: 'x'.repeat(300) })).servico).toHaveLength(40);
  });
});

describe('LeituraDocumentoService.lerPrestador', () => {
  const operador: any = { sub: 1, id_condominio: 1, typeAccess: 'portaria' };
  let img: string;
  beforeAll(async () => {
    const b = await sharp({ create: { width: 60, height: 40, channels: 3, background: '#777' } }).jpeg().toBuffer();
    img = 'data:image/jpeg;base64,' + b.toString('base64');
  });
  function montar(ia: any = { isConfigured: true, provedorAtual: 'bedrock', gerarComFerramentas: jest.fn(async () => ({ texto: '{"nome":"CARLOS LIMA","empresa":"NET"}' })) }) {
    const storage: any = { isDataUrl: (v: unknown) => String(v).startsWith('data:'), lerArquivoBytes: jest.fn() };
    const auditoria: any = { registrar: jest.fn(async () => undefined) };
    const tenant: any = { assertCondominio: jest.fn(async () => undefined) };
    return { svc: new LeituraDocumentoService({} as any, storage, auditoria, tenant, ia), storage, auditoria, tenant, ia };
  }

  it('lê, e a auditoria guarda só quais campos vieram, sem os dados', async () => {
    const { svc, ia, auditoria } = montar();
    expect(await svc.lerPrestador(1, operador, { imagem: img })).toMatchObject({ nome: 'Carlos Lima', empresa: 'NET' });
    expect(ia.gerarComFerramentas.mock.calls[0][2]).toBe(INSTRUCAO_PRESTADOR);
    const reg = auditoria.registrar.mock.calls[0][0];
    expect(reg).toMatchObject({ acao: 'CRACHA_LIDO', detalhes: { campos: ['nome', 'empresa'] } });
    expect(JSON.stringify(reg)).not.toMatch(/Carlos|NET/);
  });
  it('morador não lê crachá; link de arquivo é recusado; nenhum dos dois chega à IA', async () => {
    const { svc, ia, storage } = montar();
    await expect(svc.lerPrestador(1, { sub: 7, user: { id: 7, typeAccess: 'morador' } } as any, { imagem: img })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.lerPrestador(1, operador, { imagem: 'https://bucket/x.jpg' })).rejects.toBeInstanceOf(BadRequestException);
    expect(ia.gerarComFerramentas).not.toHaveBeenCalled();
    expect(storage.lerArquivoBytes).not.toHaveBeenCalled();
  });
  it('contingência fora da AWS: a foto não sai; falha da IA: leitura vazia', async () => {
    const gemini: any = { isConfigured: true, provedorAtual: 'gemini', gerarComFerramentas: jest.fn() };
    expect(await montar(gemini).svc.lerPrestador(1, operador, { imagem: img })).toEqual(prestadorVazio());
    expect(gemini.gerarComFerramentas).not.toHaveBeenCalled();
    const quebrada: any = { isConfigured: true, provedorAtual: 'bedrock', gerarComFerramentas: jest.fn(async () => { throw new Error('x'); }) };
    expect(await montar(quebrada).svc.lerPrestador(1, operador, { imagem: img })).toEqual(prestadorVazio());
  });
});
