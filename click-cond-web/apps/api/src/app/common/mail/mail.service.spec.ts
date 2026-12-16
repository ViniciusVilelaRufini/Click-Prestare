import { Test, TestingModule } from '@nestjs/testing';
import { MailService } from './mail.service';

describe('MailService - sendResetPasswordCode', () => {
  let service: MailService;
  let sendSpy: jest.SpyInstance;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [MailService],
    }).compile();

    service = module.get<MailService>(MailService);
    // Intercepta o método privado send para validar parâmetros gerados
    sendSpy = jest.spyOn<any, any>(service, 'send').mockResolvedValue(undefined);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('deve disparar e-mail com código de 6 dígitos formatado e assunto correto', async () => {
    await service.sendResetPasswordCode('morador@click.com', 'Vinicius Rufini', '482910', 'Morador');

    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [to, subject, html, text] = sendSpy.mock.calls[0];

    expect(to).toBe('morador@click.com');
    expect(subject).toBe('Código para redefinição de senha: 482910 - PRESTARE');
    expect(html).toContain('482910');
    expect(html).toContain('Vinicius Rufini');
    expect(html).toContain('Morador');
    expect(html).toContain('10 minutos');
    expect(text).toContain('482910');
    expect(text).toContain('10 minutos');
  });

  it('deve escapar caracteres HTML maliciosos no nome e tipo de usuário', async () => {
    await service.sendResetPasswordCode(
      'morador@click.com',
      '<script>alert("xss")</script>',
      '123456',
      '<b>Hacker</b>',
    );

    const [, , html] = sendSpy.mock.calls[0];
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<b>Hacker</b>');
    expect(html).toContain('&lt;b&gt;Hacker&lt;/b&gt;');
  });

  it('deve emitir o link de redefinição no domínio público oficial', async () => {
    await service.sendResetPasswordLink('morador@click.com', 'token com espaço', 'Morador');

    const [, , html, text] = sendSpy.mock.calls[0];
    const expectedLink = 'https://www.prestarecondominios.com.br/?redefinir-senha=token%20com%20espa%C3%A7o';

    expect(html).toContain(expectedLink);
    expect(text).toContain(expectedLink);
    expect(html).not.toContain('https://www.clickprestarecondominios.com.br');
    expect(text).not.toContain('https://www.clickprestarecondominios.com.br');
  });
});

describe('MailService - log do envio não grava o e-mail completo', () => {
  const EMAIL = 'ana.operadora@prestare.test';

  function build() {
    const service = new MailService();
    const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
    (service as any).logger = logger;
    const textos = () => [...logger.log.mock.calls, ...logger.error.mock.calls].map((c) => String(c[0])).join('\n');
    return { service, logger, textos };
  }

  it('Resend: sucesso e falha registram o destinatário mascarado', async () => {
    const { service, textos } = build();
    const send = jest
      .fn()
      .mockResolvedValueOnce({ data: { id: 'abc' }, error: null })
      .mockResolvedValueOnce({ data: null, error: { name: 'x', message: 'recusado' } });
    (service as any).resend = { emails: { send } };
    await (service as any).send(EMAIL, 'Assunto', '<p>oi</p>');
    await expect((service as any).send(EMAIL, 'Assunto', '<p>oi</p>')).rejects.toThrow();
    expect(send.mock.calls[0][0].to).toEqual([EMAIL]);
    expect(textos()).not.toContain(EMAIL);
    expect(textos()).toContain('an***@prestare.test');
  });

  it('SMTP: sucesso e falha registram o destinatário mascarado', async () => {
    const { service, textos } = build();
    const sendMail = jest.fn().mockResolvedValueOnce({ messageId: 'm1' }).mockRejectedValueOnce(new Error('caiu'));
    (service as any).resend = null;
    (service as any).transporter = { sendMail };
    await (service as any).send(EMAIL, 'Assunto', '<p>oi</p>');
    await expect((service as any).send(EMAIL, 'Assunto', '<p>oi</p>')).rejects.toThrow('caiu');
    expect(sendMail.mock.calls[0][0].to).toBe(EMAIL);
    expect(textos()).not.toContain(EMAIL);
    expect(textos()).toContain('an***@prestare.test');
  });

  it('sem serviço configurado: o erro também sai mascarado', async () => {
    const { service, textos } = build();
    (service as any).resend = null;
    (service as any).transporter = null;
    await expect((service as any).send(EMAIL, 'Assunto', '<p>oi</p>')).rejects.toThrow();
    expect(textos()).not.toContain(EMAIL);
    expect(textos()).toContain('an***@prestare.test');
  });
});

describe('MailService - sendAlertaPortariaVirtual', () => {
  function build() {
    const service = new MailService();
    const send = jest.spyOn<any, any>(service, 'send').mockResolvedValue(undefined);
    return { service, send };
  }

  it('leva condomínio, descrição e horário; orienta 190/193 e diz que a IA não abre o portão', async () => {
    const { service, send } = build();
    await service.sendAlertaPortariaVirtual(
      'sindica@boavista.test',
      'Síndica Ana',
      'Boa Vista',
      'Portaria virtual: pessoa passando mal — Portão social (Bloco A · Apto 106)',
      '28/11/2026 21:15',
    );
    expect(send).toHaveBeenCalledTimes(1);
    const [to, subject, html, text] = send.mock.calls[0] as string[];
    expect(to).toBe('sindica@boavista.test');
    expect(subject).toBe('Alerta da portaria virtual — Boa Vista');
    for (const t of [html, text]) {
      expect(t).toContain('Síndica Ana');
      expect(t).toContain('Boa Vista');
      expect(t).toContain('pessoa passando mal');
      expect(t).toContain('28/11/2026 21:15');
      expect(t).toContain('190');
      expect(t).toContain('193');
      expect(t).toContain('não abre o portão');
    }
  });

  it('escapa o HTML da descrição (texto vindo da IA) e do nome', async () => {
    const { service, send } = build();
    await service.sendAlertaPortariaVirtual('s@x.test', '<b>Ana</b>', 'Cond <i>X</i>', 'Portaria virtual: <script>alert(1)</script>', 'agora');
    const [, subject, html] = send.mock.calls[0] as string[];
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<b>Ana</b>');
    expect(html).not.toContain('<i>X</i>');
    // Assunto é texto puro (o layout escapa no <title>), sem quebra de linha.
    expect(subject).not.toMatch(/[\r\n]/);
  });

  it('assunto sem quebra de linha mesmo com nome de condomínio sujo', async () => {
    const { service, send } = build();
    await service.sendAlertaPortariaVirtual('s@x.test', 'Ana', 'Boa\r\nBcc: x@y.test', 'desc', 'agora');
    const [, subject] = send.mock.calls[0] as string[];
    expect(subject).toBe('Alerta da portaria virtual — Boa Bcc: x@y.test');
  });
});

describe('MailService - sendAvisoSuporte', () => {
  let service: MailService;
  let sendSpy: jest.SpyInstance;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({ providers: [MailService] }).compile();
    service = module.get<MailService>(MailService);
    sendSpy = jest.spyOn<any, any>(service, 'send').mockResolvedValue(undefined);
  });

  afterEach(() => jest.clearAllMocks());

  it('monta o aviso do suporte com eyebrow Suporte, texto escapado e sem falar do console', async () => {
    await service.sendAvisoSuporte(
      'sindica@click.com',
      'Ana <b>',
      'Residencial   Sol',
      'Unidade 101 sem app',
      'Ninguém da unidade <script>x</script> atende o interfone pelo app.',
      '16/12/2026 10:00',
    );
    expect(sendSpy).toHaveBeenCalledTimes(1);
    const [to, subject, html, text] = sendSpy.mock.calls[0];
    expect(to).toBe('sindica@click.com');
    expect(subject).toBe('Aviso do suporte — Residencial Sol: Unidade 101 sem app');
    expect(html).toContain('Suporte');
    expect(html).toContain('Ana &lt;b&gt;');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('aparece no console');
    expect(text).toContain('Unidade 101 sem app');
    expect(text).toContain('16/12/2026 10:00');
    expect(text).not.toContain('aparece no console');
  });
});
