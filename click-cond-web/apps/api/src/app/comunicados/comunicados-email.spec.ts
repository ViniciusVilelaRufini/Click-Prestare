import { Logger } from '@nestjs/common';
import { MailService } from '../common/mail/mail.service';
import { ComunicadosService } from './comunicados.service';
import {
  avisarPorEmailQuemNaoTemApp,
  destinatariosEmailDoComunicado,
  ordemNoComunicado,
  TETO_EMAILS_COMUNICADO,
} from './avisar-por-email.util';

/**
 * Comunicado publicado também vai por e-mail para quem não tem o app
 * (nenhum aparelho com token): quem tem o app segue só com o push.
 */

type Conta = {
  id: number;
  email: string | null;
  notif_comunicados: number;
  fcm_token: string | null;
  /** Tokens dos aparelhos (Users_Devices). */
  devices: string[];
  aptos: number[];
};

/** Prisma de mentira que aplica o `where` do util sobre uma lista de contas (condomínio 1: aptos 1..9). */
function prismaFake(contas: Conta[]) {
  const findMany = jest.fn(async (a: any) => {
    const w = a.where;
    const idsApto: number[] | undefined = w.apartamentosUsers.some.id_apto?.in;
    expect(w.apartamentosUsers.some.apartamento).toEqual({ id_condominio: 1 });
    let lista = contas.filter(
      (c) =>
        c.notif_comunicados === w.notif_comunicados &&
        (w.OR ? w.OR.some((o: any) => o.fcm_token === c.fcm_token) : true) &&
        (w.devices?.none ? !c.devices.some((t) => t !== w.devices.none.fcm_token.not) : true) &&
        (w.email?.not === null ? c.email !== null : true) &&
        c.aptos.some((ap) => ap < 10 && (!idsApto || idsApto.includes(ap))) &&
        (w.id?.not ? c.id !== w.id.not : true),
    );
    if (a.take) lista = lista.slice(0, a.take);
    return lista.map((c) => ({ id: c.id, email: c.email }));
  });
  return {
    isConnected: true,
    users: { findMany },
    condominios: { findUnique: jest.fn(async () => ({ nome: 'Residencial Sol' })) },
  } as any;
}

function conta(id: number, extra: Partial<Conta> = {}): Conta {
  return { id, email: `m${id}@ex.com`, notif_comunicados: 1, fcm_token: null, devices: [], aptos: [1], ...extra };
}

const logger = { error: jest.fn(), warn: jest.fn(), log: jest.fn() } as unknown as Logger;

describe('destinatariosEmailDoComunicado', () => {
  it('quem tem token (Users.fcm_token ou aparelho) não recebe; sem token recebe', async () => {
    const prisma = prismaFake([
      conta(1),
      conta(2, { fcm_token: 'tok' }),
      conta(3, { devices: ['tok3'] }),
    ]);
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, {});
    expect(r.emails).toEqual(['m1@ex.com']);
  });

  it('token vazio conta como sem token (mesmo critério do push)', async () => {
    const prisma = prismaFake([conta(1, { fcm_token: '' }), conta(2, { devices: [''] }), conta(3, { fcm_token: '' , devices: ['t'] })]);
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, {});
    expect(r.emails).toEqual(expect.arrayContaining(['m1@ex.com', 'm2@ex.com']));
    expect(r.emails).toHaveLength(2);
  });

  it('fora do recorte não recebe', async () => {
    const prisma = prismaFake([conta(1, { aptos: [1] }), conta(2, { aptos: [2] }), conta(3, { aptos: [99] })]);
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, { idsApto: [2] }, 7);
    expect(r.emails).toEqual(['m2@ex.com']);
  });

  it('recorte vazio não consulta nem envia', async () => {
    const prisma = prismaFake([conta(1)]);
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, { idsApto: [] });
    expect(r.emails).toEqual([]);
    expect(prisma.users.findMany).not.toHaveBeenCalled();
  });

  it('preferência de comunicados desligada não recebe', async () => {
    const prisma = prismaFake([conta(1, { notif_comunicados: 0 }), conta(2)]);
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, {});
    expect(r.emails).toEqual(['m2@ex.com']);
  });

  it('quem publicou não recebe; e-mail inválido, reservado ou repetido sai', async () => {
    const prisma = prismaFake([
      conta(1),
      conta(2, { email: 'sem-arroba' }),
      conta(3, { email: 'x@conta-revogada.invalid' }),
      conta(4, { email: ' M5@EX.com ' }),
      conta(5),
      conta(6, { email: null }),
    ]);
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, { excluirUserId: 1 });
    // Repetido (sem caixa): fica um só.
    expect(r.emails.map((e) => e.toLowerCase())).toEqual(['m5@ex.com']);
  });

  it(`teto de ${TETO_EMAILS_COMUNICADO} e-mails por comunicado`, async () => {
    const prisma = prismaFake(Array.from({ length: 700 }, (_, i) => conta(i + 1)));
    const r = await destinatariosEmailDoComunicado({ prisma, logger }, 1, {}, 11);
    expect(TETO_EMAILS_COMUNICADO).toBe(500);
    expect(r.emails).toHaveLength(500);
    expect(r.tetoAtingido).toBe(true);
    // Acima do teto, quem fica de fora não é sempre o mesmo grupo (ids maiores) e varia por comunicado,
    // mas o mesmo comunicado repete a mesma escolha.
    expect(r.emails.some((e) => Number(e.slice(1, e.indexOf('@'))) > 500)).toBe(true);
    const outro = await destinatariosEmailDoComunicado({ prisma, logger }, 1, {}, 12);
    expect(new Set(outro.emails)).not.toEqual(new Set(r.emails));
    const deNovo = await destinatariosEmailDoComunicado({ prisma, logger }, 1, {}, 11);
    expect(deNovo.emails).toEqual(r.emails);
    expect(ordemNoComunicado(11, 5)).toBe(ordemNoComunicado(11, 5));
  });
});

describe('avisarPorEmailQuemNaoTemApp', () => {
  const comunicado = { id: 11, titulo: 'Troca do portão', descricao: 'Amanhã', anexos: null };

  it('sem e-mail configurado: no-op silencioso, sem consulta', async () => {
    const prisma = prismaFake([conta(1)]);
    const mail = { estaConfigurado: () => false, sendComunicado: jest.fn() } as any;
    expect(await avisarPorEmailQuemNaoTemApp({ prisma, mail, logger }, 1, comunicado, {})).toEqual({
      previstos: 0,
      enviados: 0,
      tetoAtingido: false,
    });
    expect(prisma.users.findMany).not.toHaveBeenCalled();
    expect(mail.sendComunicado).not.toHaveBeenCalled();
  });

  it('envia a cada destinatário com nome do condomínio, título, texto e aviso de anexo', async () => {
    const prisma = prismaFake([conta(1), conta(2)]);
    const mail = { estaConfigurado: () => true, sendComunicado: jest.fn(async () => undefined) } as any;
    const r = await avisarPorEmailQuemNaoTemApp(
      { prisma, mail, logger },
      1,
      { ...comunicado, anexos: 'https://x/a.pdf' },
      {},
    );
    expect(r).toEqual({ previstos: 2, enviados: 2, tetoAtingido: false });
    expect(mail.sendComunicado).toHaveBeenCalledWith('m1@ex.com', 'Residencial Sol', 'Troca do portão', 'Amanhã', true);
  });

  it('falha de envio só vai para o log, sem o endereço', async () => {
    const prisma = prismaFake([conta(1), conta(2)]);
    const error = jest.fn();
    const mail = {
      estaConfigurado: () => true,
      sendComunicado: jest.fn(async (email: string) => {
        if (email === 'm1@ex.com') throw new Error('550 Recipient m1@ex.com rejected');
      }),
    } as any;
    const r = await avisarPorEmailQuemNaoTemApp({ prisma, mail, logger: { ...logger, error } as any }, 1, comunicado, {});
    expect(r.enviados).toBe(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).not.toContain('m1@ex.com');
  });
});

describe('MailService.sendComunicado', () => {
  it('assunto, título, texto escapado, aviso de anexo e rodapé; sem link', async () => {
    const service = new MailService();
    const send = jest.spyOn<any, any>(service, 'send').mockResolvedValue(undefined);
    await service.sendComunicado(
      'm@ex.com',
      'Residencial\nSol',
      'Obra <b>já</b>',
      'Linha 1\n<script>alert(1)</script>',
      true,
    );
    const [to, subject, html, text, opcoes] = send.mock.calls[0] as any[];
    expect(to).toBe('m@ex.com');
    expect(subject).toBe('Comunicado do condomínio Residencial Sol: Obra <b>já</b>');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<b>já</b>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('Obra &lt;b&gt;já&lt;/b&gt;');
    expect(html).toContain('Há anexos — veja no app Prestare');
    const rodape =
      'Você recebe este e-mail porque mora no condomínio e ainda não usa o app Prestare. Para não receber mais, peça à administração do condomínio.';
    expect(html).toContain(rodape);
    expect(text).toContain(rodape);
    expect(html).toContain('Baixe o app Prestare para receber os avisos no celular.');
    expect(text).toContain('Baixe o app Prestare para receber os avisos no celular.');
    expect(text).toContain('Linha 1\n<script>alert(1)</script>');
    expect(html).not.toMatch(/href="https?:\/\/[^"]*token/i);
    // Envio em massa: o log não leva o destinatário.
    expect(opcoes).toEqual({ semDestinoNoLog: true });
  });

  it('sem anexo não fala de anexo', async () => {
    const service = new MailService();
    const send = jest.spyOn<any, any>(service, 'send').mockResolvedValue(undefined);
    await service.sendComunicado('m@ex.com', 'Sol', 'T', null, false);
    const [, , html, text] = send.mock.calls[0] as any[];
    expect(html).not.toContain('Há anexos');
    expect(text).not.toContain('Há anexos');
  });

  function comSmtpFalho(mensagem: string) {
    const service = new MailService();
    const sendMail = jest.fn(async () => {
      throw new Error(mensagem);
    });
    (service as any).transporter = { sendMail };
    const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    return { service, sendMail, error };
  }

  it('envio em massa: erro do provedor vai ao log sem o endereço e sem prioridade alta', async () => {
    const { service, sendMail, error } = comSmtpFalho('Recipient address rejected: <x@y.com>');
    await expect(service.sendComunicado('x@y.com', 'Sol', 'T', 'Texto', false)).rejects.toThrow();
    const logs = error.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logs).toContain('Recipient address rejected: <[e-mail]>');
    expect(logs).not.toContain('x@y.com');
    const headers = (sendMail.mock.calls[0] as any[])[0].headers;
    expect(headers).not.toHaveProperty('X-Priority');
    expect(headers).not.toHaveProperty('Importance');
    expect(headers).not.toHaveProperty('X-MSMail-Priority');
  });

  it('Resend: erro com endereço também sai do log no envio em massa', async () => {
    const service = new MailService();
    (service as any).resend = {
      emails: { send: jest.fn(async () => ({ data: null, error: { name: 'validation_error', message: 'Invalid `to`: x@y.com' } })) },
    };
    const error = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
    await expect(service.sendComunicado('x@y.com', 'Sol', 'T', null, false)).rejects.toThrow();
    const logs = error.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logs).toContain('[e-mail]');
    expect(logs).not.toContain('x@y.com');
  });

  it('e-mail transacional (não em massa) segue com prioridade alta', async () => {
    const { service, sendMail } = comSmtpFalho('falhou');
    await expect(service.sendMfaCode('a@b.com', 'Ana', '123456')).rejects.toThrow();
    expect((sendMail.mock.calls[0] as any[])[0].headers['X-Priority']).toBe('1 (Highest)');
  });

  it('sem provedor configurado, estaConfigurado é falso', () => {
    expect(new MailService().estaConfigurado()).toBe(false);
  });
});

describe('ComunicadosService — e-mail só na publicação', () => {
  function build() {
    const linha = { id: 11, id_condominio: 1, titulo: 'Troca do portão', descricao: 'Amanhã', alvo: 'todos', anexos: null };
    const prisma: any = prismaFake([conta(5)]);
    prisma.comunicados = {
      create: jest.fn(async (a: any) => ({ id: 11, ...a.data })),
      update: jest.fn(async (a: any) => ({ ...linha, ...a.data })),
      findUnique: jest.fn(async () => linha),
    };
    const tenant: any = {
      assertCondominio: jest.fn(async () => undefined),
      assertEntidade: jest.fn(async () => undefined),
      assertPermissaoFuncionario: jest.fn(async () => undefined),
    };
    const auditoria = { registrar: jest.fn(async () => undefined) };
    const mail = { estaConfigurado: () => true, sendComunicado: jest.fn(async () => undefined) } as any;
    const notifications = { sendPushNotification: jest.fn(async () => 'ok') } as any;
    const service = new ComunicadosService(prisma, auditoria as any, tenant, notifications, undefined, mail);
    return { service, mail, auditoria };
  }
  const sindico: any = { sub: 1, typeAccess: 'Sindico', user: { id: 1 }, nome: 'Síndico' };
  const esperar = () => new Promise((r) => setTimeout(r, 20));

  it('publicar envia e-mail e audita só a contagem', async () => {
    const { service, mail, auditoria } = build();
    await service.create({ titulo: 'Troca do portão', descricao: 'Amanhã', id_condominio: 1 } as any, sindico);
    await esperar();
    expect(mail.sendComunicado).toHaveBeenCalledWith('m5@ex.com', 'Residencial Sol', 'Troca do portão', 'Amanhã', false);
    const registro = auditoria.registrar.mock.calls.map((c: any) => c[0]).find((r: any) => r.detalhes?.emails_enviados);
    expect(registro).toMatchObject({ entidade_id: 11, detalhes: { emails_previstos: 1, emails_enviados: 1 } });
    expect(JSON.stringify(auditoria.registrar.mock.calls)).not.toContain('m5@ex.com');
  });

  it('editar não envia e-mail', async () => {
    const { service, mail } = build();
    await service.update(11, { titulo: 'Novo título' } as any, sindico);
    await esperar();
    expect(mail.sendComunicado).not.toHaveBeenCalled();
  });
});
