import { criarBancoFalso } from './guarita-banco-falso.testutil';
import { GuaritaEventosService } from './guarita-eventos.service';
import { GuaritaAgenteService } from './guarita-agente.service';
import { GuaritaOperacoesService } from './guarita-operacoes.service';
import { GuaritaCapturaService } from './guarita-captura.service';

/**
 * Decisões do dono (11/12, prof-5 N6):
 *  (a) TAG/cartão cadastrado pelo código digitado (não lido no aparelho) → alerta ao plantão e ao console;
 *  (b) o mesmo serial abrindo em dois receptores diferentes em menos de 30 s → alerta "possível clone".
 * Nenhum texto de alerta leva dado pessoal (nome, placa, unidade).
 */
const hex = (s: string) => s.replace(/\s+/g, '').toUpperCase();
function evt(o: { tipo?: number; rf?: string; hora?: string; receptor?: string; f1?: string } = {}) {
  const tipo = o.tipo ?? 0;
  const rf = o.rf ?? '1A2B3C4';
  return hex(`${tipo.toString(16)}${rf[0]} ${rf.slice(1)} ${o.hora ?? '14 35 07 15 11 26'} ${o.receptor ?? '11'} 03 08 01 10 ${o.f1 ?? '00'}`);
}
const lote = (frames: string[], origem = 'ao_vivo') => ({
  eventos: frames.map((frame_hex) => ({ frame_hex, origem, recebido_em: '2026-11-15T17:35:10Z' })),
  relogio_delta_s: 0,
});
const OCORRIDO = Date.parse('2026-11-15T17:35:07Z');
const PESSOAIS = /Ana|Souza|ABC1D23|308/;

function montarEventos() {
  const db = criarBancoFalso();
  db.semear('condominios', [{ id: 7, nome: 'Residencial Sete', central_contratada: 0 }]);
  db.semear('facial_Devices', [
    { id: 10, id_condominio: 7, nome: 'Guarita Garagem', tipo: 'guarita', fabricante: 'linear', ativo: 1 },
    { id: 11, id_condominio: 7, nome: 'Guarita Social', tipo: 'guarita', fabricante: 'linear', ativo: 1 },
  ]);
  db.semear('moradores', [{ id: 50, id_condominio: 7, nome: 'Ana Souza', bloco: 'B', apartamento: '308', id_user: 500 }]);
  db.semear('tags', [
    { id: 1, id_condominio: 7, codigo: 'G1-1A2B3C4', id_device: 10, guarita_tipo: 1, guarita_serial: '1A2B3C4', guarita_estado: 'ativo' },
  ]);
  db.semear('veiculos', [{ id: 70, id_condominio: 7, id_morador: 50, placa: 'ABC1D23', id_tag: 1, ativo: 1 }]);
  const plantao = { avisar: jest.fn(async () => ({ avisados: 1 })) };
  const realtime = { emitirPortaria: jest.fn(), emitirCentral: jest.fn() };
  const eventos = new GuaritaEventosService(db as any, realtime as any, plantao as any);
  eventos.agora = () => OCORRIDO + 3_000;
  const agente = new GuaritaAgenteService(db as any, {} as any, undefined, undefined, eventos);
  const g10 = { id: 10, id_condominio: 7, nome: 'Guarita Garagem' };
  const g11 = { id: 11, id_condominio: 7, nome: 'Guarita Social' };
  return { db, eventos, agente, plantao, realtime, g10, g11 };
}
const clones = (db: any) => db.linhas('guarita_Alertas').filter((a: any) => a.tipo === 'possivel_clone');

describe('N6b — possível clone', () => {
  it('mesmo serial em dois receptores do mesmo Guarita em 10 s → alerta no console e no plantão, sem dado pessoal', async () => {
    const m = montarEventos();
    await m.agente.registrarEventos(m.g10, lote([evt({ receptor: '11' })]));
    await m.agente.registrarEventos(m.g10, lote([evt({ receptor: '12', hora: '14 35 17 15 11 26' })]));
    await m.eventos.ociosos();
    const [a] = clones(m.db);
    expect(a).toBeDefined();
    expect(a.descricao).toMatch(/Possível clone/);
    expect(a.descricao).toMatch(/receptor 2.*receptor 3/); // CAN = nibble + 1
    expect(a.descricao).not.toMatch(PESSOAIS);
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(7, 'alerta:novo', expect.objectContaining({ tipo: 'possivel_clone' }));
    expect(m.plantao.avisar).toHaveBeenCalledWith(
      expect.objectContaining({ idCondominio: 7, titulo: expect.stringMatching(/clone/i), corpo: a.descricao, origem: { tipo: 'guarita_alerta', id: a.id } }),
    );
    expect((m.plantao.avisar.mock.calls[0] as any[])[0].alarme).toBeUndefined();
  });

  it('mesmo serial em dois Guaritas do condomínio em 10 s → alerta', async () => {
    const m = montarEventos();
    await m.agente.registrarEventos(m.g10, lote([evt()]));
    await m.agente.registrarEventos(m.g11, lote([evt({ hora: '14 35 17 15 11 26' })]));
    await m.eventos.ociosos();
    expect(clones(m.db)).toHaveLength(1);
    expect(clones(m.db)[0].descricao).toContain('Guarita Social');
  });

  it('não alerta: mesmo receptor, 30 s ou mais, abertura negada, evento recuperado', async () => {
    const casos: Array<[string, string[], string[], string?]> = [
      ['mesmo receptor', [evt()], [evt({ hora: '14 35 17 15 11 26' })]],
      ['30 s depois', [evt({ receptor: '11' })], [evt({ receptor: '12', hora: '14 35 37 15 11 26' })]],
      ['negado', [evt({ receptor: '11' })], [evt({ receptor: '12', hora: '14 35 17 15 11 26', f1: 'AA' })]],
      ['recuperação', [evt({ receptor: '11' })], [evt({ receptor: '12', hora: '14 35 17 15 11 26' })], 'recuperacao'],
    ];
    for (const [nome, l1, l2, origem] of casos) {
      const m = montarEventos();
      await m.agente.registrarEventos(m.g10, lote(l1));
      await m.agente.registrarEventos(m.g10, lote(l2, origem));
      await m.eventos.ociosos();
      expect([nome, clones(m.db).length]).toEqual([nome, 0]);
    }
  });

  it('vários disparos seguidos do mesmo serial: um alerta só (10 min)', async () => {
    const m = montarEventos();
    await m.agente.registrarEventos(m.g10, lote([evt({ receptor: '11' })]));
    await m.agente.registrarEventos(m.g10, lote([evt({ receptor: '12', hora: '14 35 12 15 11 26' })]));
    await m.agente.registrarEventos(m.g10, lote([evt({ receptor: '11', hora: '14 35 17 15 11 26' })]));
    await m.eventos.ociosos();
    expect(clones(m.db)).toHaveLength(1);
  });
});

describe('N6a — TAG/cartão cadastrado pelo código digitado', () => {
  function montarConsole() {
    const db = criarBancoFalso();
    db.semear('facial_Devices', [{ id: 10, id_condominio: 7, nome: 'Guarita', tipo: 'guarita', fabricante: 'linear', ativo: 1 }]);
    db.semear('guarita_Backups', [{ id_condominio: 7, id_device: 10, motivo: 'importacao', total: 0, dados: '[]' }]);
    db.semear('apartamentos', [{ id: 1, id_condominio: 7, bloco: 'B', apto: '308' }]);
    db.semear('moradores', [{ id: 50, id_condominio: 7, nome: 'Ana Souza', bloco: 'B', apartamento: '308', id_user: 500, ativo: 1 }]);
    db.semear('veiculos', [
      { id: 70, id_condominio: 7, id_morador: 50, placa: 'ABC1D23', cor: 'Prata', marca_modelo: 'Fiat Uno', id_tag: null, ativo: 1 },
    ]);
    const plantao = { avisar: jest.fn(async () => ({ avisados: 1 })) };
    const operacoes = new GuaritaOperacoesService(db as any, plantao as any);
    const agente = new GuaritaAgenteService(db as any, {} as any);
    const captura = new GuaritaCapturaService(db as any, agente, operacoes);
    return { db, plantao, operacoes, captura };
  }
  const digitadas = (db: any) => db.linhas('guarita_Alertas').filter((a: any) => a.tipo === 'tag_digitada');

  it('cadastro pelo código impresso no console → alerta na lista do console e aviso ao plantão', async () => {
    const m = montarConsole();
    const r: any = await m.captura.cadastrarDigitado(7, 10, { id_veiculo: 70, tipo: 3, codigo_impresso: '015 02158' }, 'Porteiro Zé');
    const [a] = digitadas(m.db);
    expect(a).toMatchObject({ id_condominio: 7, id_device: 10 });
    expect(a.descricao).toMatch(/Cartão cadastrado no Guarita pelo código digitado/);
    expect(a.descricao).not.toMatch(PESSOAIS);
    expect(a.descricao).not.toContain('Zé');
    expect(JSON.parse(a.dados)).toMatchObject({ id_tag: r.id_tag, receptor_tipo: 3 });
    expect(m.plantao.avisar).toHaveBeenCalledWith(
      expect.objectContaining({ idCondominio: 7, chave: `guarita:tag_digitada:tag:${r.id_tag}`, corpo: a.descricao }),
    );
  });

  it('aprovação de tag vinculada no app (código digitado) → mesmo alerta', async () => {
    const m = montarConsole();
    m.db.semear('tags', [{ id: 5, id_condominio: 7, codigo: '015 02158', tipo: 'tag', ativo: 1, id_device: 10, guarita_estado: 'aguardando_aprovacao' }]);
    m.db.linhas('veiculos')[0].id_tag = 5;
    await m.operacoes.aprovar(7, 10, 5, { tipo: 6, codigo_impresso: '015 02158' }, 'Porteiro Zé');
    const [a] = digitadas(m.db);
    expect(a.descricao).toMatch(/TAG passivo cadastrado/);
    expect(a.descricao).not.toMatch(PESSOAIS);
    expect(m.plantao.avisar).toHaveBeenCalledTimes(1);
  });

  it('cadastro recusado (código inválido) não alerta', async () => {
    const m = montarConsole();
    await expect(m.captura.cadastrarDigitado(7, 10, { id_veiculo: 70, tipo: 3, codigo_impresso: '123' }, 'Zé')).rejects.toBeDefined();
    expect(digitadas(m.db)).toHaveLength(0);
    expect(m.plantao.avisar).not.toHaveBeenCalled();
  });
});
