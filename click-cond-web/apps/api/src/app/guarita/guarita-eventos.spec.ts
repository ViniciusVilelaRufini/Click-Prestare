import { operadorComFake } from '../auth/testing/operador-com.fake';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { criarBancoFalso } from './guarita-banco-falso.testutil';
import { GuaritaEventosService } from './guarita-eventos.service';
import { GuaritaAgenteService } from './guarita-agente.service';
import { GuaritaController } from './guarita.controller';
import { GuaritaImportacaoService } from './guarita-importacao.service';
import { GuaritaOperacoesService } from './guarita-operacoes.service';
import { FacialService } from '../facial/facial.service';
import { FacialDeviceClientService } from '../facial/facial-device-client.service';
import { AgentBridgeService } from '../facial/agent-bridge.service';

/**
 * Eventos do Guarita: deduplicação pelo índice único (mesmo lote duas vezes,
 * ao vivo + recuperação), data corrigida pela diferença do relógio, histórico
 * em Acessos_Facial e alertas para a portaria — e NUNCA abertura.
 */

const hex = (s: string) => s.replace(/\s+/g, '').toUpperCase();
const OPERADOR: any = { sub: 1, nome: 'Porteiro Zé', id_condominio: 7 };

/** Evento: tipo, serial (RF 7 dígitos), hora BCD, receptor, unidade, bloco, flags. */
function evt(o: { tipo?: number; rf?: string; hora?: string; receptor?: string; unid?: string; bloco?: string; f0?: string; f1?: string } = {}) {
  const tipo = o.tipo ?? 0;
  const rf = o.rf ?? '1A2B3C4';
  return hex(
    `${tipo.toString(16)}${rf[0]} ${rf.slice(1)} ${o.hora ?? '14 35 07 15 11 26'} ${o.receptor ?? '11'} ${o.unid ?? '03 08'} ${o.bloco ?? '01'} ${o.f0 ?? '10'} ${o.f1 ?? '00'}`,
  );
}

function montar() {
  const db = criarBancoFalso();
  db.semear('facial_Devices', [{ id: 10, id_condominio: 7, nome: 'Guarita Garagem', tipo: 'guarita', fabricante: 'linear', ativo: 1 }]);
  db.semear('moradores', [{ id: 50, id_condominio: 7, nome: 'Ana Souza', bloco: 'B', apartamento: '308', id_user: 500 }]);
  db.semear('tags', [
    { id: 1, id_condominio: 7, codigo: 'G1-1A2B3C4', id_device: 10, guarita_tipo: 1, guarita_serial: '1A2B3C4', guarita_estado: 'ativo' },
  ]);
  db.semear('veiculos', [{ id: 70, id_condominio: 7, id_morador: 50, placa: 'ABC1D23', id_tag: 1, ativo: 1 }]);
  const eventos = new GuaritaEventosService(db as any);
  const agente = new GuaritaAgenteService(db as any, {} as any, undefined, undefined, eventos);
  const ctrl = new GuaritaController(new GuaritaImportacaoService(db as any), new GuaritaOperacoesService(db as any), eventos, {} as any, {} as any, operadorComFake() as any);
  const device = { id: 10, id_condominio: 7, nome: 'Guarita Garagem' };
  return { db, eventos, agente, ctrl, device };
}

const lote = (frames: string[], delta = 0, origem = 'ao_vivo') => ({
  eventos: frames.map((frame_hex) => ({ frame_hex, origem, recebido_em: '2026-11-15T17:35:10Z' })),
  relogio_delta_s: delta,
});

describe('Guarita — eventos', () => {
  it('mesmo lote duas vezes → um registro só (e as duas instâncias juntas também)', async () => {
    const { db, agente, eventos, device } = montar();
    const outra = new GuaritaAgenteService(db as any, {} as any, undefined, undefined, new GuaritaEventosService(db as any));
    const l = lote([evt(), evt({ hora: '14 36 00 15 11 26' })]);
    await expect(agente.registrarEventos(device, l)).resolves.toMatchObject({ aceitos: 2 });
    await Promise.all([agente.registrarEventos(device, l), outra.registrarEventos(device, l)]);
    expect(db.linhas('guarita_Eventos')).toHaveLength(2);
    expect(db.linhas('acessos_Facial')).toHaveLength(2);
    expect(eventos).toBeDefined();
  });

  it('ao vivo + o mesmo na recuperação (bit "lido" ligado) → um registro', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt({ f0: '10' })]));
    await agente.registrarEventos(device, lote([evt({ f0: '50' })], 0, 'recuperacao'));
    expect(db.linhas('guarita_Eventos')).toHaveLength(1);
    expect(db.linhas('guarita_Eventos')[0].origem).toBe('ao_vivo');
  });

  it('data em horário de Brasília corrigida pela diferença do relógio (Guarita − agente); delta 0 = sem correção', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt()], 90));
    await agente.registrarEventos(device, lote([evt({ hora: '14 35 08 15 11 26' })], 0));
    const [a, b] = db.linhas('guarita_Eventos');
    // 14:35:07 BRT = 17:35:07 UTC; Guarita 90 s adiantado → 17:33:37 UTC.
    expect(a.ocorrido_em.toISOString()).toBe('2026-11-15T17:33:37.000Z');
    expect(b.ocorrido_em.toISOString()).toBe('2026-11-15T17:35:08.000Z');
    expect(db.linhas('acessos_Facial')[0].timestamp.toISOString()).toBe('2026-11-15T17:33:37.000Z');
  });

  it('acionado por tag conhecida → histórico com o morador, o portão e o código G<tipo>-<serial>', async () => {
    const { db, agente, device } = montar();
    // Portão no CAN 2 (num_receptor 2, como no console); o nibble do evento é 0x1 (0..7).
    db.semear('guarita_Portoes', [{ id: 1, id_condominio: 7, id_device: 10, nome: 'Garagem entrada', tipo_receptor: 1, num_receptor: 2, botao: 2, rele: 1, sentido: 'entrada' }]);
    await agente.registrarEventos(device, lote([evt({ receptor: '11', f0: '10' })]));
    expect(db.linhas('acessos_Facial')[0]).toMatchObject({
      id_condominio: 7,
      id_device: 10,
      tipo_dispositivo: 'guarita',
      nome_dispositivo: 'Garagem entrada',
      face_id: 'G1-1A2B3C4',
      tipo_pessoa: 'morador',
      id_pessoa: 50,
      nome_pessoa: 'Ana Souza',
      evento: 'entrada',
    });
    expect(db.linhas('guarita_Eventos')[0].id_acesso).toBe(db.linhas('acessos_Facial')[0].id);
  });

  it('evento da tag do dono grava origem guarita e id_morador', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt({ receptor: '11', f0: '10' })]));
    expect(db.linhas('acessos_Facial')[0]).toMatchObject({ origem: 'guarita', id_morador: 50, tipo_pessoa: 'morador', id_pessoa: 50 });
  });

  it('P2003 no id_morador (morador apagado no meio): regrava o evento só com a origem', async () => {
    const { db, agente, device } = montar();
    const criar = db.acessos_Facial.create.bind(db.acessos_Facial);
    const spy = jest.spyOn(db.acessos_Facial, 'create').mockImplementationOnce(async () => {
      throw Object.assign(new Error('fk'), { code: 'P2003', meta: { field_name: 'fk_acfac_morador' } });
    });
    spy.mockImplementation(criar as any);
    await agente.registrarEventos(device, lote([evt({ receptor: '11', f0: '10' })]));
    const linhas = db.linhas('acessos_Facial');
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ origem: 'guarita', tipo_pessoa: 'morador', id_pessoa: 50 });
    expect(linhas[0].id_morador ?? null).toBeNull();
  });

  it('tag não identificada grava origem guarita sem id_morador', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt({ rf: '0000009', receptor: '13', unid: '09 17', bloco: '00' })]));
    const l = db.linhas('acessos_Facial')[0];
    expect(l.origem).toBe('guarita');
    expect(l.id_morador).toBeNull();
  });

  it('nibble 0x2 do evento casa com o portão de num_receptor 3 (CAN 3)', async () => {
    const { db, agente, device } = montar();
    db.semear('guarita_Portoes', [
      { id: 1, id_condominio: 7, id_device: 10, nome: 'Portão CAN 2', tipo_receptor: 1, num_receptor: 2, botao: null, rele: 1, sentido: null },
      { id: 2, id_condominio: 7, id_device: 10, nome: 'Portão CAN 3', tipo_receptor: 1, num_receptor: 3, botao: null, rele: 1, sentido: 'saida' },
    ]);
    await agente.registrarEventos(device, lote([evt({ receptor: '12' })]));
    expect(db.linhas('acessos_Facial')[0]).toMatchObject({ nome_dispositivo: 'Portão CAN 3', evento: 'saida' });
  });

  it('tag desconhecida entra como não identificado; sem portão o nome é "<Guarita> · RF <n>"', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt({ rf: '0000009', receptor: '13', unid: '09 17', bloco: '00' })]));
    expect(db.linhas('acessos_Facial')[0]).toMatchObject({
      tipo_pessoa: 'desconhecido',
      id_pessoa: null,
      nome_pessoa: 'Não identificado · unidade 923 bloco A',
      face_id: 'G1-0000009',
      nome_dispositivo: 'Guarita Garagem · RF 4',
    });
  });

  it('fora do horário (flags1 0xAA) → negado; passagem com sentido S → saida', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt({ f1: 'AA' }), evt({ tipo: 1, hora: '14 40 00 15 11 26', f0: '01', f1: '20' })]));
    expect(db.linhas('acessos_Facial').map((a: any) => a.evento)).toEqual(['negado', 'saida']);
  });

  it('pânico cria alerta "panico"; porta violada, clonagem e bateria fraca também (bateria: um por tag a cada 7 dias)', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(
      device,
      lote([
        evt({ tipo: 9, f0: '00' }),
        evt({ tipo: 0xc, hora: '14 41 00 15 11 26', f1: 'F9' }),
        evt({ tipo: 8, hora: '14 42 00 15 11 26' }),
        evt({ hora: '14 43 00 15 11 26', f0: '80' }), // bateria fraca
        evt({ hora: '14 44 00 15 11 26', f0: '80' }), // bateria de novo: sem 2º alerta
      ]),
    );
    expect(db.linhas('guarita_Alertas').map((a: any) => a.tipo)).toEqual(['panico', 'porta_violada', 'clonagem', 'bateria_fraca']);
    expect(db.linhas('guarita_Alertas')[0].descricao).toMatch(/Pânico/);
  });

  it('tipo 4 (cadastro pelo PC) e tipo 6 (acionamento pelo PC) ficam só no evento bruto', async () => {
    const { db, agente, device } = montar();
    await agente.registrarEventos(device, lote([evt({ tipo: 4, f1: '60' }), evt({ tipo: 6, hora: '14 50 00 15 11 26' })]));
    expect(db.linhas('guarita_Eventos')).toHaveLength(2);
    expect(db.linhas('acessos_Facial')).toHaveLength(0);
    expect(db.linhas('guarita_Alertas')).toHaveLength(0);
  });

  it('data BCD inválida grava o evento bruto sem histórico e não derruba o lote; frame torto é ignorado', async () => {
    const { db, agente, device } = montar();
    const r = await agente.registrarEventos(device, lote([evt({ hora: '25 61 07 32 13 26' }), 'XYZ', evt({ hora: '14 55 00 15 11 26' })]));
    expect(r.aceitos).toBe(2);
    expect(db.linhas('guarita_Eventos')).toHaveLength(2);
    expect(db.linhas('guarita_Eventos')[0].ocorrido_em).toBeNull();
    expect(db.linhas('acessos_Facial')).toHaveLength(1);
  });

  it('NUNCA aciona abertura: runWebhook, processAgentEvent, triggerRelay e a ponte não são chamados', async () => {
    const espioes = [
      jest.spyOn(FacialService.prototype as any, 'runWebhook'),
      jest.spyOn(FacialService.prototype, 'processAgentEvent'),
      jest.spyOn(FacialService.prototype, 'processWebhook'),
      jest.spyOn(FacialDeviceClientService.prototype, 'triggerRelay'),
      jest.spyOn(AgentBridgeService.prototype, 'enqueue'),
    ];
    const { agente, device } = montar();
    await agente.registrarEventos(device, lote([evt(), evt({ tipo: 1, hora: '14 40 00 15 11 26', f0: '00' }), evt({ tipo: 9, hora: '14 41 00 15 11 26' })]));
    for (const e of espioes) {
      expect(e).not.toHaveBeenCalled();
      e.mockRestore();
    }
  });
});

describe('Guarita — alertas no console', () => {
  it('lista os pendentes do condomínio e marca como visto (com quem viu)', async () => {
    const { db, agente, ctrl, device } = montar();
    await agente.registrarEventos(device, lote([evt({ tipo: 9 }), evt({ tipo: 8, hora: '14 42 00 15 11 26' })]));
    db.semear('guarita_Alertas', [{ id_condominio: 8, id_device: 99, tipo: 'panico', descricao: 'outro prédio' }]);
    const pendentes: any[] = await ctrl.alertas(7, '1', OPERADOR);
    expect(pendentes.map((a) => a.tipo).sort()).toEqual(['clonagem', 'panico']);
    expect(pendentes[0]).toEqual(expect.objectContaining({ id: expect.any(Number), id_device: 10, descricao: expect.any(String), visto_em: null }));
    await expect(ctrl.marcarVisto(7, pendentes[0].id, OPERADOR)).resolves.toEqual({ ok: true });
    expect((await ctrl.alertas(7, '1', OPERADOR)).length).toBe(1);
    expect((await ctrl.alertas(7, undefined, OPERADOR)).length).toBe(2);
    expect(db.linhas('guarita_Alertas').find((a: any) => a.id === pendentes[0].id).visto_por).toBe('Porteiro Zé');
    await expect(ctrl.marcarVisto(7, 3, OPERADOR)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('morador → 403', async () => {
    const { ctrl } = montar();
    await expect(ctrl.alertas(7, '1', { sub: 9, nome: 'M', typeAccess: 'Morador' } as any)).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('Guarita — alerta:novo em tempo real (portaria autônoma)', () => {
  function comRealtime(central: number) {
    const base = montar();
    base.db.semear('condominios', [{ id: 7, nome: 'Residencial Sete', central_contratada: central }]);
    const realtime = { emitirPortaria: jest.fn(), emitirCentral: jest.fn() };
    const eventos = new GuaritaEventosService(base.db as any, realtime as any);
    const agente = new GuaritaAgenteService(base.db as any, {} as any, undefined, undefined, eventos);
    return { ...base, realtime, agente };
  }

  it('alerta do Guarita emite alerta:novo na sala central quando contratada e só na portaria quando não', async () => {
    for (const central of [1, 0]) {
      const { db, agente, device, realtime } = comRealtime(central);
      await agente.registrarEventos(device, lote([evt({ tipo: 9 })]));
      const alerta = db.linhas('guarita_Alertas')[0];
      const dados = {
        id: alerta.id,
        id_condominio: 7,
        condominio: 'Residencial Sete',
        tipo: 'panico',
        descricao: alerta.descricao,
        created_at: alerta.created_at,
      };
      expect(realtime.emitirPortaria).toHaveBeenCalledTimes(1);
      expect(realtime.emitirPortaria).toHaveBeenCalledWith(7, 'alerta:novo', dados);
      if (central) expect(realtime.emitirCentral).toHaveBeenCalledWith('alerta:novo', dados);
      else expect(realtime.emitirCentral).not.toHaveBeenCalled();
    }
  });

  it('o aviso não leva os dados brutos do frame (serial, unidade) além da descrição', async () => {
    const { agente, device, realtime } = comRealtime(1);
    await agente.registrarEventos(device, lote([evt({ tipo: 9 })]));
    const enviado = realtime.emitirCentral.mock.calls[0][1];
    expect(Object.keys(enviado).sort()).toEqual(['condominio', 'created_at', 'descricao', 'id', 'id_condominio', 'tipo']);
  });

  it('falha no aviso em tempo real não derruba o registro do evento; sem gateway, nada emitido', async () => {
    const { db, agente, device, realtime } = comRealtime(1);
    realtime.emitirPortaria.mockImplementation(() => {
      throw new Error('socket fora');
    });
    await expect(agente.registrarEventos(device, lote([evt({ tipo: 9 })]))).resolves.toMatchObject({ aceitos: 1 });
    expect(db.linhas('guarita_Alertas')).toHaveLength(1);
    const { agente: semGateway, device: d2, db: db2 } = montar();
    await expect(semGateway.registrarEventos(d2, lote([evt({ tipo: 9 })]))).resolves.toMatchObject({ aceitos: 1 });
    expect(db2.linhas('guarita_Alertas')).toHaveLength(1);
  });
});

describe('Guarita — aviso aos responsáveis de plantão', () => {
  function comPlantao(comRealtime = true) {
    const base = montar();
    base.db.semear('condominios', [{ id: 7, nome: 'Residencial Sete', central_contratada: 0 }]);
    const plantao = { avisar: jest.fn(async () => ({ avisados: 1 })) };
    const realtime = { emitirPortaria: jest.fn(), emitirCentral: jest.fn() };
    const eventos = new GuaritaEventosService(base.db as any, (comRealtime ? realtime : undefined) as any, plantao as any);
    // O evento de teste é de 15/11/2026 14:35:07 (Brasília): "agora" logo depois, ao vivo.
    eventos.agora = () => OCORRIDO + 3_000;
    const agente = new GuaritaAgenteService(base.db as any, {} as any, undefined, undefined, eventos);
    return { ...base, plantao, agente, eventos };
  }
  const OCORRIDO = Date.parse('2026-11-15T17:35:07Z');

  it.each([
    ['pânico', { tipo: 9 }, 'panico', 'Pânico acionado', 'alarme'],
    ['porta violada', { tipo: 0xc, f1: 'F9' }, 'porta_violada', 'Porta violada', 'alarme'],
    // D5: porta aberta continua aviso comum (sem `alarme`).
    ['porta aberta', { tipo: 0xc, f1: 'FF' }, 'porta_aberta', 'Porta aberta', undefined],
  ])('%s avisa o plantão (alarme que acorda: %s)', async (_n, ev, tipo, titulo, alarme) => {
    const { agente, device, plantao, eventos, db } = comPlantao();
    await agente.registrarEventos(device, lote([evt(ev)]));
    await eventos.ociosos();
    const idAlerta = db.linhas('guarita_Alertas')[0].id;
    expect(plantao.avisar).toHaveBeenCalledWith(
      expect.objectContaining({
        idCondominio: 7,
        chave: `alarme:${tipo}:device:10`,
        titulo,
        corpo: expect.stringContaining(titulo),
        quando: new Date(OCORRIDO),
        origem: { tipo: 'guarita_alerta', id: idAlerta },
      }),
    );
    expect((plantao.avisar.mock.calls[0] as any[])[0].alarme).toBe(alarme);
  });

  it('visto no console encerra o alarme do alerta (resolverPorOrigem)', async () => {
    const base = montar();
    const alarmes = { resolverPorOrigem: jest.fn(async () => undefined) };
    const eventos = new GuaritaEventosService(base.db as any, undefined, undefined, alarmes as any);
    base.db.semear('guarita_Alertas', [{ id: 31, id_condominio: 7, id_device: 10, tipo: 'panico', descricao: 'Pânico' }]);
    await expect(eventos.marcarVisto(7, 31, 'Porteiro Zé')).resolves.toEqual({ ok: true });
    expect(alarmes.resolverPorOrigem).toHaveBeenCalledWith('guarita_alerta', 31, 'Porteiro Zé');
  });

  it('sem realtime o plantão ainda é avisado', async () => {
    const { agente, device, plantao, eventos } = comPlantao(false);
    await agente.registrarEventos(device, lote([evt({ tipo: 9 })]));
    await eventos.ociosos();
    expect(plantao.avisar).toHaveBeenCalledTimes(1);
  });

  it('pânico relido na recuperação ou antigo não avisa o plantão (só fica no console)', async () => {
    const rec = comPlantao();
    await rec.agente.registrarEventos(rec.device, lote([evt({ tipo: 9 })], 0, 'recuperacao'));
    await rec.eventos.ociosos();
    expect(rec.db.linhas('guarita_Alertas')).toHaveLength(1);
    expect(rec.plantao.avisar).not.toHaveBeenCalled();

    const velho = comPlantao();
    velho.eventos.agora = () => OCORRIDO + 11 * 60_000;
    await velho.agente.registrarEventos(velho.device, lote([evt({ tipo: 9 })]));
    await velho.eventos.ociosos();
    expect(velho.db.linhas('guarita_Alertas')).toHaveLength(1);
    expect(velho.plantao.avisar).not.toHaveBeenCalled();
  });

  it('o aviso do plantão não segura a resposta ao agente (segundo plano) e a falha só vai ao log', async () => {
    const { agente, device, plantao, eventos } = comPlantao();
    let soltar!: () => void;
    plantao.avisar.mockImplementationOnce(() => new Promise<any>((res) => (soltar = () => res({ avisados: 1 }))));
    await expect(agente.registrarEventos(device, lote([evt({ tipo: 9 })]))).resolves.toMatchObject({ novos: 1 });
    expect(plantao.avisar).toHaveBeenCalledTimes(1);
    soltar();
    await eventos.ociosos();

    plantao.avisar.mockImplementationOnce(async () => {
      throw new Error('smtp fora');
    });
    await expect(agente.registrarEventos(device, lote([evt({ tipo: 0xc, f1: 'F9' })]))).resolves.toMatchObject({ novos: 1 });
    await expect(eventos.ociosos()).resolves.toBeUndefined();
  });

  it('clonagem e bateria fraca não avisam o plantão', async () => {
    const { agente, device, plantao, db } = comPlantao();
    await agente.registrarEventos(device, lote([evt({ tipo: 0x8 }), evt({ tipo: 0x1, f0: '30' })]));
    expect(db.linhas('guarita_Alertas').length).toBeGreaterThan(0);
    expect(plantao.avisar).not.toHaveBeenCalled();
  });
});
