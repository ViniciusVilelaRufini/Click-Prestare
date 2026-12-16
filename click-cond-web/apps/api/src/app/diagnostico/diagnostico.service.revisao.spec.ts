import { Logger } from '@nestjs/common';
import { DiagnosticoService } from './diagnostico.service';
import { ContextoFicha, Ficha, QuemAge } from './diagnostico.tipos';
import { RETENCAO_SUPORTE_DIAS } from '../common/retencao-suporte';

const AGORA = new Date('2026-12-16T12:00:00.000Z');
const porteiro: QuemAge = { tipo: 'porteiro', id: 5, nome: 'Zé' };
const ctx = (quem: QuemAge = porteiro): ContextoFicha => ({ idCondominio: 1, quem, idConversa: 77 });

function montar(ficha: Partial<Ficha> & Pick<Ficha, 'conferir'>) {
  const tabela = {
    create: jest.fn(async ({ data }: any) => data),
    updateMany: jest.fn(async () => ({ count: 1 })),
    deleteMany: jest.fn(async () => ({ count: 4 })),
  };
  const servico = new DiagnosticoService({ diagnostico_Execucoes: tabela } as any, { registrar: jest.fn() } as any);
  servico.registrar({ id: 'pessoa', alvos: ['prestador', 'morador'], ...ficha } as Ficha);
  return { servico, tabela };
}

describe('DiagnosticoService (revisão final)', () => {
  beforeAll(() => Logger.overrideLogger(false));
  beforeEach(() => jest.useFakeTimers({ now: AGORA }));
  afterEach(() => jest.useRealTimers());

  it('grava em verificacoes só {codigo, titulo, estado, texto}; o detalhe fica só na execução devolvida', async () => {
    const { servico, tabela } = montar({
      conferir: async () => ({
        rotulo: 'Facial',
        verificacoes: [
          { codigo: 'ultimo_erro:1', titulo: 'Entrada: último erro', estado: 'problema', texto: 'Entrada registrou um erro.', detalhe: 'ECONNREFUSED 10.0.0.5:80' },
          { codigo: 'ok1', titulo: 'Online', estado: 'ok', texto: 'Online.' },
        ],
        achados: [],
        correcoes: [],
      }),
    });
    const ex = await servico.executar('pessoa', ctx(), { tipo: 'morador', id: 3 });
    const gravadas = JSON.parse(tabela.create.mock.calls[0][0].data.verificacoes);
    expect(gravadas).toEqual([
      { codigo: 'ultimo_erro:1', titulo: 'Entrada: último erro', estado: 'problema', texto: 'Entrada registrou um erro.' },
      { codigo: 'ok1', titulo: 'Online', estado: 'ok', texto: 'Online.' },
    ]);
    expect(tabela.create.mock.calls[0][0].data.verificacoes).not.toContain('ECONNREFUSED');
    // A execução devolvida (que vai para a mensagem do chat/CRM) mantém o detalhe.
    expect(ex.verificacoes[0].detalhe).toBe('ECONNREFUSED 10.0.0.5:80');
  });

  it('correção guia herda soSindico do roteiro do catálogo (prestador com foto ruim → só síndico)', async () => {
    const { servico } = montar({
      conferir: async () => ({
        rotulo: 'Paulo',
        verificacoes: [{ codigo: 'foto', titulo: 'Foto', estado: 'problema', texto: 'Foto ruim.' }],
        achados: [],
        correcoes: [
          { codigo: 'foto_no_balcao', titulo: 'Tirar a foto agora (passo a passo)', autonomia: 'guia', roteiroId: 'cadastrar-foto-facial-funcionario' },
          { codigo: 'nova_visita', titulo: 'Nova visita', autonomia: 'guia', roteiroId: 'nova-visita-visitante' },
          { codigo: 'inexistente', titulo: 'X', autonomia: 'guia', roteiroId: 'nao-existe' },
        ],
      }),
    });
    const ex = await servico.executar('pessoa', ctx(), { tipo: 'prestador', id: 8 });
    expect(ex.correcoes.find((c) => c.codigo === 'foto_no_balcao')!.soSindico).toBe(true);
    expect(ex.correcoes.find((c) => c.codigo === 'nova_visita')!.soSindico).toBe(false);
    expect(ex.correcoes.find((c) => c.codigo === 'inexistente')!.soSindico).toBe(false);
  });

  it('limparAntigas apaga execuções com criada_em anterior ao prazo de retenção das conversas', async () => {
    const { servico, tabela } = montar({ conferir: async () => ({ rotulo: '', verificacoes: [], achados: [], correcoes: [] }) });
    expect(RETENCAO_SUPORTE_DIAS).toBe(180);
    await expect(servico.limparAntigas(AGORA)).resolves.toBe(4);
    const corte: Date = (tabela.deleteMany.mock.calls[0] as any)[0].where.criada_em.lt;
    expect(corte.toISOString()).toBe(new Date(AGORA.getTime() - 180 * 86_400_000).toISOString());
  });

  it('agenda a limpeza com lock e intervalo mínimo de 6 h; onModuleDestroy desarma', async () => {
    const queryRaw = jest.fn(async () => [{ ok: 0 }]);
    const servico = new DiagnosticoService({ diagnostico_Execucoes: {}, $queryRaw: queryRaw } as any, {} as any);
    const timeout = jest.spyOn(global, 'setTimeout');
    const intervalo = jest.spyOn(global, 'setInterval');
    servico.onModuleInit();
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 3 * 60_000);
    expect(intervalo).toHaveBeenCalledWith(expect.any(Function), 3600_000);
    servico.onModuleDestroy();
    expect(jest.getTimerCount()).toBe(0);
  });
});
