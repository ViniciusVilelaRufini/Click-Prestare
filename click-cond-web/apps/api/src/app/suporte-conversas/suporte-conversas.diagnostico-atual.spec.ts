import { DiagnosticoService } from '../diagnostico/diagnostico.service';
import { SuporteConversasService } from './suporte-conversas.service';

const msgDiag = (execId = 'e1') => ({
  id: 1, id_conversa: 42, autor_tipo: 'ia', tipo: 'diagnostico',
  dados: JSON.stringify({ execucao: { id: execId, correcoes: [{ id: `${execId}.reenviar`, codigo: 'reenviar', estado: 'oferecida' }] } }),
});

function montar(linhas: any[]) {
  const execs = { findMany: jest.fn(async ({ where }: any) => linhas.filter((l) => where.id.in.includes(l.id) && l.id_condominio === where.id_condominio)) };
  const prisma: any = {
    suporte_Mensagens: { findMany: jest.fn(async () => [msgDiag(), { id: 2, tipo: 'texto', dados: null }]) },
    suporte_Conversas: { findFirst: jest.fn(async () => ({ id: 42, id_condominio: 3 })) },
    diagnostico_Execucoes: execs,
  };
  const diag = new DiagnosticoService(prisma, {} as any);
  return { servico: new SuporteConversasService(prisma, undefined, diag), prisma, execs };
}

describe('mensagens: estado atual do diagnóstico', () => {
  it('correção aplicada depois aparece aplicada, e resolveu=true aparece', async () => {
    const { servico, prisma } = montar([{
      id: 'e1', id_condominio: 3, resolveu: 1,
      correcoes: JSON.stringify([{ id: 'e1.reenviar', codigo: 'reenviar', estado: 'aplicada', texto: 'Reenviado.' }]),
    }]);
    const [outra, m] = await servico.mensagens(42);
    expect((m.dados as any).execucao.correcoes[0]).toMatchObject({ estado: 'aplicada', texto: 'Reenviado.' });
    expect((m.dados as any).execucao.resolveu).toBe(true);
    expect(outra.dados).toBeNull();
    expect(prisma.suporte_Mensagens.create).toBeUndefined(); // só leitura
  });

  it('resolveu nulo vira null; linha inexistente deixa a mensagem como está', async () => {
    const a = montar([{ id: 'e1', id_condominio: 3, resolveu: null, correcoes: '[]' }]);
    expect(((await a.servico.mensagens(42))[1].dados as any).execucao.resolveu).toBeNull();
    const b = montar([]);
    expect(((await b.servico.mensagens(42))[1].dados as any).execucao.resolveu).toBeUndefined();
  });

  it('execução de outro condomínio não é usada', async () => {
    const { servico, execs } = montar([{
      id: 'e1', id_condominio: 99, resolveu: 1, correcoes: JSON.stringify([{ id: 'e1.reenviar', codigo: 'reenviar', estado: 'aplicada' }]),
    }]);
    const [, m] = await servico.mensagens(42);
    expect(execs.findMany.mock.calls[0][0].where).toMatchObject({ id_condominio: 3 });
    expect((m.dados as any).execucao.correcoes[0].estado).toBe('oferecida');
  });
});
