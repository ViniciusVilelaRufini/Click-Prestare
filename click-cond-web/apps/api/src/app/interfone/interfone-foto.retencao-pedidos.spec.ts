import { InterfoneFotoService, iniciaisDoNome } from './interfone-foto.service';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * C07/C12 (12/12): a política promete apagar a conversa da portaria virtual em 90 dias, mas o pedido ao
 * morador guardava para sempre o motivo (trecho da conversa, às vezes de saúde), o recado do morador e
 * o nome dito; e o resumo da chamada suspeita ficava copiado em Guarita_Alertas.descricao. Aos 90 dias:
 * motivo, recado, documento e empresa saem; o nome vira iniciais (o registro de quem tentou entrar,
 * quando e o resultado fica); quem respondeu fica (auditoria de quem abriu). O alerta da IA perde o
 * texto da conversa e fica com a frase padrão.
 */
const AGORA = Date.UTC(2026, 11, 12, 12, 0, 0);
const DIA = 86_400_000;

describe('iniciaisDoNome', () => {
  it.each([
    ['Carlos Souza', 'C. S.'],
    ['  maria  de  lourdes da silva ', 'M. L. S.'],
    ['Ana', 'A.'],
    ['João Jr.', 'J. J.'],
    ['', 'Visitante'],
    ['123', 'Visitante'],
  ])('%s → %s', (nome, esperado) => expect(iniciaisDoNome(nome)).toBe(esperado));
});

describe('InterfoneFotoService.tickIa — pedidos e alertas da portaria virtual aos 90 dias', () => {
  const pedido = (id: number, diasAtras: number, extra: Record<string, unknown> = {}) => ({
    id,
    id_chamada: 1,
    id_condominio: 1,
    id_apartamento: 100,
    nome_falado: 'Carlos Souza',
    nome_ouvido: 'Calos Sousa',
    motivo: 'vim trazer remédio para minha mãe',
    mensagem: 'pode subir',
    tipo: 'visita',
    origem: 'ia',
    estado: 'negado',
    respondido_por_id: 7,
    respondido_por_nome: 'Morador Ana',
    documento: '529.982.247-25',
    empresa: 'Fibra Net',
    cadastrar: 1,
    consentimento_prova: '{"versao":"voz-2026-12-12","rosto":"sim","idade":"tenho 30"}',
    anonimizado_em: null,
    created_at: new Date(AGORA - diasAtras * DIA),
    ...extra,
  });
  const alerta = (id: number, tipo: string, diasAtras: number, descricao: string) => ({
    id,
    id_condominio: 1,
    id_device: 3,
    tipo,
    descricao,
    dados: '{"id_chamada":1,"origem":"portaria_virtual"}',
    created_at: new Date(AGORA - diasAtras * DIA),
  });

  function montar() {
    const banco = criarBancoFalso({
      interfone_Chamadas: [],
      interfone_Pedidos: [pedido(1, 91), pedido(2, 200, { motivo: null, mensagem: null, documento: null, empresa: null }), pedido(3, 89)],
      guarita_Alertas: [
        alerta(1, 'ia_suspeita', 91, 'Portaria virtual: Carlos disse que veio cobrar uma dívida do 106 — Portão (Apto 106)'),
        alerta(2, 'ia_urgente', 95, 'Portaria virtual: Maria passando mal no portão — Portão (Apto 12)'),
        alerta(3, 'ia_suspeita', 10, 'Portaria virtual: recente — Portão'),
        alerta(4, 'porta_aberta', 300, 'Porta aberta há 5 min'),
      ],
    });
    const svc = new InterfoneFotoService(banco.prisma);
    svc.agora = () => AGORA;
    return { banco, svc };
  }

  it('pedido com mais de 90 dias: tira motivo, recado, documento e empresa; nome vira iniciais; quem respondeu fica', async () => {
    const { banco, svc } = montar();
    const antes = banco.tabelas['interfone_Pedidos'].map((p: any) => ({ ...p }));
    await svc.tickIa();
    const [p1, p2, p3] = banco.tabelas['interfone_Pedidos'];
    for (const [p, a] of [[p1, antes[0]], [p2, antes[1]]]) {
      expect(p).toEqual({
        ...a,
        nome_falado: 'C. S.',
        nome_ouvido: null,
        motivo: null,
        mensagem: null,
        documento: null,
        empresa: null,
        consentimento_prova: null,
        anonimizado_em: new Date(AGORA),
      });
    }
    expect(p1.respondido_por_nome).toBe('Morador Ana');
    expect(p3).toEqual(antes[2]);
  });

  it('segunda passada não refaz nada', async () => {
    const { banco, svc } = montar();
    await svc.tickIa();
    const update = banco.prisma.interfone_Pedidos.update as jest.Mock;
    const updateMany = banco.prisma.interfone_Pedidos.updateMany as jest.Mock;
    update.mockClear();
    updateMany.mockClear();
    await expect(svc.tickIa()).resolves.toBe(0);
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('alerta da IA com mais de 90 dias perde o texto da conversa e fica com a frase padrão; os outros ficam', async () => {
    const { banco, svc } = montar();
    const antes = banco.tabelas['guarita_Alertas'].map((a: any) => ({ ...a }));
    await svc.tickIa();
    const [a1, a2, a3, a4] = banco.tabelas['guarita_Alertas'];
    expect(a1).toEqual({ ...antes[0], descricao: 'Portaria virtual: atendimento suspeito no portão (detalhes apagados após 90 dias)' });
    expect(a2).toEqual({ ...antes[1], descricao: 'Portaria virtual: emergência relatada no portão (detalhes apagados após 90 dias)' });
    expect(a3).toEqual(antes[2]);
    expect(a4).toEqual(antes[3]);
    await expect(svc.tickIa()).resolves.toBe(0);
  });
});
