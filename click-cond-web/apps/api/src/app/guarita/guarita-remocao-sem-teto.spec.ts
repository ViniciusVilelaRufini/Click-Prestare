import { criarBancoFalso } from './guarita-banco-falso.testutil';
import {
  BACKOFF_REMOCAO_TETO_MS,
  GuaritaOperacoesService,
  intervaloDeRetentativaRemocao,
  MARCA_REMOCAO_NAO_ENFILEIRADA,
} from './guarita-operacoes.service';
import { GuaritaAgenteService } from './guarita-agente.service';
import { GuaritaImportacaoService } from './guarita-importacao.service';
import { codificarDispositivo } from './guarita-frame.util';

/**
 * A7 (auditoria 11/12): a remoção de controle/tag de quem perdeu o acesso não
 * desiste. Depois de 5 falhas: `remocao_falhou`, alerta ao plantão (uma vez
 * por dia, sem dado pessoal) e novas tentativas pelo tick, com backoff até
 * 15 min, sem teto. Remoção que nem entrou na fila: marca + plantão + o tick
 * tenta enfileirar de novo.
 */

const DEV = { id: 10, id_condominio: 7, nome: 'Guarita' };
const MIN = 60_000;
const fr = (unidade: number, bloco: string, rotulo = 'ANA') =>
  codificarDispositivo({ tipo: 3, serialHex: '0F086E', contador: 0, unidade, bloco, rotulo, marca: 6, cor: 10, placa: 'ABC1D23', grupo: 0, receptores: 0xff });

function montar() {
  const db = criarBancoFalso();
  db.semear('facial_Devices', [{ id: 10, id_condominio: 7, nome: 'Guarita', tipo: 'guarita', fabricante: 'linear', ativo: 1 }]);
  db.semear('guarita_Backups', [{ id_condominio: 7, id_device: 10, motivo: 'importacao', total: 0, dados: '[]' }]);
  db.semear('apartamentos', [{ id: 1, id_condominio: 7, bloco: 'B', apto: '308' }]);
  db.semear('moradores', [{ id: 50, id_condominio: 7, nome: 'Ana Souza', bloco: 'B', apartamento: '308', id_user: 500 }]);
  db.semear('tags', [{ id: 1, id_condominio: 7, codigo: 'G3-0F086E', tipo: 'cartao', id_device: 10, guarita_tipo: 3, guarita_serial: '0F086E', guarita_estado: 'ativo', guarita_frame: fr(308, 'B') }]);
  const plantao = { avisar: jest.fn().mockResolvedValue({ avisados: 1 }) };
  const ops = new GuaritaOperacoesService(db as any, plantao as any);
  const imp = new GuaritaImportacaoService(db as any, ops);
  const agente = new GuaritaAgenteService(db as any, {} as any, imp, ops);
  return { db, ops, agente, plantao };
}
const tag = (db: any) => db.linhas('tags').find((t: any) => t.id === 1);
const apagar = (db: any, estado: string) =>
  db.linhas('guarita_Operacoes').filter((o: any) => o.tipo === 'apagar' && o.estado === estado);

/** O agente pega o apagar pendente e ele falha. */
async function falharApagar(m: ReturnType<typeof montar>) {
  for (const o of m.db.linhas('guarita_Operacoes')) if (o.estado === 'enviada' && o.tipo === 'atualizar_receptores') o.estado = 'ok';
  const ap = (await m.agente.buscarOperacoes(DEV as any)).operacoes.find((o: any) => o.tipo === 'apagar');
  expect(ap).toBeDefined();
  await m.agente.registrarResultado(DEV as any, ap!.id, { ok: false, incerto: true });
}

describe('intervaloDeRetentativaRemocao', () => {
  it('cresce 1, 2, 4, 8 min e para no teto de 15 min', () => {
    expect(intervaloDeRetentativaRemocao(0)).toBe(0);
    expect(intervaloDeRetentativaRemocao(1)).toBe(1 * MIN);
    expect(intervaloDeRetentativaRemocao(2)).toBe(2 * MIN);
    expect(intervaloDeRetentativaRemocao(4)).toBe(8 * MIN);
    expect(intervaloDeRetentativaRemocao(5)).toBe(BACKOFF_REMOCAO_TETO_MS);
    expect(intervaloDeRetentativaRemocao(500)).toBe(15 * MIN);
  });
});

describe('A7 — remoção do Guarita sem teto de tentativas', () => {
  it('5 falhas: remocao_falhou + plantão avisado (sem nome); o tick segue tentando com backoff, sem limite', async () => {
    const m = montar();
    await m.ops.enfileirarRemocao(1, 'x');
    for (let i = 0; i < 5; i++) await falharApagar(m);

    expect(tag(m.db).guarita_estado).toBe('remocao_falhou');
    expect(apagar(m.db, 'pendente')).toHaveLength(0);
    expect(m.plantao.avisar).toHaveBeenCalledTimes(1);
    const aviso = m.plantao.avisar.mock.calls[0][0];
    expect(aviso).toMatchObject({ idCondominio: 7, chave: 'guarita:remocao-falhou:1' });
    expect(`${aviso.titulo} ${aviso.corpo}`).not.toMatch(/Ana|Souza|308/);

    // Antes do backoff, nada; depois dele, nova tentativa.
    expect(await m.ops.retentarRemocoesPendentes(new Date())).toBe(0);
    let agora = Date.now() + BACKOFF_REMOCAO_TETO_MS + 1000;
    expect(await m.ops.retentarRemocoesPendentes(new Date(agora))).toBe(1);
    expect(apagar(m.db, 'pendente')).toHaveLength(1);
    // Com o apagar aberto, o tick não duplica.
    expect(await m.ops.retentarRemocoesPendentes(new Date(agora))).toBe(0);

    // Bem além de 5: continua tentando; o plantão não é repetido a cada falha.
    for (let i = 0; i < 6; i++) {
      await falharApagar(m);
      expect(tag(m.db).guarita_estado).toBe('remocao_falhou');
      agora += BACKOFF_REMOCAO_TETO_MS + 1000;
      expect(await m.ops.retentarRemocoesPendentes(new Date(agora + BACKOFF_REMOCAO_TETO_MS))).toBe(1);
    }
    expect(apagar(m.db, 'falhou')).toHaveLength(11);
    expect(m.plantao.avisar).toHaveBeenCalledTimes(1);

    // Quando enfim dá certo, a tag sai.
    for (const o of m.db.linhas('guarita_Operacoes')) if (o.estado === 'enviada' && o.tipo === 'atualizar_receptores') o.estado = 'ok';
    const ap = (await m.agente.buscarOperacoes(DEV as any)).operacoes.find((o: any) => o.tipo === 'apagar');
    await m.agente.registrarResultado(DEV as any, ap!.id, { ok: true, codigo: 0 });
    expect(tag(m.db)).toBeUndefined();
  });

  it('abaixo de 5 falhas o tick também tenta, respeitando o backoff (1 min depois da 1ª)', async () => {
    const m = montar();
    await m.ops.enfileirarRemocao(1, 'x');
    for (const o of m.db.linhas('guarita_Operacoes')) if (o.tipo === 'atualizar_receptores') o.estado = 'ok';
    const ap = (await m.agente.buscarOperacoes(DEV as any)).operacoes.find((o: any) => o.tipo === 'apagar');
    await m.agente.registrarResultado(DEV as any, ap!.id, { ok: false, erro: 'O Guarita não respondeu.' });
    expect(tag(m.db).guarita_estado).toBe('removendo');
    expect(apagar(m.db, 'pendente')).toHaveLength(0);
    expect(await m.ops.retentarRemocoesPendentes(new Date(Date.now() + 30_000))).toBe(0);
    expect(await m.ops.retentarRemocoesPendentes(new Date(Date.now() + MIN + 1000))).toBe(1);
    expect(apagar(m.db, 'pendente')).toHaveLength(1);
    expect(m.plantao.avisar).not.toHaveBeenCalled();
  });

  it('remoção que nem entra na fila: marca na tag + plantão; o tick enfileira de novo e limpa a marca', async () => {
    const m = montar();
    const original = m.ops.enfileirarRemocao.bind(m.ops);
    const quebrada = jest.spyOn(m.ops, 'enfileirarRemocao').mockRejectedValue(new Error('banco fora'));
    expect(await m.ops.enfileirarRemocoes([1], 'Portaria')).toBe(0);
    expect(quebrada).toHaveBeenCalledTimes(2); // tentou de novo na hora
    expect(tag(m.db).guarita_erro).toMatch(new RegExp(`^${MARCA_REMOCAO_NAO_ENFILEIRADA}`));
    expect(m.plantao.avisar).toHaveBeenCalledTimes(1);
    const aviso = m.plantao.avisar.mock.calls[0][0];
    expect(aviso).toMatchObject({ idCondominio: 7, chave: 'guarita:remocao-nao-enfileirada:1' });
    expect(`${aviso.titulo} ${aviso.corpo}`).not.toMatch(/Ana|Souza|308/);

    quebrada.mockImplementation(original);
    expect(await m.ops.retentarRemocoesPendentes(new Date())).toBe(1);
    expect(apagar(m.db, 'pendente')).toHaveLength(1);
    expect(tag(m.db).guarita_estado).toBe('removendo');
    expect(String(tag(m.db).guarita_erro ?? '')).not.toMatch(new RegExp(`^${MARCA_REMOCAO_NAO_ENFILEIRADA}`));
  });

  // Regressões 11/12 (ponto 14): antes de cada nova tentativa o tick reconfere se a tag ainda deve
  // sair — reativada (ativa e no veículo de um morador com unidade), a remoção é cancelada.
  async function comMarca() {
    const m = montar();
    const original = m.ops.enfileirarRemocao.bind(m.ops);
    const quebrada = jest.spyOn(m.ops, 'enfileirarRemocao').mockRejectedValue(new Error('banco fora'));
    await m.ops.enfileirarRemocoes([1], 'Portaria');
    quebrada.mockImplementation(original);
    expect(tag(m.db).guarita_erro).toMatch(new RegExp(`^${MARCA_REMOCAO_NAO_ENFILEIRADA}`));
    return m;
  }

  it('tag reativada depois da marca (ativa, no veículo de morador com unidade): o tick NÃO apaga e limpa a marca', async () => {
    const m = await comMarca();
    tag(m.db).ativo = 1;
    m.db.semear('veiculos', [{ id: 900, id_condominio: 7, id_morador: 50, id_tag: 1, placa: 'ABC1D23' }]);
    expect(await m.ops.retentarRemocoesPendentes(new Date())).toBe(0);
    expect(apagar(m.db, 'pendente')).toHaveLength(0);
    expect(tag(m.db).guarita_estado).toBe('ativo');
    expect(String(tag(m.db).guarita_erro ?? '')).not.toMatch(new RegExp(`^${MARCA_REMOCAO_NAO_ENFILEIRADA}`));
  });

  it('tag inativa (bloqueada) com dono que ainda mora: o tick segue removendo', async () => {
    const m = await comMarca();
    tag(m.db).ativo = 0;
    m.db.semear('veiculos', [{ id: 901, id_condominio: 7, id_morador: 50, id_tag: 1, placa: 'ABC1D23' }]);
    expect(await m.ops.retentarRemocoesPendentes(new Date())).toBe(1);
    expect(apagar(m.db, 'pendente')).toHaveLength(1);
  });

  it('dono sem unidade: o tick segue removendo', async () => {
    const m = await comMarca();
    tag(m.db).ativo = 1;
    m.db.semear('moradores', [{ id: 51, id_condominio: 7, nome: 'Ex Morador', bloco: '', apartamento: '', id_user: null }]);
    m.db.semear('veiculos', [{ id: 902, id_condominio: 7, id_morador: 51, id_tag: 1, placa: 'XYZ9A88' }]);
    expect(await m.ops.retentarRemocoesPendentes(new Date())).toBe(1);
    expect(apagar(m.db, 'pendente')).toHaveLength(1);
  });

  // Regressão 11/12 (I3): tag em remocao_falhou reativada pelo síndico não pode ser apagada pelo tick.
  it('remocao_falhou e a tag foi reativada (ativa, dono com unidade): o tick NÃO apaga', async () => {
    const m = montar();
    await m.ops.enfileirarRemocao(1, 'x');
    for (let i = 0; i < 5; i++) await falharApagar(m);
    expect(tag(m.db).guarita_estado).toBe('remocao_falhou');
    tag(m.db).ativo = 1;
    m.db.semear('veiculos', [{ id: 903, id_condominio: 7, id_morador: 50, id_tag: 1, placa: 'ABC1D23' }]);
    const depois = new Date(Date.now() + BACKOFF_REMOCAO_TETO_MS + 1000);
    expect(await m.ops.retentarRemocoesPendentes(depois)).toBe(0);
    expect(apagar(m.db, 'pendente')).toHaveLength(0);
    // Bloqueada de novo: volta a tentar.
    tag(m.db).ativo = 0;
    expect(await m.ops.retentarRemocoesPendentes(depois)).toBe(1);
  });

  it('falha só na 1ª tentativa de enfileirar: entra na 2ª, sem marca e sem plantão', async () => {
    const m = montar();
    const original = m.ops.enfileirarRemocao.bind(m.ops);
    jest.spyOn(m.ops, 'enfileirarRemocao').mockRejectedValueOnce(new Error('timeout')).mockImplementation(original);
    expect(await m.ops.enfileirarRemocoes([1], 'Portaria')).toBe(1);
    expect(apagar(m.db, 'pendente')).toHaveLength(1);
    expect(m.plantao.avisar).not.toHaveBeenCalled();
  });
});
