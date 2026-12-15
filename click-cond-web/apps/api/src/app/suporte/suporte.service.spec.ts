import { BadRequestException, ForbiddenException, Logger, NotFoundException } from '@nestjs/common';
import { SuporteService } from './suporte.service';

const op = { id: 7, nome: 'Fulano' };
const pedidoBase = (extra: any = {}) => ({
  id: 'p1', id_condominio: 1, id_device: null, acao: 'aparelho.ping', args: null, status: 'pendente',
  resultado: null, erro: null, solicitante_tipo: 'operadora', solicitante_id: 7, solicitante_nome: 'Fulano',
  canal: 'crm', criado_em: new Date('2026-12-15T12:00:00Z'), entregue_em: null, concluido_em: null,
  expira_em: new Date('2026-12-15T12:02:00Z'), ...extra,
});

function montar(o: { ativo?: number; fala?: boolean | null; reaproveitado?: boolean; device?: any; incerta?: boolean; versao?: string; enqueue?: any } = {}) {
  const device = o.device === undefined ? { id: 20, ativo: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'dahua' } : o.device;
  const prisma: any = {
    condominios: { findUnique: jest.fn(async () => ({ ativo: o.ativo ?? 1 })) },
    facial_Devices: {
      findFirst: jest.fn(async ({ where }: any) => (device && where.id === device.id && where.id_condominio === 1 ? device : null)),
      findMany: jest.fn(async () => [{ id: 20, nome: 'Portaria', fabricante: 'intelbras', modelo: null, ip: '10.0.0.5', tipo: 'facial', ativo: 1 }]),
    },
  };
  const pedidos: any = {
    criar: jest.fn(async (e: any) => ({
      pedido: pedidoBase({ acao: e.acao, id_device: e.idDevice ?? null }),
      reaproveitado: o.reaproveitado ?? false,
    })),
    concluir: jest.fn(async () => true),
    marcarEntregue: jest.fn(async () => true),
    obter: jest.fn(async () => pedidoBase()),
    aberturaIncertaRecente: jest.fn(async () => o.incerta === true),
  };
  const bridge: any = {
    getTelemetria: jest.fn(async () => ({ recebido_em: new Date().toISOString(), versao: o.versao ?? '1', so: 'win', iniciado_em: 'x', eventos_pendentes: 0, dispositivos: [{ id: 20, ouvinte_ativo: true, ultimo_erro: 'e', relogio_desvio_s: 3 }] })),
    agenteFalaSuporte: jest.fn(async () => (o.fala === undefined ? true : o.fala)),
    isDeviceOnline: jest.fn(() => o.deviceOnline ?? true),
    isOnline: jest.fn(() => true),
    pedirVerificacaoDeAtualizacao: jest.fn(async () => undefined),
    enqueue: jest.fn(async () => o.enqueue ?? { ok: true, dados: { reiniciando: true } }),
  };
  const descoberta: any = {
    pedirProcura: jest.fn(async () => undefined),
    listar: jest.fn(async () => ({ recebido_em: null, achados: [], avisos: [] })),
  };
  const facial: any = {
    abrirDispositivoInterno: jest.fn(async () => ({ ok: false, erro: 'x', incerto: true })),
    testDevice: jest.fn(async () => ({ online: true })),
    captureSnapshot: jest.fn(async () => ({ foto: 'data:image/jpeg;base64,AAAA' })),
    conferirDispositivo: jest.fn(async () => RESULTADO_CONFERENCIA),
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const svc = new SuporteService(prisma, pedidos, bridge, descoberta, facial, auditoria);
  return { svc, prisma, pedidos, bridge, descoberta, facial, auditoria };
}
const solta = () => new Promise(r => setImmediate(r));
const RESULTADO_CONFERENCIA = {
  noAparelho: 58, esperadas: 60, faltando: [{ face_id: 'morador_2', nome: 'Bruno', tipo: 'morador' }], sobrando: [],
  faltandoTotal: 2, sobrandoTotal: 0, regravadas: 0, removidas: 0, recargaCompleta: false,
};

describe('SuporteService', () => {
  beforeAll(() => Logger.overrideLogger(false));

  describe('pedir: validações', () => {
    it('ação inexistente → 400', async () => {
      const { svc } = montar();
      await expect(svc.pedir(1, { acao: 'x.y' }, op)).rejects.toBeInstanceOf(BadRequestException);
    });
    it('aparelho de outro condomínio → 404', async () => {
      const { svc, pedidos } = montar();
      await expect(svc.pedir(2, { acao: 'aparelho.ping', idDevice: 20 }, op)).rejects.toBeInstanceOf(NotFoundException);
      expect(pedidos.criar).not.toHaveBeenCalled();
    });
    it('age sem confirmado → 400 confirmação obrigatória', async () => {
      const { svc } = montar();
      await expect(svc.pedir(1, { acao: 'aparelho.abrir_porta_teste', idDevice: 20 }, op)).rejects.toThrow('confirmação obrigatória');
    });
    it('condomínio inativo → 403 para qualquer ação, inclusive le', async () => {
      const { svc, pedidos } = montar({ ativo: 0 });
      const p = svc.pedir(1, { acao: 'agente.estado' }, op);
      await expect(p).rejects.toBeInstanceOf(ForbiddenException);
      await expect(p).rejects.toThrow('condomínio desativado');
      expect(pedidos.criar).not.toHaveBeenCalled();
    });
    it.each([false, null])('ação de agente com falaSuporte %s → atualize o agente, nada gravado', async fala => {
      const { svc, pedidos } = montar({ fala });
      await expect(svc.pedir(1, { acao: 'agente.fila_ver' }, op)).rejects.toThrow('atualize o agente');
      expect(pedidos.criar).not.toHaveBeenCalled();
    });
    it('ação de agente com falaSuporte true só grava (não executa)', async () => {
      const { svc, pedidos } = montar();
      await svc.pedir(1, { acao: 'agente.fila_ver' }, op);
      await solta();
      expect(pedidos.criar).toHaveBeenCalled();
      expect(pedidos.concluir).not.toHaveBeenCalled();
    });
  });

  describe('abertura incerta e foto', () => {
    it('recusa nova abertura em 30 s após falha incerta', async () => {
      const { svc, pedidos } = montar({ incerta: true });
      await expect(svc.pedir(1, { acao: 'aparelho.abrir_porta_teste', idDevice: 20, confirmado: true }, op))
        .rejects.toThrow('a última abertura pode ter funcionado');
      expect(pedidos.criar).not.toHaveBeenCalled();
    });
    it('sem falha incerta recente, abre normalmente', async () => {
      const { svc, pedidos } = montar();
      await svc.pedir(1, { acao: 'aparelho.abrir_porta_teste', idDevice: 20, confirmado: true }, op);
      expect(pedidos.criar).toHaveBeenCalled();
    });
    it('foto em aparelho que não é facial → 400 aparelho sem câmera', async () => {
      const { svc, pedidos } = montar({ device: { id: 20, ativo: 1, nome: 'Leitor', tipo: 'guarita' } });
      await expect(svc.pedir(1, { acao: 'aparelho.foto', idDevice: 20 }, op)).rejects.toThrow('aparelho sem câmera');
      expect(pedidos.criar).not.toHaveBeenCalled();
    });
    it('estado: foto só para facial; ping e abrir para todos', async () => {
      const { svc, prisma } = montar();
      prisma.facial_Devices.findMany.mockResolvedValue([
        { id: 20, nome: 'A', fabricante: 'x', modelo: null, ip: '1', tipo: 'facial', ativo: 1 },
        { id: 21, nome: 'B', fabricante: 'x', modelo: null, ip: '2', tipo: 'guarita', ativo: 1 },
      ]);
      const e = await svc.estado(1);
      const por = (i: number, id: string) => e.aparelhos.find(a => a.id === i)!.acoes.find(a => a.id === id)!;
      expect(por(20, 'aparelho.foto').disponivel).toBe(true);
      expect(por(21, 'aparelho.foto')).toMatchObject({ disponivel: false, motivo: 'aparelho sem câmera' });
      expect(por(21, 'aparelho.ping').disponivel).toBe(true);
      expect(por(21, 'aparelho.abrir_porta_teste').disponivel).toBe(true);
    });
  });

  describe('executores', () => {
    it('abrir_porta_teste chama abrirDispositivoInterno e conclui com ok/erro/incerto', async () => {
      const { svc, facial, pedidos } = montar();
      await svc.pedir(1, { acao: 'aparelho.abrir_porta_teste', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(facial.abrirDispositivoInterno).toHaveBeenCalledWith(20, {
        origem: 'suporte_remoto', tipoPessoa: 'suporte', nomePessoa: 'Suporte Prestare (Fulano)',
      });
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'x', dados: { incerto: true } });
    });
    it('pedido igual reaproveitado não executa de novo', async () => {
      const { svc, facial, pedidos, auditoria } = montar({ reaproveitado: true });
      await svc.pedir(1, { acao: 'aparelho.abrir_porta_teste', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(facial.abrirDispositivoInterno).not.toHaveBeenCalled();
      expect(pedidos.concluir).not.toHaveBeenCalled();
      expect(auditoria.registrar).not.toHaveBeenCalled();
    });
    it('agente.atualizar pede a verificação e conclui ok', async () => {
      const { svc, bridge, pedidos } = montar();
      await svc.pedir(1, { acao: 'agente.atualizar', confirmado: true }, op);
      await solta();
      expect(bridge.pedirVerificacaoDeAtualizacao).toHaveBeenCalledWith(1);
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true });
    });
    it('ping devolve { online }', async () => {
      const { svc, pedidos } = montar();
      await svc.pedir(1, { acao: 'aparelho.ping', idDevice: 20 }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: { online: true } });
    });
    it('foto devolve imagemBase64 sem o prefixo data:', async () => {
      const { svc, pedidos } = montar();
      await svc.pedir(1, { acao: 'aparelho.foto', idDevice: 20 }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: { imagemBase64: 'AAAA' } });
    });
    it('exceção do executor vira falhou', async () => {
      const { svc, pedidos, facial } = montar();
      facial.testDevice.mockRejectedValue(new Error('boom'));
      await svc.pedir(1, { acao: 'aparelho.ping', idDevice: 20 }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'boom' });
    });
    it('rede.procurar pede a procura e NÃO conclui', async () => {
      const { svc, descoberta, pedidos } = montar();
      await svc.pedir(1, { acao: 'rede.procurar' }, op);
      await solta();
      expect(descoberta.pedirProcura).toHaveBeenCalledWith(1);
      expect(pedidos.marcarEntregue).toHaveBeenCalledWith('p1');
      expect(pedidos.concluir).not.toHaveBeenCalled();
    });
  });

  describe('obterAtualizado', () => {
    const procurar = (extra: any = {}) => pedidoBase({ acao: 'rede.procurar', ...extra });
    it('conclui rede.procurar quando a descoberta chegou depois do pedido', async () => {
      const { svc, pedidos, descoberta } = montar();
      pedidos.obter.mockResolvedValueOnce(procurar()).mockResolvedValueOnce(procurar({ status: 'concluido' }));
      descoberta.listar.mockResolvedValue({ recebido_em: '2026-12-15T12:00:30.000Z', achados: [{ ip: '1' }], avisos: [] });
      const r = await svc.obterAtualizado(1, 'p1');
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: { achados: [{ ip: '1' }], avisos: [] } });
      expect(r?.status).toBe('concluido');
    });
    it('descoberta anterior ao pedido não conclui', async () => {
      const { svc, pedidos, descoberta } = montar();
      pedidos.obter.mockResolvedValue(procurar());
      descoberta.listar.mockResolvedValue({ recebido_em: '2026-12-15T11:00:00.000Z', achados: [], avisos: [] });
      await svc.obterAtualizado(1, 'p1');
      expect(pedidos.concluir).not.toHaveBeenCalled();
    });
    it('outra ação ou já concluído: só devolve; inexistente: null', async () => {
      const { svc, pedidos, descoberta } = montar();
      pedidos.obter.mockResolvedValueOnce(pedidoBase()).mockResolvedValueOnce(procurar({ status: 'concluido' })).mockResolvedValueOnce(null);
      expect((await svc.obterAtualizado(1, 'a'))?.acao).toBe('aparelho.ping');
      expect((await svc.obterAtualizado(1, 'b'))?.status).toBe('concluido');
      expect(await svc.obterAtualizado(1, 'c')).toBeNull();
      expect(descoberta.listar).not.toHaveBeenCalled();
    });
  });

  describe('auditoria da criação', () => {
    it('age audita o pedido com frase legível e autor explícito; le não audita aqui', async () => {
      const a = montar();
      await a.svc.pedir(1, { acao: 'aparelho.abrir_porta_teste', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(a.auditoria.registrar).toHaveBeenCalledTimes(1);
      expect(a.auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({
        acao: 'SUPORTE_REMOTO', modulo: 'suporte-remoto', autor_tipo: 'crm_admin', autor_id: 7, usuario_nome: 'Fulano', id_condominio: 1,
        entidade_id: 20, descricao: 'Suporte Prestare pediu a abertura de teste da porta do aparelho Portão Social',
      }));
      const b = montar();
      await b.svc.pedir(1, { acao: 'aparelho.ping', idDevice: 20 }, op);
      await solta();
      expect(b.auditoria.registrar).not.toHaveBeenCalled();
    });
  });

  describe('regras novas', () => {
    it('ping guarda motivo e mensagem', async () => {
      const { svc, pedidos, facial } = montar();
      facial.testDevice.mockResolvedValue({ online: false, motivo: 'sem_resposta', mensagem: 'nada' });
      await svc.pedir(1, { acao: 'aparelho.ping', idDevice: 20 }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: { online: false, motivo: 'sem_resposta', mensagem: 'nada' } });
    });
    it('agente offline recusa ação de aparelho no pedir e marca no estado', async () => {
      const { svc, bridge, pedidos } = montar();
      bridge.getTelemetria.mockResolvedValue(null);
      await expect(svc.pedir(1, { acao: 'aparelho.ping', idDevice: 20 }, op)).rejects.toThrow('agente offline');
      expect(pedidos.criar).not.toHaveBeenCalled();
      const e = await svc.estado(1);
      expect(e.aparelhos[0].acoes.every(a => !a.disponivel && a.motivo === 'agente offline')).toBe(true);
    });
    it('args: descarta chaves, limita número, valida lista, apara texto', async () => {
      const { svc, pedidos } = montar();
      await svc.pedir(1, { acao: 'agente.registros', args: { linhas: 99999, nivel: 'x', texto: '  ' + 'a'.repeat(300), lixo: 1 } }, op);
      expect(pedidos.criar.mock.calls[0][0].args).toEqual({ linhas: 5000, nivel: 'tudo', texto: 'a'.repeat(200) });
      await svc.pedir(1, { acao: 'agente.registros' }, op);
      expect(pedidos.criar.mock.calls[1][0].args).toEqual({ linhas: 500, nivel: 'tudo' });
    });
  });

  describe('estado', () => {
    it('condomínio inativo: tudo indisponível com o motivo', async () => {
      const { svc } = montar({ ativo: 0 });
      const e = await svc.estado(1);
      expect(e.condominioAtivo).toBe(false);
      const todas = [...e.acoesAgente, ...e.aparelhos.flatMap(a => a.acoes)];
      expect(todas.length).toBeGreaterThan(5);
      expect(todas.every(a => !a.disponivel && a.motivo === 'condomínio desativado')).toBe(true);
    });
    it('agente sem suporte: ações de agente "atualize o agente"; aparelhos trazem telemetria', async () => {
      const { svc } = montar({ fala: false });
      const e = await svc.estado(1);
      expect(e.acoesAgente.find(a => a.id === 'agente.fila_ver')).toEqual({ id: 'agente.fila_ver', disponivel: false, motivo: 'atualize o agente' });
      expect(e.acoesAgente.find(a => a.id === 'agente.estado')?.disponivel).toBe(true);
      expect(e.aparelhos[0]).toMatchObject({ id: 20, ouvinteAtivo: true, ultimoErro: 'e', relogioDesvioS: 3 });
    });
    it('agente offline e aparelho desativado', async () => {
      const { svc, bridge, prisma } = montar();
      bridge.getTelemetria.mockResolvedValue(null);
      prisma.facial_Devices.findMany.mockResolvedValue([{ id: 20, nome: 'P', fabricante: 'x', ip: '1', tipo: 'facial', ativo: 0 }]);
      const e = await svc.estado(1);
      expect(e.acoesAgente.find(a => a.id === 'agente.reiniciar')?.motivo).toBe('agente offline');
      expect(e.aparelhos[0].acoes[0].motivo).toBe('aparelho desativado');
    });
  });

  describe('ações de aparelho da fase 2', () => {
    const VERSAO_OK = '2026.12.15.1';
    it('estado: Hikvision/Control iD → marca não validada; versão antiga → atualize o agente', async () => {
      const { svc, prisma } = montar({ versao: VERSAO_OK });
      prisma.facial_Devices.findMany.mockResolvedValue([
        { id: 20, nome: 'A', fabricante: 'Intelbras', modelo: null, ip: '1', tipo: 'facial', ativo: 1 },
        { id: 21, nome: 'B', fabricante: 'hikvision', modelo: null, ip: '2', tipo: 'facial', ativo: 1 },
        { id: 22, nome: 'C', fabricante: 'control_id', modelo: null, ip: '3', tipo: 'facial', ativo: 1 },
      ]);
      const e = await svc.estado(1);
      const por = (i: number, id: string) => e.aparelhos.find(a => a.id === i)!.acoes.find(a => a.id === id)!;
      expect(por(20, 'aparelho.reiniciar').disponivel).toBe(true);
      expect(por(21, 'aparelho.info')).toMatchObject({ disponivel: false, motivo: 'marca não validada' });
      expect(por(22, 'aparelho.relogio_acertar')).toMatchObject({ disponivel: false, motivo: 'marca não validada' });
      const velho = montar({ versao: '2026.12.15' });
      const ev = await velho.svc.estado(1);
      expect(ev.aparelhos[0].acoes.find(a => a.id === 'aparelho.info')).toMatchObject({ disponivel: false, motivo: 'atualize o agente' });
    });
    it('reiniciar sem confirmado → 400', async () => {
      const { svc, bridge } = montar({ versao: VERSAO_OK });
      await expect(svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20 }, op)).rejects.toThrow('confirmação obrigatória');
      expect(bridge.enqueue).not.toHaveBeenCalled();
    });
    it('marca não liberada ou agente antigo → 400 sem gravar', async () => {
      const a = montar({ versao: VERSAO_OK, device: { id: 20, ativo: 1, nome: 'H', tipo: 'facial', fabricante: 'hikvision' } });
      await expect(a.svc.pedir(1, { acao: 'aparelho.info', idDevice: 20 }, op)).rejects.toThrow('marca não validada');
      const b = montar({ versao: '2026.12.15' });
      await expect(b.svc.pedir(1, { acao: 'aparelho.info', idDevice: 20 }, op)).rejects.toThrow('atualize o agente');
      expect(a.pedidos.criar).not.toHaveBeenCalled();
      expect(b.pedidos.criar).not.toHaveBeenCalled();
    });
    it('reiniciar confirmado: enfileira {type:reiniciar}, conclui com os dados e audita o pedido', async () => {
      const { svc, bridge, pedidos, auditoria } = montar({ versao: VERSAO_OK, enqueue: { ok: true, dados: { reiniciando: true, provavel: true } } });
      await svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(bridge.enqueue).toHaveBeenCalledWith(20, { type: 'reiniciar' });
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: { reiniciando: true, provavel: true } });
      expect(auditoria.registrar).toHaveBeenCalledWith(expect.objectContaining({ descricao: 'Suporte Prestare pediu o reinício do aparelho Portão Social' }));
    });
    it('info e relógio devolvem os dados do agente', async () => {
      const dados = { modelo: 'DHI', firmware: null, numero_serie: 'X', hora_aparelho: '2026-12-15T12:00:00Z', desvio_s: 4 };
      const { svc, bridge, pedidos } = montar({ versao: VERSAO_OK, enqueue: { ok: true, dados } });
      await svc.pedir(1, { acao: 'aparelho.info', idDevice: 20 }, op);
      await solta();
      expect(bridge.enqueue).toHaveBeenCalledWith(20, { type: 'info' });
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados });
      await svc.pedir(1, { acao: 'aparelho.relogio_acertar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(bridge.enqueue).toHaveBeenCalledWith(20, { type: 'relogio_acertar' });
    });
    it('diagnóstico de listagem: exige agente 2026.12.15.2 e enfileira {type:diag_listagem} devolvendo os dados', async () => {
      const velho = montar({ versao: VERSAO_OK });
      await expect(velho.svc.pedir(1, { acao: 'aparelho.diagnostico_listagem', idDevice: 20 }, op)).rejects.toThrow('atualize o agente');
      const dados = { rpc2_sessao: { ok: false, total: null, amostra: [], erro: 'socket hang up' }, cgi_startfind: { ok: true, total: 3, amostra: ['a'], erro: null }, recordfinder: { ok: true, total: 3, amostra: ['a'], erro: null } };
      const { svc, bridge, pedidos } = montar({ versao: '2026.12.15.2', enqueue: { ok: true, dados } });
      await svc.pedir(1, { acao: 'aparelho.diagnostico_listagem', idDevice: 20 }, op);
      await solta();
      expect(bridge.enqueue).toHaveBeenCalledWith(20, { type: 'diag_listagem' });
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados });
    });
    it('reiniciar: prazo vencido após entrega → falha honesta "pode estar reiniciando"', async () => {
      const { svc, pedidos } = montar({ versao: VERSAO_OK, enqueue: { ok: false, error: 'Tempo esgotado: o agente local não respondeu.' } });
      await svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'sem resposta — o aparelho pode estar reiniciando; confira em 1 minuto' });
    });
    it('reiniciar: aparelho já offline na hora do pedido → falha simples, sem "pode estar reiniciando"', async () => {
      const { svc, pedidos } = montar({ versao: VERSAO_OK, deviceOnline: false, enqueue: { ok: false, error: 'Tempo esgotado: o agente local não respondeu.' } });
      await svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'Tempo esgotado: o agente local não respondeu.' });
    });
    it('reiniciar: naoEntregue ou agente desconectado mantém a falha normal', async () => {
      const a = montar({ versao: VERSAO_OK, enqueue: { ok: false, error: 'Tempo esgotado', naoEntregue: true } });
      await a.svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(a.pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'Tempo esgotado' });
      const b = montar({ versao: VERSAO_OK, enqueue: { ok: false, error: 'Agente local não está conectado para este dispositivo.' } });
      await b.svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(b.pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'Agente local não está conectado para este dispositivo.' });
    });
    it('falha do agente → pedido falha com o erro (aparelho offline não trava)', async () => {
      const { svc, pedidos } = montar({ versao: VERSAO_OK, enqueue: { ok: false, error: 'aparelho offline', motivo: 'sem_resposta' } });
      await svc.pedir(1, { acao: 'aparelho.reiniciar', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'aparelho offline' });
    });
  });

  describe('conferência dos cadastros (Fase 3)', () => {
    const facialListavel = { id: 20, ativo: 1, nome: 'Portão Social', tipo: 'facial', fabricante: 'intelbras' };

    it('ver: marca entregue (prazo de 5 min), roda sem corrigir e conclui com o resultado', async () => {
      const { svc, facial, pedidos } = montar({ device: facialListavel });
      await svc.pedir(1, { acao: 'conferencia.ver', idDevice: 20 }, op);
      await solta();
      expect(pedidos.marcarEntregue).toHaveBeenCalledWith('p1');
      expect(facial.conferirDispositivo).toHaveBeenCalledWith(20, { corrigir: false });
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: RESULTADO_CONFERENCIA });
    });

    it('corrigir exige confirmação e roda com corrigir: true', async () => {
      const { svc, facial, pedidos } = montar({ device: facialListavel });
      await expect(svc.pedir(1, { acao: 'conferencia.corrigir', idDevice: 20 }, op)).rejects.toThrow('confirmação obrigatória');
      await svc.pedir(1, { acao: 'conferencia.corrigir', idDevice: 20, confirmado: true }, op);
      await solta();
      expect(facial.conferirDispositivo).toHaveBeenCalledWith(20, { corrigir: true });
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: true, dados: RESULTADO_CONFERENCIA });
    });

    it('erro da conferência vira pedido falhou, com o resultado junto', async () => {
      const { svc, facial, pedidos } = montar({ device: facialListavel });
      const r = { ...RESULTADO_CONFERENCIA, erro: 'conferência em andamento neste aparelho' };
      facial.conferirDispositivo.mockResolvedValue(r);
      await svc.pedir(1, { acao: 'conferencia.ver', idDevice: 20 }, op);
      await solta();
      expect(pedidos.concluir).toHaveBeenCalledWith('p1', { ok: false, erro: 'conferência em andamento neste aparelho', dados: r });
    });

    it('conferência: marca fora de dahua (control_id) → marca não validada', async () => {
      const { svc } = montar({ device: { id: 20, ativo: 1, nome: 'C', tipo: 'facial', fabricante: 'control_id' } });
      await expect(svc.pedir(1, { acao: 'conferencia.ver', idDevice: 20 }, op)).rejects.toThrow('marca não validada');
    });
    it.each([
      ['não facial', { tipo: 'guarita', fabricante: 'intelbras' }],
      ['marca sem listagem', { tipo: 'facial', fabricante: 'generico' }],
    ])('aparelho %s → 400 aparelho sem listagem, nada gravado', async (_n, over) => {
      const { svc, pedidos } = montar({ device: { ...facialListavel, ...over } });
      await expect(svc.pedir(1, { acao: 'conferencia.ver', idDevice: 20 }, op)).rejects.toThrow('aparelho sem listagem');
      expect(pedidos.criar).not.toHaveBeenCalled();
    });

    it('agente offline recusa a conferência', async () => {
      const { svc, bridge, pedidos } = montar({ device: facialListavel });
      bridge.getTelemetria.mockResolvedValue(null);
      await expect(svc.pedir(1, { acao: 'conferencia.ver', idDevice: 20 }, op)).rejects.toThrow('agente offline');
      expect(pedidos.criar).not.toHaveBeenCalled();
    });

    it('estado: conferência só para facial com listagem', async () => {
      const { svc, prisma } = montar();
      prisma.facial_Devices.findMany.mockResolvedValue([
        { id: 20, nome: 'A', fabricante: 'intelbras', modelo: null, ip: '1', tipo: 'facial', ativo: 1 },
        { id: 21, nome: 'B', fabricante: 'generico', modelo: null, ip: '2', tipo: 'facial', ativo: 1 },
        { id: 22, nome: 'C', fabricante: 'intelbras', modelo: null, ip: '3', tipo: 'guarita', ativo: 1 },
      ]);
      const e = await svc.estado(1);
      const por = (i: number, id: string) => e.aparelhos.find(a => a.id === i)!.acoes.find(a => a.id === id)!;
      expect(por(20, 'conferencia.ver').disponivel).toBe(true);
      expect(por(20, 'conferencia.corrigir').disponivel).toBe(true);
      for (const i of [21, 22]) {
        expect(por(i, 'conferencia.ver')).toMatchObject({ disponivel: false, motivo: 'aparelho sem listagem' });
        expect(por(i, 'conferencia.corrigir')).toMatchObject({ disponivel: false, motivo: 'aparelho sem listagem' });
      }
    });
  });
});
