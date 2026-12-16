import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { SuporteConversasController } from './suporte-conversas.controller';
import { SuporteConversasService } from './suporte-conversas.service';

const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const sindico: any = { sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico', user: { id: 9, typeAccess: 'Sindico' } };
const morador: any = { sub: 11, nome: 'Zé', id_condominio: 3, typeAccess: 'Morador', user: { id: 11, typeAccess: 'Morador' } };

const conv = (o: any = {}) => ({
  id: 1, id_condominio: 3, aberta_por_tipo: 'funcionario_portaria', aberta_por_id: 5, aberta_por_nome: 'Carlos',
  status: 'aberta', contexto: { rota: '/portaria' }, ...o,
});

function montar() {
  const servico: any = {
    abrirOuAtual: jest.fn(async () => ({ conversa: conv(), nova: true })),
    atual: jest.fn(async () => null),
    contarArquivadas: jest.fn(async () => 0),
    porId: jest.fn(async () => conv()),
    mensagens: jest.fn(async () => []),
    enviar: jest.fn(async () => ({ id: 2 })),
    marcarLidas: jest.fn(async () => undefined),
    pedirAtendente: jest.fn(async () => ({ conversa: conv({ ia_ativa: false, pediu_atendente_em: new Date() }), mensagem: { id: 3 } })),
    avisarConsole: jest.fn(),
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  return { servico, auditoria, ctrl: new SuporteConversasController(servico, auditoria, {} as any) };
}

describe('SuporteConversasController', () => {
  it('@SkipAudit no controller: o interceptor global não grava texto/contexto no audit_logs', () => {
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, SuporteConversasController)).toBe(true);
  });

  it('token de morador → 403', async () => {
    const { ctrl } = montar();
    await expect(ctrl.abrir(3, { texto: 'oi' }, morador)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.atual(3, morador)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('condomínio da URL diferente do token → 403', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.abrir(4, { texto: 'oi' }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    expect(servico.abrirOuAtual).not.toHaveBeenCalled();
  });

  it('porteiro lê mensagens de conversa de outro porteiro → 404', async () => {
    const { ctrl, servico } = montar();
    servico.porId.mockResolvedValue(conv({ aberta_por_id: 6 }));
    await expect(ctrl.listar(3, 1, undefined, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.enviar(3, 1, { texto: 'x' }, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    await expect(ctrl.lidas(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
    expect(servico.mensagens).not.toHaveBeenCalled();
  });

  it('conversa de outro condomínio → 404', async () => {
    const { ctrl, servico } = montar();
    servico.porId.mockResolvedValue(conv({ id_condominio: 8 }));
    await expect(ctrl.listar(3, 1, undefined, porteiro)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('síndico só vê a conversa que ele abriu (a do porteiro é 404; a dele passa)', async () => {
    const { ctrl, servico } = montar();
    await expect(ctrl.listar(3, 1, undefined, sindico)).rejects.toBeInstanceOf(NotFoundException);
    servico.porId.mockResolvedValue(conv({ aberta_por_tipo: 'sindico', aberta_por_id: 9 }));
    await expect(ctrl.listar(3, 1, '4', sindico)).resolves.toEqual([]);
    expect(servico.mensagens).toHaveBeenCalledWith(1, 4, expect.anything());
  });

  it('POST / grava auditoria SUPORTE_REMOTO sem o texto', async () => {
    const { ctrl, servico, auditoria } = montar();
    await ctrl.abrir(3, { texto: 'senha 1234 não entra', contexto: { rota: '/portaria' } }, porteiro);
    expect(servico.abrirOuAtual).toHaveBeenCalledWith(3, { tipo: 'funcionario_portaria', id: 5, nome: 'Carlos' }, expect.any(Object));
    const a = auditoria.registrar.mock.calls[0][0];
    expect(a).toMatchObject({ acao: 'SUPORTE_REMOTO', modulo: 'suporte-conversa', entidade_id: 1, descricao: 'Portaria pediu ajuda ao suporte da Prestare' });
    expect(JSON.stringify(a)).not.toContain('senha 1234');
  });

  it('síndico: abridor e descrição próprios; conversa já existente não audita de novo', async () => {
    const { ctrl, servico, auditoria } = montar();
    servico.abrirOuAtual.mockResolvedValue({ conversa: conv({ aberta_por_tipo: 'sindico', aberta_por_id: 9 }), nova: true });
    await ctrl.abrir(3, { texto: 'oi' }, sindico);
    expect(servico.abrirOuAtual.mock.calls[0][1]).toEqual({ tipo: 'sindico', id: 9, nome: 'Marta' });
    expect(auditoria.registrar.mock.calls[0][0].descricao).toBe('Síndico pediu ajuda ao suporte da Prestare');
    servico.abrirOuAtual.mockResolvedValue({ conversa: conv(), nova: false });
    await ctrl.abrir(3, { texto: 'oi' }, porteiro);
    expect(auditoria.registrar).toHaveBeenCalledTimes(1);
  });

  it('GET /atual (formato antigo, sem parâmetro): null sem conversa, sem arquivadas e sem contar; conta não lidas da operadora', async () => {
    const { ctrl, servico } = montar();
    servico.contarArquivadas.mockResolvedValue(4);
    await expect(ctrl.atual(3, porteiro)).resolves.toBeNull();
    await expect(ctrl.atual(3, porteiro, '0')).resolves.toBeNull();
    expect(servico.contarArquivadas).not.toHaveBeenCalled();
    servico.atual.mockResolvedValue(conv());
    servico.mensagens.mockResolvedValue([
      { id: 1, autor_tipo: 'porteiro', lida_em: null },
      { id: 2, autor_tipo: 'operadora', lida_em: null },
      { id: 3, autor_tipo: 'operadora', lida_em: new Date() },
    ]);
    const r: any = await ctrl.atual(3, porteiro);
    expect(r.nao_lidas).toBe(1);
    expect(Object.keys(r).sort()).toEqual(['conversa', 'mensagens', 'nao_lidas']);
  });

  it('GET /atual?com_arquivadas=1 (console novo): sempre objeto, com a contagem de arquivadas', async () => {
    const { ctrl, servico } = montar();
    servico.contarArquivadas.mockResolvedValue(4);
    await expect(ctrl.atual(3, porteiro, '1')).resolves.toEqual({ conversa: null, mensagens: [], nao_lidas: 0, arquivadas: 4 });
    expect(servico.contarArquivadas).toHaveBeenCalledWith(3, expect.objectContaining({ tipo: 'funcionario_portaria', id: 5 }));
    servico.atual.mockResolvedValue(conv());
    servico.mensagens.mockResolvedValue([{ id: 2, autor_tipo: 'ia', lida_em: null }]);
    const r: any = await ctrl.atual(3, porteiro, '1');
    expect(r).toMatchObject({ conversa: conv(), nao_lidas: 1, arquivadas: 4 });
  });

  it('GET /atual conta também as respostas da IA não lidas', async () => {
    const { ctrl, servico } = montar();
    servico.atual.mockResolvedValue(conv());
    servico.mensagens.mockResolvedValue([
      { id: 1, autor_tipo: 'porteiro', lida_em: null },
      { id: 2, autor_tipo: 'ia', lida_em: null },
      { id: 3, autor_tipo: 'operadora', lida_em: null },
    ]);
    const r: any = await ctrl.atual(3, porteiro);
    expect(r.nao_lidas).toBe(2);
  });

  describe('POST :id/atendente', () => {
    it('chama o atendente na conversa do abridor e avisa o console', async () => {
      const { ctrl, servico } = montar();
      const r: any = await ctrl.atendente(3, 1, porteiro);
      expect(servico.pedirAtendente).toHaveBeenCalledWith(1);
      expect(servico.avisarConsole).toHaveBeenCalled();
      expect(r.conversa).toMatchObject({ ia_ativa: false });
    });

    it('conversa de outro porteiro → 404 e não chama', async () => {
      const { ctrl, servico } = montar();
      servico.porId.mockResolvedValue(conv({ aberta_por_id: 6 }));
      await expect(ctrl.atendente(3, 1, porteiro)).rejects.toBeInstanceOf(NotFoundException);
      expect(servico.pedirAtendente).not.toHaveBeenCalled();
    });

    it('morador → 403', async () => {
      const { ctrl } = montar();
      await expect(ctrl.atendente(3, 1, morador)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});

describe('SuporteConversasService.avisarConsole', () => {
  function com(gw: any) {
    return new SuporteConversasService({} as any, gw);
  }
  it('porteiro → emitirPorteiro só com id_conversa', () => {
    const gw = { emitirPorteiro: jest.fn(), emitToCondominio: jest.fn() };
    com(gw).avisarConsole(conv() as any);
    expect(gw.emitirPorteiro).toHaveBeenCalledWith(5, 'suporte:mensagem', { id_conversa: 1 });
    expect(gw.emitToCondominio).not.toHaveBeenCalled();
  });
  it('síndico → emitToCondominio', () => {
    const gw = { emitirPorteiro: jest.fn(), emitToCondominio: jest.fn() };
    com(gw).avisarConsole(conv({ aberta_por_tipo: 'sindico', aberta_por_id: 9 }) as any);
    expect(gw.emitToCondominio).toHaveBeenCalledWith(3, 'suporte:mensagem', { id_conversa: 1 });
  });
  it('nunca lança (socket quebrado ou ausente)', () => {
    const gw = { emitirPorteiro: () => { throw new Error('x'); }, emitToCondominio: jest.fn() };
    expect(() => com(gw).avisarConsole(conv() as any)).not.toThrow();
    expect(() => com(undefined).avisarConsole(conv() as any)).not.toThrow();
  });
});
