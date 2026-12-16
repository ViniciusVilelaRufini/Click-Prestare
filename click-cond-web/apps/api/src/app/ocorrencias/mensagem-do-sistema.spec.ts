import { BadRequestException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { OcorrenciasService } from './ocorrencias.service';
import { CrmService } from '../crm/crm.service';

/**
 * O CRM escreve no chat da ocorrência sem token de
 * usuário. Ele chamava a `createMessage` pública sem `requester` e levava
 * 403 (nem autor, nem equipe). O caminho interno `createMessageDoSistema`
 * confere só que a ocorrência existe e marca a origem no texto; a pública
 * continua recusando quem não é autor nem equipe.
 */
describe('Ocorrências — mensagem do sistema (CRM)', () => {
  function montar(opts?: { oc?: any; sindico?: any }) {
    const oc =
      opts && 'oc' in opts
        ? opts.oc
        : { id: 5, id_condominio: 1, user: 100, publica: false, descricao: 'Vazamento' };
    const sindico = opts && 'sindico' in opts ? opts.sindico : { id: 7 };
    const prisma: any = {
      isConnected: true,
      ocorrencias: {
        findUnique: jest.fn(async () =>
          oc ? { ...oc, criadoPor: { id: 100, name: 'Autor', fcm_token: 'tok-autor' } } : null,
        ),
        update: jest.fn(async ({ data }: any) => ({ ...oc, ...data })),
      },
      ocorrenciaMensagens: {
        create: jest.fn(async ({ data }: any) => ({ id: 1, ...data })),
      },
      users: {
        findFirst: jest.fn(async () => sindico),
        findUnique: jest.fn(async () => ({ name: 'Síndico Zé', is_sindico: 1 })),
        findMany: jest.fn(async () => []),
      },
    };
    const notifications: any = { sendPushNotification: jest.fn(async () => undefined) };
    const tenant: any = { assertEntidade: jest.fn(async () => undefined) };
    const ocorrencias = new OcorrenciasService(prisma, notifications, tenant, {} as any);
    const crm = new CrmService(prisma, ocorrencias, {} as any);
    return { prisma, notifications, tenant, ocorrencias, crm };
  }

  it('CRM grava a mensagem, identificada como do suporte da Prestare', async () => {
    const { crm, prisma, tenant } = montar();

    await crm.createMessage(5, 'Técnico agendado para amanhã');

    expect(prisma.ocorrenciaMensagens.create).toHaveBeenCalledTimes(1);
    const data = prisma.ocorrenciaMensagens.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ id_ocorrencia: 5, id_usuario: 7 });
    expect(data.mensagem).toBe('[Suporte Prestare] Técnico agendado para amanhã');
    // Caminho interno: não passa pela checagem de tenant de token de usuário.
    expect(tenant.assertEntidade).not.toHaveBeenCalled();
  });

  it('CRM ao reabrir grava a mensagem de reabertura', async () => {
    const { crm, prisma } = montar();

    await crm.reabrirOcorrencia(5, 'Voltou a vazar');

    const data = prisma.ocorrenciaMensagens.create.mock.calls[0][0].data;
    expect(data.mensagem).toBe('[Suporte Prestare] [Chamado Reaberto] Voltou a vazar');
  });

  it('o push ao autor sai com o rótulo da origem, não com o nome do síndico', async () => {
    const { crm, notifications } = montar();

    await crm.createMessage(5, 'Técnico agendado');

    expect(notifications.sendPushNotification).toHaveBeenCalledWith(
      'tok-autor',
      expect.any(String),
      'Suporte Prestare: Técnico agendado',
      expect.anything(),
    );
  });

  it('sem síndico no condomínio, a mensagem fica com o autor da ocorrência', async () => {
    const { ocorrencias, prisma } = montar({ sindico: null });

    await ocorrencias.createMessageDoSistema({ idOcorrencia: 5, mensagem: 'oi', autorRotulo: 'Suporte Prestare', origem: 'crm' });

    expect(prisma.ocorrenciaMensagens.create.mock.calls[0][0].data.id_usuario).toBe(100);
  });

  it('sem síndico nem autor, recusa em vez de gravar em nome de um id qualquer', async () => {
    const { ocorrencias, prisma } = montar({
      sindico: null,
      oc: { id: 5, id_condominio: 1, user: null, publica: true },
    });

    await expect(
      ocorrencias.createMessageDoSistema({ idOcorrencia: 5, mensagem: 'oi', autorRotulo: 'Suporte Prestare', origem: 'crm' }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(prisma.ocorrenciaMensagens.create).not.toHaveBeenCalled();
  });

  it('ocorrência inexistente responde 404; mensagem vazia, 400', async () => {
    const { ocorrencias, prisma } = montar({ oc: null });

    await expect(
      ocorrencias.createMessageDoSistema({ idOcorrencia: 9, mensagem: 'oi', autorRotulo: 'Suporte Prestare', origem: 'crm' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      ocorrencias.createMessageDoSistema({ idOcorrencia: 9, mensagem: '  ', autorRotulo: 'Suporte Prestare', origem: 'crm' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.ocorrenciaMensagens.create).not.toHaveBeenCalled();
  });

  // Entrega 4 (R8): a nota do diagnóstico automático não acorda o síndico; o CRM continua notificando.
  it('createMessageDoSistema com notificar:false não chama sendChatNotification; origem crm continua notificando', async () => {
    const { ocorrencias, prisma, notifications } = montar();
    const push = jest.spyOn(ocorrencias as any, 'sendChatNotification');

    await ocorrencias.createMessageDoSistema({
      idOcorrencia: 5, mensagem: 'Verifiquei o aparelho.', autorRotulo: 'Diagnóstico Prestare', origem: 'diagnostico', notificar: false,
    });
    expect(prisma.ocorrenciaMensagens.create.mock.calls[0][0].data.mensagem).toBe('[Diagnóstico Prestare] Verifiquei o aparelho.');
    expect(push).not.toHaveBeenCalled();
    expect(notifications.sendPushNotification).not.toHaveBeenCalled();

    await ocorrencias.createMessageDoSistema({ idOcorrencia: 5, mensagem: 'Técnico amanhã', autorRotulo: 'Suporte Prestare', origem: 'crm' });
    expect(push).toHaveBeenCalledTimes(1);
  });

  // Revisão M5: ninguém imita a mensagem do suporte pela rota pública.
  it.each([
    ['[Suporte Prestare] Sua conta será bloqueada', 'Sua conta será bloqueada'],
    ['   [suporte prestare]   Ligue para 0800', 'Ligue para 0800'],
    ['[KABANIA] OS fechada', 'OS fechada'],
    ['[ Kabania ][Suporte Prestare] duplo', 'duplo'],
    ['[Diagnóstico Prestare] O aparelho voltou', 'O aparelho voltou'],
    ['[diagnostico prestare] falso', 'falso'],
    ['[Diagnóstico Prestare] NFD', 'NFD'],
    ['​[Diagnóstico Prestare] largura zero', 'largura zero'],
    ['​[Suporte Prestare] largura zero', 'largura zero'],
    ['﻿[Suporte Prestare] bom', 'bom'],
    ['⁠‌ [Diagnóstico Prestare] misto', 'misto'],
  ])('a createMessage pública retira o prefixo reservado: %p', async (enviado, gravado) => {
    const { ocorrencias, prisma } = montar();
    const autor = { sub: 100, typeAccess: 'Morador' } as any;

    await ocorrencias.createMessage(5, 100, enviado, autor);

    expect(prisma.ocorrenciaMensagens.create.mock.calls[0][0].data.mensagem).toBe(gravado);
  });

  // Revisão final (Entregas 4-5): imitações com Unicode (bidi, invisível dentro, hífen suave, homoglifo, largura total).
  const ROTULOS_RESERVADOS: Array<[string, string, string]> = [
    // [nome do caso, rótulo legítimo, rótulo com homoglifo cirílico/grego]
    ['Diagnóstico', 'Diagnóstico Prestare', 'Diagn\u043Estico Prest\u0430re'],
    ['Suporte', 'Suporte Prestare', 'Sup\u043Ert\u0435 Pr\u0435st\u03B1re'],
  ];
  const IMITACOES = ROTULOS_RESERVADOS.flatMap(([nome, rotulo, homoglifo]) => {
    const [a, b] = rotulo.split(' ');
    return [
      [`${nome}: LRM antes`, `\u200E[${rotulo}] lrm`, 'lrm'],
      [`${nome}: RLM antes`, `\u200F[${rotulo}] rlm`, 'rlm'],
      [`${nome}: largura zero dentro`, `[${a}\u200B ${b}] zw`, 'zw'],
      [`${nome}: LRM dentro`, `[${a.slice(0, 3)}\u200E${a.slice(3)} ${b}] lrm dentro`, 'lrm dentro'],
      [`${nome}: hífen suave no início`, `\u00AD[${rotulo}] shy`, 'shy'],
      [`${nome}: hífen suave no meio`, `[${a.slice(0, 4)}\u00AD${a.slice(4)} ${b}] shy meio`, 'shy meio'],
      [`${nome}: homoglifo`, `[${homoglifo}] homo`, 'homo'],
      [`${nome}: largura total`, `\uFF3B${rotulo}\uFF3D larga`, 'larga'],
      [`${nome}: letras de largura total`, `[${String.fromCharCode(rotulo.charCodeAt(0) + 0xfee0)}${rotulo.slice(1)}] letra larga`, 'letra larga'],
      [`${nome}: mistura`, `\u200F\u00AD \uFF3B${a}\u200B\u00AD ${b.replace('e', '\u0435')}\uFF3D  mistura`, 'mistura'],
    ] as Array<[string, string, string]>;
  });
  // Re-revisão: letra de fora do mapa (d cirílico U+0501, g latino U+0261) e preenchimentos que parecem espaço
  // (Hangul U+3164/U+115F/U+FFA0, braille em branco U+2800) também não passam.
  IMITACOES.push(
    ['Diagnóstico: d cirílico fora do mapa', '[ԁiagnóstico Prestare] d', 'd'],
    ['Diagnóstico: D cirílico maiúsculo', '[Ԁiagnóstico Prestare] D', 'D'],
    ['Diagnóstico: g latino de IPA', '[Diaɡnóstico Prestare] g', 'g'],
    ['Suporte: preenchimento Hangul', '[SuporteㅤPrestare] hangul', 'hangul'],
    ['Suporte: preenchimento Hangul choseong', '[SuporteᅟPrestare] choseong', 'choseong'],
    ['Suporte: braille em branco', '[Suporte⠀Prestare] braille', 'braille'],
    ['Suporte: Hangul meia largura', '[SuporteﾠPrestare] meia', 'meia'],
    ['Suporte: armênio', '[սporte Prestare] armenio', 'armenio'],
  );
  it.each(IMITACOES)('a createMessage pública retira o prefixo imitado (%s)', async (_nome, enviado, gravado) => {
    const { ocorrencias, prisma } = montar();
    const autor = { sub: 100, typeAccess: 'Morador' } as any;

    await ocorrencias.createMessage(5, 100, enviado, autor);

    expect(prisma.ocorrenciaMensagens.create.mock.calls[0][0].data.mensagem).toBe(gravado);
  });

  it.each([
    ['[Dúvida] portão', '[Dúvida] portão'],
    ['[Diagnóstico] do portão', '[Diagnóstico] do portão'],
    ['[Prestare] obrigado', '[Prestare] obrigado'],
    ['[Suporte Prestare ok] texto', '[Suporte Prestare ok] texto'],
    ['\u200E[Dúvida] com LRM', '\u200E[Dúvida] com LRM'],
    ['Sem colchete nenhum', 'Sem colchete nenhum'],
    ['[Síndico] avisou', '[Síndico] avisou'],
    ['[Привет] oi', '[Привет] oi'],
    ['[Suporte] dúvida', '[Suporte] dúvida'],
  ])('a createMessage pública não mexe em mensagem legítima: %p', async (enviado, gravado) => {
    const { ocorrencias, prisma } = montar();
    const autor = { sub: 100, typeAccess: 'Morador' } as any;

    await ocorrencias.createMessage(5, 100, enviado, autor);

    expect(prisma.ocorrenciaMensagens.create.mock.calls[0][0].data.mensagem).toBe(gravado);
  });

  it('a createMessage pública recusa mensagem que era só o prefixo imitado', async () => {
    const { ocorrencias, prisma } = montar();
    const autor = { sub: 100, typeAccess: 'Morador' } as any;

    await expect(ocorrencias.createMessage(5, 100, '\u200F\uFF3BDiagn\u043Estico Prestare\uFF3D \u00AD', autor)).rejects.toThrow('Mensagem inválida.');
    expect(prisma.ocorrenciaMensagens.create).not.toHaveBeenCalled();
  });

  it('a createMessage pública mantém o texto quando o rótulo não está no início', async () => {
    const { ocorrencias, prisma } = montar();
    const autor = { sub: 100, typeAccess: 'Morador' } as any;

    await ocorrencias.createMessage(5, 100, 'Falei com o [Suporte Prestare] ontem', autor);

    expect(prisma.ocorrenciaMensagens.create.mock.calls[0][0].data.mensagem).toBe('Falei com o [Suporte Prestare] ontem');
  });

  it('a createMessage pública recusa mensagem que era só o prefixo reservado', async () => {
    const { ocorrencias, prisma } = montar();
    const autor = { sub: 100, typeAccess: 'Morador' } as any;

    await expect(ocorrencias.createMessage(5, 100, ' [Kabania] ', autor)).rejects.toThrow('Mensagem inválida.');
    expect(prisma.ocorrenciaMensagens.create).not.toHaveBeenCalled();
  });

  it('a createMessage pública continua recusando quem não é autor nem equipe', async () => {
    const { ocorrencias, prisma } = montar();

    // Sem token (como o CRM chamava) e com token de morador vizinho.
    await expect(ocorrencias.createMessage(5, 7, 'oi')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      ocorrencias.createMessage(5, 101, 'oi', { sub: 101, typeAccess: 'Morador' } as any),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.ocorrenciaMensagens.create).not.toHaveBeenCalled();
  });
});
