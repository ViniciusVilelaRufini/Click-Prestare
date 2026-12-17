import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { LeituraDocumentoController } from './leitura-documento.controller';
import { respostaDocumentoVazia } from './ler-documento';

/**
 * O corpo traz a foto do documento: o AuditInterceptor não pode gravá-lo em audit_logs.
 * A linha própria (DOCUMENTO_LIDO, só o tipo) é gravada pelo serviço.
 */
describe('LeituraDocumentoController', () => {
  it('POST ler está marcado com @SkipAudit (o corpo traz a imagem)', () => {
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, LeituraDocumentoController.prototype.ler)).toBe(true);
  });

  it('rota POST condominios/:idCondominio/documento/ler com 200', () => {
    expect(Reflect.getMetadata('path', LeituraDocumentoController)).toBe('condominios/:idCondominio/documento');
    expect(Reflect.getMetadata('path', LeituraDocumentoController.prototype.ler)).toBe('ler');
    expect(Reflect.getMetadata('method', LeituraDocumentoController.prototype.ler)).toBe(1); // RequestMethod.POST
    expect(Reflect.getMetadata('__httpCode__', LeituraDocumentoController.prototype.ler)).toBe(200);
  });

  it('repassa id, corpo e usuário ao serviço', async () => {
    const resposta = respostaDocumentoVazia();
    const service: any = { ler: jest.fn(async () => resposta) };
    const ctrl = new LeituraDocumentoController(service);
    const user: any = { sub: 1, id_condominio: 3 };
    const body = { imagem: 'data:image/jpeg;base64,/9j/AAAA', id_apartamento: 10 };
    expect(await ctrl.ler(3, body, user)).toBe(resposta);
    expect(service.ler).toHaveBeenCalledWith(3, user, body);
  });

  it('corpo ausente vira objeto vazio (o serviço responde 400)', async () => {
    const service: any = { ler: jest.fn(async () => respostaDocumentoVazia()) };
    await new LeituraDocumentoController(service).ler(3, undefined as any, {} as any);
    expect(service.ler).toHaveBeenCalledWith(3, {}, {});
  });
});
