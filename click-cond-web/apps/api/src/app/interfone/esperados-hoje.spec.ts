import { esperadosHoje, esperadosHojeParaConferir } from './esperados-hoje';
import { criarBancoFalso } from './banco-falso.spec';
import { TOLERANCIA_JANELA_MS } from '../common/janela-visita';

/**
 * `esperadosHoje` alimenta o contexto do operador da central: nome, horário e tipo — nunca o
 * documento. O documento só existe em `esperadosHojeParaConferir`, que a portaria virtual usa por
 * dentro para conferir o que o visitante disse (a resposta à IA continua sem ele).
 */

// 2026-11-27 14:05 em Brasília (sexta).
const AGORA = Date.UTC(2026, 10, 27, 17, 5, 0);
const HOJE_UTC = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 27, h, m));

function banco() {
  return criarBancoFalso({
    pessoas: [{ id: 1, id_condominio: 1, nome: 'Rodrigo Visitante', doc_identificacao: '529.982.247-25' }],
    visitas: [{ id: 1, id_pessoa: 1, id_condominio: 1, id_apartamento: 100, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: HOJE_UTC(18, 30), data_hora_termino: HOJE_UTC(22), codigo_acesso: '451233' }],
    visitantes: [
      { id: 1, nome: 'Paula Legado', doc_identificacao: 'mg-12.345.678', id_apartamento: 100, id_condominio: 1, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: HOJE_UTC(13), data_hora_termino: HOJE_UTC(23), codigo_acesso: ' 771-100 ' },
      // Revisão 14/12: código com letras (cadastro antigo) nunca vira PIN de 6 dígitos tirando as letras.
      { id: 2, nome: 'Sem Documento', doc_identificacao: null, id_apartamento: 100, id_condominio: 1, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: HOJE_UTC(14), data_hora_termino: HOJE_UTC(23), codigo_acesso: 'AB1234CD56' },
    ],
    deliveryAtendimentos: [{ id: 1, id_condominio: 1, id_apartamento: 100, estabelecimento: 'iFood', status: 'AGENDADA', previsao_em: HOJE_UTC(17, 30), created_at: HOJE_UTC(16) }],
  });
}

describe('esperados de hoje', () => {
  it('esperadosHoje (central): só nome, horário e tipo — o payload não muda e nunca leva documento', async () => {
    const b = banco();
    const lista = await esperadosHoje(b.prisma, 100, AGORA);
    expect(lista).toEqual([
      { nome: 'Paula Legado', horario: '10:00', tipo: 'convite' },
      { nome: 'Sem Documento', horario: '11:00', tipo: 'convite' },
      { nome: 'iFood', horario: '14:30', tipo: 'entrega' },
      { nome: 'Rodrigo Visitante', horario: '15:30', tipo: 'convite' },
    ]);
    const texto = JSON.stringify(lista);
    for (const dado of ['529', '52998224725', 'MG12345678', 'mg-12', 'documento', 'doc', '451233', '771', 'pin']) expect(texto).not.toContain(dado);
    // A consulta da central nem pede o documento ao banco.
    expect(JSON.stringify(b.prisma.visitas.findMany.mock.calls)).not.toContain('doc_identificacao');
    expect(JSON.stringify(b.prisma.visitantes.findMany.mock.calls)).not.toContain('doc_identificacao');
    // 14/12 (PIN do convite): nem o PIN.
    expect(JSON.stringify(b.prisma.visitas.findMany.mock.calls)).not.toContain('codigo_acesso');
  });

  it('esperadosHojeParaConferir (só a portaria virtual, por dentro): convites com o documento normalizado', async () => {
    const lista = await esperadosHojeParaConferir(banco().prisma, 100, AGORA);
    expect(lista).toEqual([
      // 14/12 (PIN do convite): o PIN só em dígitos, só aqui dentro.
      // Revisão 14/12: id_visita só da Visita (o cadastro antigo de Visitantes não tem; a foto não vai por ele).
      { nome: 'Paula Legado', horario: '10:00', tipo: 'convite', documento: 'MG12345678', no_horario: true, antes_do_inicio: false, pin: '771100', id_visita: null },
      { nome: 'Sem Documento', horario: '11:00', tipo: 'convite', documento: null, no_horario: true, antes_do_inicio: false, pin: null, id_visita: null },
      { nome: 'iFood', horario: '14:30', tipo: 'entrega', documento: null, no_horario: true, antes_do_inicio: false, pin: null, id_visita: null },
      // Começa 15:30 e agora são 14:05: convite de hoje, ainda fora do horário.
      { nome: 'Rodrigo Visitante', horario: '15:30', tipo: 'convite', documento: '52998224725', no_horario: false, antes_do_inicio: true, pin: '451233', id_visita: 1 },
    ]);
  });

  it('bancada 29/11 (chamada 52): convite das 16:57 às 29/12 15:57 — às 16:01 fora do horário; às 17:00 no horário; depois do término, fora', async () => {
    const b = criarBancoFalso({
      pessoas: [{ id: 2000002, id_condominio: 1, nome: 'Vinícius V.', doc_identificacao: '52998224725' }],
      visitas: [{ id: 1000077, id_pessoa: 2000002, id_condominio: 1, id_apartamento: 106, bloqueado: 0, liberado: 1, data_saida: null, data_hora_inicio: new Date(Date.UTC(2026, 10, 29, 19, 57)), data_hora_termino: new Date(Date.UTC(2026, 11, 29, 18, 57)) }],
      visitantes: [],
      deliveryAtendimentos: [],
    });
    const noHorario = async (t: number) => (await esperadosHojeParaConferir(b.prisma, 106, t)).map((e) => e.no_horario);
    expect(await noHorario(Date.UTC(2026, 10, 29, 19, 1))).toEqual([false]);
    expect(await noHorario(Date.UTC(2026, 10, 29, 20, 0))).toEqual([true]);
    // Depois do término, a mesma tolerância do portão (TOLERANCIA_JANELA_MS): enquanto o PIN abre, é convite.
    const termino = Date.UTC(2026, 11, 29, 18, 57);
    expect(await noHorario(termino + TOLERANCIA_JANELA_MS)).toEqual([true]);
    expect(await noHorario(termino + TOLERANCIA_JANELA_MS + 1000)).toEqual([false]);
    expect(await noHorario(Date.UTC(2026, 11, 29, 19, 30))).toEqual([false]);
    // Antes do início não há tolerância (o leitor só abre a partir do início exato).
    expect(await noHorario(Date.UTC(2026, 10, 29, 19, 57) - 1000)).toEqual([false]);
    // Rodada 2 (revisão M2): fora do horário ANTES do início ≠ depois do término.
    const antes = async (t: number) => (await esperadosHojeParaConferir(b.prisma, 106, t)).map((e) => e.antes_do_inicio);
    expect(await antes(Date.UTC(2026, 10, 29, 19, 1))).toEqual([true]);
    expect(await antes(Date.UTC(2026, 10, 29, 20, 0))).toEqual([false]);
    expect(await antes(termino + TOLERANCIA_JANELA_MS + 1000)).toEqual([false]);
  });

  it('esperadosHoje (central) não leva no_horario', async () => {
    const lista = await esperadosHoje(banco().prisma, 100, AGORA);
    expect(JSON.stringify(lista)).not.toContain('no_horario');
  });
  // Onda DADOS item 4: a visita longa que entrou e saiu hoje (liberada, término futuro, mesmo PIN)
  // continua esperada — ela volta. A que saiu e terminou não.
  it('visita liberada com término futuro conta mesmo com data_saida; terminada não', async () => {
    const b = criarBancoFalso({
      pessoas: [
        { id: 1, id_condominio: 1, nome: 'Pedreiro Longo', doc_identificacao: null },
        { id: 2, id_condominio: 1, nome: 'Visita Encerrada', doc_identificacao: null },
      ],
      visitas: [
        { id: 1, id_pessoa: 1, id_condominio: 1, id_apartamento: 100, bloqueado: 0, liberado: 1, data_saida: HOJE_UTC(12), data_hora_inicio: HOJE_UTC(10), data_hora_termino: new Date(AGORA + 3 * 86400000) },
        { id: 2, id_pessoa: 2, id_condominio: 1, id_apartamento: 100, bloqueado: 0, liberado: 1, data_saida: HOJE_UTC(12), data_hora_inicio: HOJE_UTC(10), data_hora_termino: HOJE_UTC(13) },
      ],
      visitantes: [],
      deliveryAtendimentos: [],
    });
    const nomes = (await esperadosHoje(b.prisma, 100, AGORA)).map((e) => e.nome);
    expect(nomes).toEqual(['Pedreiro Longo']);
  });
});
