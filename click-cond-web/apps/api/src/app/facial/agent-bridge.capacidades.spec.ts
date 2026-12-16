import { AgentBridgeService } from './agent-bridge.service';

/**
 * As três capacidades declaradas no poll (credencial_facial, suporte, tela) seguem o mesmo padrão na ponte:
 * desconhecido sem poll, o último valor vale, uma escrita por condomínio e valor a cada minuto (a troca de
 * valor grava na hora) e leitura que falha vira null.
 */
describe('AgentBridgeService — capacidades do agente', () => {
  const casos = [
    ['credencial', (b: AgentBridgeService) => b.marcarCapacidadeCredencial.bind(b), (b: AgentBridgeService) => b.agenteFalaCredencial.bind(b)],
    ['suporte', (b: AgentBridgeService) => b.marcarCapacidadeSuporte.bind(b), (b: AgentBridgeService) => b.agenteFalaSuporte.bind(b)],
    ['tela', (b: AgentBridgeService) => b.marcarCapacidadeTela.bind(b), (b: AgentBridgeService) => b.agenteFalaTela.bind(b)],
  ] as const;

  it.each(casos)('%s: null sem poll; último valor vale; repetição no mesmo minuto não regrava', async (_nome, marcarDe, lerDe) => {
    const b = new AgentBridgeService();
    const marcar = marcarDe(b);
    const ler = lerDe(b);
    const definir = jest.spyOn((b as any).estado, 'definir');
    expect(await ler(7)).toBeNull();
    await marcar(7, true);
    await marcar(7, true);
    expect(definir).toHaveBeenCalledTimes(1);
    expect(await ler(7)).toBe(true);
    await marcar(7, false); // troca de valor grava na hora
    expect(definir).toHaveBeenCalledTimes(2);
    expect(await ler(7)).toBe(false);
    expect(await ler(8)).toBeNull();
    jest.spyOn((b as any).estado, 'obter').mockRejectedValueOnce(new Error('banco fora'));
    expect(await ler(7)).toBeNull();
  });

  it('as três ficam em chaves separadas', async () => {
    const b = new AgentBridgeService();
    await b.marcarCapacidadeTela(7, true);
    expect(await b.agenteFalaSuporte(7)).toBeNull();
    expect(await b.agenteFalaCredencial(7)).toBeNull();
    expect(await b.agenteFalaTela(7)).toBe(true);
  });
});
