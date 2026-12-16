import { Logger, UnprocessableEntityException } from '@nestjs/common';
import {
  ChamadosDiagnosticoService, DIAGNOSTICO_POR_CHAMADO, REVERIFICAR_EM_MS, SOZINHA_NO_CHAMADO, notaDaReverificacao, notaDoDiagnostico,
} from './chamados-diagnostico.service';
import { DiagnosticoService } from './diagnostico.service';
import { DiagnosticoModule } from './diagnostico.module';
import { OcorrenciasModule } from '../ocorrencias/ocorrencias.module';
import type { EventoChamadoAutomatico } from '../facial/facial.service';
import type { CorrecaoOferecida, Execucao, ResultadoFicha } from './diagnostico.tipos';

const AGORA = new Date('2026-12-16T15:00:00.000Z'); // 12:00 em Brasília
const device = { id: 12, nome: 'Facial Entrada', tipo: 'facial', id_condominio: 3 };
const aberto = (idOcorrencia = 500, extra: Partial<EventoChamadoAutomatico> = {}): EventoChamadoAutomatico =>
  ({ evento: 'aberto', idOcorrencia, categoria: 'Dispositivos', device, ...extra } as any);

/** Ficha "aparelhos" com o computador da portaria online, o aparelho offline e o programa desatualizado. */
function fichaPadrao(executores: Record<string, jest.Mock>): () => ResultadoFicha {
  return () => ({
    rotulo: 'Facial Entrada',
    verificacoes: [
      { codigo: 'agente', titulo: 'Computador da portaria', estado: 'ok', texto: 'O computador da portaria está online.' },
      { codigo: 'agente_versao', titulo: 'Versão do programa', estado: 'problema', texto: 'O programa está na versão 2026.11.1 e a mais nova é 2026.12.15.' },
      { codigo: 'online:12', titulo: 'Facial Entrada: comunicação', estado: 'problema', texto: 'Facial Entrada está offline.' },
      { codigo: 'ultimo_erro:12', titulo: 'Facial Entrada: último erro', estado: 'problema', texto: 'Facial Entrada registrou um erro.', detalhe: 'connect ECONNREFUSED 192.168.0.50:80 (agente local)' },
      { codigo: 'relogio:12', titulo: 'Facial Entrada: relógio', estado: 'nao_verificado', texto: 'O relógio de Facial Entrada não foi medido.' },
    ],
    achados: ['O programa do computador da portaria está desatualizado.', 'Facial Entrada está offline.'],
    correcoes: [
      { codigo: 'atualizar_agente', titulo: 'Atualizar o programa da portaria', autonomia: 'sozinha', executar: executores['atualizar_agente'] },
      { codigo: 'reiniciar_aparelho:12', titulo: 'Reiniciar Facial Entrada', autonomia: 'confirmar', executar: executores['reiniciar'] },
      { codigo: 'conferir_cadastros:12', titulo: 'Conferir os cadastros de Facial Entrada', autonomia: 'sozinha', executar: executores['conferir'] },
      { codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' },
    ] as CorrecaoOferecida[],
  });
}

function montar(opts: { ficha?: () => ResultadoFicha; statusOcorrencia?: string } = {}) {
  const linhas: any[] = [];
  const prisma: any = {
    diagnostico_Execucoes: {
      create: jest.fn(async ({ data }: any) => { linhas.push({ ...data, criada_em: new Date(), resolveu: null, voltou_em: null }); return data; }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        const alvo = linhas.filter((l) => (!where.id || l.id === where.id) && (!where.id_ocorrencia || where.id_ocorrencia.in.includes(l.id_ocorrencia)) && (where.resolveu === undefined || l.resolveu === where.resolveu));
        alvo.forEach((l) => Object.assign(l, data));
        return { count: alvo.length };
      }),
      findMany: jest.fn(async () => []),
      findFirst: jest.fn(async () => null),
    },
    ocorrencias: {
      findFirst: jest.fn(async () => ({ id: 500, status: opts.statusOcorrencia ?? 'Pendente' })),
      update: jest.fn(), updateMany: jest.fn(), create: jest.fn(), delete: jest.fn(),
    },
  };
  const auditoria: any = { registrar: jest.fn(async () => undefined) };
  const diagnostico = new DiagnosticoService(prisma, auditoria);
  const exec = {
    atualizar_agente: jest.fn(async () => ({ ok: true, texto: 'Pronto: atualizar o programa da portaria.' })),
    reiniciar: jest.fn(async () => ({ ok: true, texto: 'x' })),
    conferir: jest.fn(async () => ({ ok: true, texto: 'x' })),
  };
  const conferir = jest.fn(opts.ficha ?? fichaPadrao(exec));
  diagnostico.registrar({ id: 'aparelhos', alvos: ['aparelho', 'portaria'], conferir: async () => conferir() });
  const executar = jest.spyOn(diagnostico, 'executar');
  const ouvintes: Array<(e: EventoChamadoAutomatico) => unknown> = [];
  const facial: any = { aoChamadoAutomatico: jest.fn((fn: any) => ouvintes.push(fn)) };
  const ocorrencias: any = { createMessageDoSistema: jest.fn(async () => ({ id: 1 })) };
  const servico = new ChamadosDiagnosticoService(prisma, facial, diagnostico, ocorrencias);
  // Estado compartilhado em memória (teto por hora e marca de 24 h).
  const mem = new Map<string, number>();
  servico.estado = {
    incrementarSeAbaixo: jest.fn(async (k: string, lim: number) => {
      const v = mem.get(k) ?? 0;
      if (v >= lim) return false;
      mem.set(k, v + 1);
      return true;
    }),
    criarSeAusente: jest.fn(async (k: string) => {
      if (mem.has(k)) return false;
      mem.set(k, 1);
      return true;
    }),
  };
  const notas = () => ocorrencias.createMessageDoSistema.mock.calls.map((c: any) => c[0].mensagem as string);
  return { servico, diagnostico, prisma, linhas, executar, exec, facial, ouvintes, ocorrencias, conferir, notas, mem };
}

describe('ChamadosDiagnosticoService (R7, R8, R12)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA, doNotFake: ['setImmediate'] }));
  afterEach(() => jest.useRealTimers());

  it('registro: Dispositivos → ficha aparelhos com o aparelho do evento; só atualizar_agente; 5 min', () => {
    expect(DIAGNOSTICO_POR_CHAMADO['Dispositivos'].ficha).toBe('aparelhos');
    expect(DIAGNOSTICO_POR_CHAMADO['Dispositivos'].alvo(aberto())).toEqual({ tipo: 'aparelho', id: 12 });
    expect(SOZINHA_NO_CHAMADO).toEqual(['atualizar_agente']);
    expect(REVERIFICAR_EM_MS).toBe(5 * 60_000);
  });

  it('onModuleInit registra o ouvinte no facial e despacha aberto/resolvido', async () => {
    const m = montar();
    const abrir = jest.spyOn(m.servico, 'aoAbrir').mockResolvedValue(undefined);
    const resolver = jest.spyOn(m.servico, 'aoResolver').mockResolvedValue(undefined);
    m.servico.onModuleInit();
    expect(m.facial.aoChamadoAutomatico).toHaveBeenCalledTimes(1);
    await m.ouvintes[0](aberto());
    await m.ouvintes[0]({ evento: 'resolvido', idsOcorrencia: [500], categoria: 'Dispositivos', device });
    expect(abrir).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledTimes(1);
  });

  it('aoAbrir roda a ficha aparelhos com origem chamado e grava nota sem push (notificar:false)', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto());
    expect(m.executar).toHaveBeenCalledWith(
      'aparelhos',
      { idCondominio: 3, quem: { tipo: 'sistema', id: null, nome: 'Diagnóstico automático' }, origem: 'chamado', idOcorrencia: 500 },
      { tipo: 'aparelho', id: 12 },
    );
    expect(m.linhas[0]).toMatchObject({ origem: 'chamado', id_ocorrencia: 500, solicitante_tipo: 'sistema' });
    expect(m.ocorrencias.createMessageDoSistema).toHaveBeenCalledWith(expect.objectContaining({
      idOcorrencia: 500, autorRotulo: 'Diagnóstico Prestare', origem: 'diagnostico', notificar: false,
    }));
    const nota = m.notas()[0];
    expect(nota).toContain('✗ Facial Entrada: comunicação: Facial Entrada está offline.');
    expect(nota).toContain('✓ Computador da portaria: O computador da portaria está online.');
    expect(nota).toContain('Tentei: Atualizar o programa da portaria (Pronto: atualizar o programa da portaria.)');
    expect(nota).toContain('Próximo passo: O programa do computador da portaria está desatualizado.');
    expect(nota.trim().endsWith('Este chamado fecha sozinho quando o aparelho voltar.')).toBe(true);
  });

  it('atualizar_agente aplicado uma vez em 24 h; segundo chamado no mesmo dia só anota', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto(500));
    await m.servico.aoAbrir(aberto(501));
    expect(m.exec.atualizar_agente).toHaveBeenCalledTimes(1);
    expect(m.servico.estado.criarSeAusente).toHaveBeenCalledWith('diag:chamado:atualizar:3', expect.anything(), 24 * 3600_000);
    expect(m.notas()).toHaveLength(2);
    expect(m.notas()[1]).not.toContain('Tentei:');
  });

  it('corrigir que lança: a nota sai mesmo assim, com "não deu certo agora" e sem o erro bruto', async () => {
    const m = montar();
    jest.spyOn(m.diagnostico, 'corrigir').mockRejectedValue(new Error('ECONNRESET 10.0.0.9'));
    await m.servico.aoAbrir(aberto());
    expect(m.notas()).toHaveLength(1);
    expect(m.notas()[0]).toContain('não deu certo agora');
    expect(m.notas()[0]).not.toContain('ECONNRESET');
  });

  it('reiniciar_aparelho (confirmar) e conferir_cadastros nunca são aplicados', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto());
    expect(m.exec.reiniciar).not.toHaveBeenCalled();
    expect(m.exec.conferir).not.toHaveBeenCalled();
  });

  it('agente offline → nota com o achado do computador da portaria e sem correção', async () => {
    const m = montar({
      ficha: () => ({
        rotulo: 'Computador da portaria',
        verificacoes: [{ codigo: 'agente', titulo: 'Computador da portaria', estado: 'problema', texto: 'O computador da portaria não está respondendo.' }],
        achados: ['O computador da portaria parece desligado ou sem internet; confira.'],
        correcoes: [{ codigo: 'escalar', titulo: 'Falar com atendente', autonomia: 'escalar' }],
      }),
    });
    await m.servico.aoAbrir(aberto());
    const nota = m.notas()[0];
    expect(nota).toContain('✗ Computador da portaria: O computador da portaria não está respondendo.');
    expect(nota).toContain('Próximo passo: O computador da portaria parece desligado ou sem internet; confira.');
    expect(nota).not.toContain('Tentei:');
    jest.advanceTimersByTime(REVERIFICAR_EM_MS + 1000);
    await new Promise((r) => setImmediate(r));
    expect(m.executar).toHaveBeenCalledTimes(1); // sem correção aplicada, sem reverificação
  });

  it('reverificação: chamado ainda Pendente → segunda nota; o "voltou" do motor marca a primeira execução', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto());
    expect(m.executar).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(REVERIFICAR_EM_MS);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    expect(m.prisma.ocorrencias.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 500, id_condominio: 3 } }));
    expect(m.executar).toHaveBeenCalledTimes(2);
    expect(m.executar.mock.calls[1][1]).toMatchObject({ origem: 'chamado', idOcorrencia: 500 });
    expect(m.notas()).toHaveLength(2);
    expect(m.notas()[1]).toMatch(/^Reverificado às 12:05: Facial Entrada continua offline\./);
    expect(m.notas()[1]).toContain('Este chamado fecha sozinho quando o aparelho voltar.');
  });

  it('reverificação: chamado já Solucionado → nada', async () => {
    const m = montar({ statusOcorrencia: 'Solucionado' });
    await m.servico.aoAbrir(aberto());
    jest.advanceTimersByTime(REVERIFICAR_EM_MS);
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    expect(m.executar).toHaveBeenCalledTimes(1);
    expect(m.notas()).toHaveLength(1);
  });

  it('aoResolver marca resolveu=1 e não toca em ocorrencias', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto(500));
    const marcar = jest.spyOn(m.diagnostico, 'marcarResolvidaPorChamado');
    await m.servico.aoResolver({ evento: 'resolvido', idsOcorrencia: [500], categoria: 'Dispositivos', device });
    expect(marcar).toHaveBeenCalledWith([500], 3);
    expect(m.linhas[0].resolveu).toBe(1);
    for (const f of ['update', 'updateMany', 'create', 'delete']) expect(m.prisma.ocorrencias[f]).not.toHaveBeenCalled();
    expect(m.ocorrencias.createMessageDoSistema).toHaveBeenCalledTimes(1); // só a nota do aoAbrir
  });

  it('teto de 6/h por condomínio: o 7º chamado da hora não roda a ficha', async () => {
    const m = montar();
    for (let i = 0; i < 7; i++) await m.servico.aoAbrir(aberto(600 + i));
    expect(m.executar).toHaveBeenCalledTimes(6);
    expect(m.servico.estado.incrementarSeAbaixo).toHaveBeenCalledWith(expect.stringMatching(/^diag:chamado:hora:3:/), 6, 3600_000);
  });

  it('categoria fora do registro → nada', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto(500, { categoria: 'Manutenção' } as any));
    expect(m.executar).not.toHaveBeenCalled();
    expect(m.ocorrencias.createMessageDoSistema).not.toHaveBeenCalled();
  });

  it('sem síndico (422) → warn e segue (nunca lança)', async () => {
    const m = montar();
    const warn = jest.spyOn(Logger.prototype, 'warn');
    m.ocorrencias.createMessageDoSistema.mockRejectedValue(new UnprocessableEntityException('sem síndico'));
    await expect(m.servico.aoAbrir(aberto())).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('aoAbrir e aoResolver nunca lançam', async () => {
    const m = montar();
    jest.spyOn(m.diagnostico, 'executar').mockRejectedValue(new Error('banco caiu'));
    jest.spyOn(m.diagnostico, 'marcarResolvidaPorChamado').mockRejectedValue(new Error('banco caiu'));
    await expect(m.servico.aoAbrir(aberto())).resolves.toBeUndefined();
    await expect(m.servico.aoResolver({ evento: 'resolvido', idsOcorrencia: [1], categoria: 'Dispositivos', device })).resolves.toBeUndefined();
  });

  it('onModuleDestroy cancela a reverificação pendente', async () => {
    const m = montar();
    await m.servico.aoAbrir(aberto());
    m.servico.onModuleDestroy();
    jest.advanceTimersByTime(REVERIFICAR_EM_MS);
    for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
    expect(m.executar).toHaveBeenCalledTimes(1);
  });

  it('DiagnosticoModule registra o serviço e importa o OcorrenciasModule (R15)', () => {
    expect(Reflect.getMetadata('providers', DiagnosticoModule)).toContain(ChamadosDiagnosticoService);
    expect(Reflect.getMetadata('imports', DiagnosticoModule)).toContain(OcorrenciasModule);
  });
});

describe('notaDoDiagnostico', () => {
  const quando = AGORA;
  const execucao = (extra: Partial<Execucao> = {}): Execucao => ({
    id: 'a'.repeat(32), ficha: 'aparelhos', rotulo: 'Facial Entrada', duracaoMs: 1, correcoes: [],
    verificacoes: [
      { codigo: 'agente', titulo: 'Agente local', estado: 'ok', texto: 'O agente está online em 10.0.0.5.' },
      { codigo: 'ultimo_erro:12', titulo: 'Facial Entrada: último erro', estado: 'problema', texto: 'Facial Entrada registrou um erro.', detalhe: 'ECONNREFUSED 192.168.0.50:80' },
      { codigo: 'online:13', titulo: 'Outro: comunicação', estado: 'nao_se_aplica', texto: 'Outro está desativado no cadastro.' },
    ],
    achados: ['Facial Entrada registrou um erro.'],
    ...extra,
  });

  it('nota sem detalhe técnico e sem a palavra "agente"', () => {
    const nota = notaDoDiagnostico(execucao(), [{ titulo: 'Atualizar o agente', texto: 'Não consegui: erro 500 do agente em 10.0.0.5' }], quando);
    expect(nota).not.toMatch(/agente/i);
    expect(nota).not.toContain('ECONNREFUSED');
    expect(nota).not.toMatch(/\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}/);
    expect(nota).not.toContain('desativado'); // nao_se_aplica fica de fora
    expect(nota).toContain('computador da portaria');
  });

  it('até 7 linhas de verificação, problemas primeiro', () => {
    const vs = Array.from({ length: 10 }, (_, i) => ({ codigo: `v${i}`, titulo: `V${i}`, estado: i === 9 ? 'problema' : 'ok', texto: 't' } as const));
    const nota = notaDoDiagnostico(execucao({ verificacoes: vs as any }), [], quando);
    const linhas = nota.split('\n').filter((l) => /^[✓✗?] /.test(l));
    expect(linhas).toHaveLength(7);
    expect(linhas[0]).toBe('✗ V9: t');
  });

  it('corte em 2.000 caracteres mantendo o aviso de que o chamado fecha sozinho', () => {
    const longo = 'x'.repeat(900);
    const nota = notaDoDiagnostico(execucao({
      verificacoes: Array.from({ length: 5 }, (_, i) => ({ codigo: `v${i}`, titulo: `V${i}`, estado: 'problema', texto: longo })) as any,
    }), [], quando);
    expect(nota.length).toBeLessThanOrEqual(2000);
    expect(nota.endsWith('Este chamado fecha sozinho quando o aparelho voltar.')).toBe(true);
  });

  it('reverificação: online → "está online"; agente fora → computador da portaria', () => {
    const ok = notaDaReverificacao(
      execucao({ verificacoes: [{ codigo: 'online:12', titulo: 'c', estado: 'ok', texto: 't' }], achados: [] }), { id: 12, nome: 'Facial Entrada' }, quando,
    );
    expect(ok).toMatch(/^Reverificado às 12:00: Facial Entrada está online\./);
    const fora = notaDaReverificacao(
      execucao({ verificacoes: [{ codigo: 'agente', titulo: 'c', estado: 'problema', texto: 't' }], achados: ['O computador da portaria parece desligado ou sem internet; confira.'] }),
      { id: 12, nome: 'Facial Entrada' }, quando,
    );
    expect(fora).toContain('o computador da portaria não está respondendo');
    expect(fora).not.toMatch(/agente/i);
  });
});
