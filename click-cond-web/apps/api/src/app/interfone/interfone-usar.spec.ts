import { InterfoneConfigService, condominiosComConfigAutomatica } from './interfone-config.service';
import { InterfoneSindicoController } from './interfone-sindico.controller';
import { criarBancoFalso } from './banco-falso.spec';

/**
 * "Usar como interfone" (02/12): um clique no cartão do facial (Configurações → Terminais) marca o facial,
 * cria a conta SIP, guarda a cópia de segurança do aparelho pelo Agente Local, aplica a configuração (com os
 * ajustes da bancada) e acompanha o registro na central. "Desfazer" reaplica a cópia; "Remover do interfone"
 * só desmarca. Só síndico; auditoria sem senha; a senha SIP nunca vem nas respostas novas.
 */
const ATOR = { nome: 'Síndica Sara', autor_id: 50, autor_tipo: 'user' as const };
const ENV = 'INTERFONE_CONFIG_AUTOMATICA';
const SENHA_ANTIGA = 'SenhaDoInstalador9';

const COPIA_INSTALADOR = {
  formato: 1,
  lido_em: '2026-12-02T12:00:00.000Z',
  secoes: {
    SIP: { SIPServer: '10.0.0.5', UserID: '2001', AuthID: '2001', AuthPassword: SENHA_ANTIGA, UserEnable: 'true', LocalSIPPort: '5060' },
    Encode: { 'Encode[0].MainFormat[0].Video.Profile': 'High' },
  },
};
/** O aparelho já com a conta do Prestare (2º clique): a cópia de antes não pode ser trocada por esta. */
const COPIA_JA_NOSSA = {
  formato: 1,
  lido_em: '2026-12-02T13:00:00.000Z',
  secoes: { SIP: { SIPServer: 'voz.prestarecondominios.com.br', UserID: 'fac12', AuthPassword: 'x', UserEnable: 'true' }, Encode: null },
};

function montar(opts: { agente?: Record<string, any>; versao?: string | null; cond?: Record<string, any>; facial?: Record<string, any> } = {}) {
  const banco = criarBancoFalso({
    condominios: [
      { id: 1, nome: 'Boa Vista', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_transferir: 1, interfone_toque_portaria_s: 45, ...opts.cond },
      { id: 2, nome: 'Outro', ativo: 1, interfone_contratado: 1, interfone_ativo: 1, interfone_toque_apto_s: 30, interfone_transferir: 1, interfone_toque_portaria_s: 45 },
    ],
    apartamentos: [
      { id: 100, id_condominio: 1, apto: '106', bloco: 'A', interfone_ramal: '1106' },
      { id: 900, id_condominio: 2, apto: '1', bloco: null, interfone_ramal: '1' },
    ],
    facial_Devices: [
      {
        id: 12,
        id_condominio: 1,
        nome: 'Portão social',
        tipo: 'facial',
        modelo: 'ss3530 mf',
        // Boa Vista: cadastrado como "intelbras" (Dahua OEM, driver dahua-facial do agente).
        fabricante: 'intelbras',
        ativo: 1,
        interfone_habilitado: 0,
        interfone_senha: null,
        interfone_blocos: null,
        interfone_dtmf: null,
        interfone_registrado: 0,
        interfone_registrado_em: null,
        ...opts.facial,
      },
      { id: 13, id_condominio: 1, nome: 'Garagem Hik', tipo: 'facial', fabricante: 'hikvision', ativo: 1, interfone_habilitado: 0, interfone_registrado: 0 },
      { id: 14, id_condominio: 1, nome: 'Botoeira', tipo: 'botoeira', fabricante: 'generico', ativo: 1, interfone_habilitado: 0 },
      { id: 90, id_condominio: 2, nome: 'Outro facial', tipo: 'facial', fabricante: 'intelbras', ativo: 1, interfone_habilitado: 0 },
    ],
  });
  const respostas: Record<string, any> = {
    interfone_copia: { ok: true, copia: COPIA_INSTALADOR, avisos: [] },
    interfone_config: { ok: true, parcial: false, restantes: 0, conflitos: [], avisos: [] },
    interfone_restaurar: { ok: true, parcial: false, restantes: 0, avisos: [] },
    ...opts.agente,
  };
  const agent = {
    enqueue: jest.fn(async (_id: number, cmd: any) => respostas[cmd.type] ?? { ok: false, error: 'desconhecido' }),
    getTelemetria: jest.fn(async () => (opts.versao === null ? null : { versao: opts.versao ?? '2026.12.02' })),
  };
  const auditoria = { registrar: jest.fn(async () => undefined) };
  const svc = new InterfoneConfigService(banco.prisma, auditoria as any, agent as any);
  const auditado = () => JSON.stringify((auditoria.registrar.mock.calls as any[]).map((c) => c[0]));
  return { ...banco, agent, auditoria, auditado, svc, respostas };
}

let antes: string | undefined;
beforeEach(() => {
  antes = process.env[ENV];
  process.env[ENV] = '1'; // só o condomínio 1 (Boa Vista)
});
afterEach(() => {
  if (antes === undefined) delete process.env[ENV];
  else process.env[ENV] = antes;
});

describe('flag INTERFONE_CONFIG_AUTOMATICA por condomínio', () => {
  it('"todos" liga para todos; lista de ids liga só esses; vazio, "0" ou lixo desliga (falha fechado)', () => {
    expect(condominiosComConfigAutomatica({ [ENV]: 'todos' })).toBe('todos');
    expect(condominiosComConfigAutomatica({ [ENV]: '1' })).toEqual(new Set([1]));
    expect(condominiosComConfigAutomatica({ [ENV]: ' 1, 7 ' })).toEqual(new Set([1, 7]));
    for (const v of [undefined, '', '0', 'sim', '1,x', '-1']) expect(condominiosComConfigAutomatica({ [ENV]: v })).toEqual(new Set());
  });

  it('só o condomínio da lista vê a configuração automática', async () => {
    const m = montar();
    expect((await m.svc.estadoFaciais(1)).config_automatica).toBe(true);
    process.env[ENV] = '2';
    expect((await m.svc.estadoFaciais(1)).config_automatica).toBe(false);
  });
});

describe('estado dos faciais no cartão (Terminais)', () => {
  it('sem senha; mostra interfone, conectado, cópia e se dá para configurar sozinho (Intelbras/Dahua ativo)', async () => {
    const m = montar({ facial: { interfone_habilitado: 1, interfone_senha: 'SegredoSip123', interfone_registrado: 1, interfone_registrado_em: new Date('2026-12-02T12:00:00Z') } });
    m.tabelas['interfone_Facial_Copias'].push({ id: 5, id_condominio: 1, id_device: 12, conteudo: '{}', criado_em: new Date('2026-12-02T11:00:00Z') });
    const r = await m.svc.estadoFaciais(1);
    expect(JSON.stringify(r)).not.toContain('SegredoSip123');
    expect(r).toEqual({
      contratado: true,
      config_automatica: true,
      faciais: [
        expect.objectContaining({
          id: 12,
          nome: 'Portão social',
          interfone: true,
          conectado: true,
          config_automatica: true,
          copia_em: new Date('2026-12-02T11:00:00Z'),
          conta: 'fac12',
          servidor: 'voz.prestarecondominios.com.br',
          porta: 5080,
          tem_senha: true,
        }),
        expect.objectContaining({ id: 13, interfone: false, config_automatica: false, copia_em: null }),
      ],
    });
    expect(r.faciais.map((f) => f.id)).toEqual([12, 13]); // botoeira e facial de outro condomínio fora
  });

  it('"Dahua" escrito de outro jeito (DAHUA, " Intelbras ") também configura sozinho', async () => {
    for (const fabricante of ['DAHUA', ' Intelbras ', 'dahua']) {
      const m = montar({ facial: { fabricante } });
      expect((await m.svc.estadoFaciais(1)).faciais[0].config_automatica).toBe(true);
    }
  });

  it('não contratado: 200 com contratado:false e lista vazia (o cartão não mostra nada)', async () => {
    const m = montar({ cond: { interfone_contratado: 0 } });
    await expect(m.svc.estadoFaciais(1)).resolves.toEqual({ contratado: false, config_automatica: false, faciais: [] });
  });
});

describe('passo 1: marcar e criar a conta', () => {
  it('habilita, gera a senha uma vez, audita sem a senha e responde sem a senha', async () => {
    const m = montar();
    const r = await m.svc.usarComoInterfone(1, 12, ATOR);
    const dev = m.tabelas['facial_Devices'].find((d: any) => d.id === 12);
    expect(dev.interfone_habilitado).toBe(1);
    expect(dev.interfone_senha).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(r).toMatchObject({ id: 12, interfone: true, conta: 'fac12', tem_senha: true });
    expect(JSON.stringify(r)).not.toContain(dev.interfone_senha);
    expect(m.auditado()).toContain('Usar como interfone');
    expect(m.auditado()).not.toContain(dev.interfone_senha);

    const senha = dev.interfone_senha;
    await m.svc.usarComoInterfone(1, 12, ATOR);
    expect(dev.interfone_senha).toBe(senha); // de novo não troca a senha (o aparelho já pode estar com ela)
  });

  it('facial desativado, de outro condomínio ou botoeira: recusa', async () => {
    await expect(montar({ facial: { ativo: 0 } }).svc.usarComoInterfone(1, 12, ATOR)).rejects.toMatchObject({ status: 400 });
    await expect(montar().svc.usarComoInterfone(1, 90, ATOR)).rejects.toMatchObject({ status: 404 });
    await expect(montar().svc.usarComoInterfone(1, 14, ATOR)).rejects.toMatchObject({ status: 404 });
    await expect(montar({ cond: { interfone_contratado: 0 } }).svc.usarComoInterfone(1, 12, ATOR)).rejects.toMatchObject({ status: 403 });
  });
});

describe('passo 2a: cópia de segurança', () => {
  it('pede interfone_copia ao agente e guarda a cópia (com data); auditoria sem o conteúdo nem a senha antiga', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    const r = await m.svc.copiarConfigFacial(1, 12, ATOR);
    expect(r).toEqual({ ok: true, copia_em: expect.any(Date), mantida: false, avisos: [] });
    expect(m.agent.enqueue).toHaveBeenCalledWith(12, { type: 'interfone_copia' });
    const [copia] = m.tabelas['interfone_Facial_Copias'];
    expect(copia).toMatchObject({ id_condominio: 1, id_device: 12, lido_em: new Date(COPIA_INSTALADOR.lido_em) });
    expect(JSON.parse(copia.conteudo)).toEqual(COPIA_INSTALADOR);
    expect(m.auditado()).toContain('Cópia de segurança');
    expect(m.auditado()).not.toContain(SENHA_ANTIGA);
    expect(JSON.stringify(r)).not.toContain(SENHA_ANTIGA);
  });

  it('2º clique com o aparelho já na conta do Prestare: mantém a cópia de antes', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await m.svc.copiarConfigFacial(1, 12, ATOR);
    m.respostas['interfone_copia'] = { ok: true, copia: COPIA_JA_NOSSA, avisos: [] };
    const r = await m.svc.copiarConfigFacial(1, 12, ATOR);
    expect(r).toMatchObject({ ok: true, mantida: true });
    expect(m.tabelas['interfone_Facial_Copias']).toHaveLength(1);
    expect(JSON.parse(m.tabelas['interfone_Facial_Copias'][0].conteudo)).toEqual(COPIA_INSTALADOR);
  });

  it('aparelho com outra configuração depois de um Desfazer: a cópia é trocada pela atual', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await m.svc.copiarConfigFacial(1, 12, ATOR);
    const outra = { ...COPIA_INSTALADOR, secoes: { ...COPIA_INSTALADOR.secoes, SIP: { ...COPIA_INSTALADOR.secoes.SIP, SIPServer: '10.0.0.9' } } };
    m.respostas['interfone_copia'] = { ok: true, copia: outra, avisos: [] };
    await expect(m.svc.copiarConfigFacial(1, 12, ATOR)).resolves.toMatchObject({ ok: true, mantida: false });
    expect(m.tabelas['interfone_Facial_Copias']).toHaveLength(1);
    expect(JSON.parse(m.tabelas['interfone_Facial_Copias'][0].conteudo).secoes.SIP.SIPServer).toBe('10.0.0.9');
  });

  it('agente falha ou devolve cópia torta: {ok:false} e nada é guardado', async () => {
    for (const resp of [
      { ok: false, error: 'interfone: cópia de segurança não feita — o aparelho não devolveu a configuração SIP' },
      { ok: true },
      { ok: true, copia: { secoes: {} } },
      { ok: true, copia: { secoes: { SIP: { UserID: 1 } } } },
    ]) {
      const m = montar({ agente: { interfone_copia: resp } });
      await m.svc.usarComoInterfone(1, 12, ATOR);
      const r = await m.svc.copiarConfigFacial(1, 12, ATOR);
      expect(r).toMatchObject({ ok: false, erro: expect.stringMatching(/cópia/i) });
      expect(m.tabelas['interfone_Facial_Copias']).toHaveLength(0);
    }
  });

  it('sem a flag ou com agente sem a cópia (G1 2026.11.28): 409 indisponivel, sem falar com o agente', async () => {
    for (const [flag, versao] of [['2', '2026.12.02'], ['1', '2026.11.28']] as const) {
      process.env[ENV] = flag;
      const m = montar({ versao });
      await m.svc.usarComoInterfone(1, 12, ATOR);
      await expect(m.svc.copiarConfigFacial(1, 12, ATOR)).rejects.toMatchObject({ status: 409 });
      expect(m.agent.enqueue).not.toHaveBeenCalled();
    }
  });

  it('facial Hikvision: não tem configuração automática', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 13, ATOR);
    await expect(m.svc.copiarConfigFacial(1, 13, ATOR)).resolves.toMatchObject({ ok: false, erro: expect.stringMatching(/Intelbras/) });
    expect(m.agent.enqueue).not.toHaveBeenCalled();
  });
});

describe('passo 2b: aplicar só com cópia', () => {
  it('sem cópia guardada: não aplica nada', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    const r = await m.svc.configurarFacialAutomatico(1, 12, ATOR);
    expect(r).toMatchObject({ ok: false, erro: expect.stringMatching(/cópia de segurança/i) });
    expect(m.agent.enqueue).not.toHaveBeenCalled();
  });

  it('com cópia: aplica a conta e a lista telefônica (o agente põe os ajustes da bancada)', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await m.svc.copiarConfigFacial(1, 12, ATOR);
    await expect(m.svc.configurarFacialAutomatico(1, 12, ATOR)).resolves.toMatchObject({ ok: true });
    const cmd = (m.agent.enqueue.mock.calls as any[]).find((c) => c[1].type === 'interfone_config')[1];
    expect(cmd.interfone).toMatchObject({ servidor: 'voz.prestarecondominios.com.br', porta: 5080, conta: 'fac12' });
    expect(cmd.interfone.contatos).toEqual([{ nome: 'Bloco A · Apto 106', numero: '1106', bloco: 'A', andar: '1' }]);
  });
});

describe('Desfazer', () => {
  it('reaplica a cópia pelo agente e só então desmarca o facial; auditoria sem senha', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await m.svc.copiarConfigFacial(1, 12, ATOR);
    const r = await m.svc.desfazerFacial(1, 12, ATOR);
    expect(r).toEqual({ ok: true, parcial: false, restantes: 0, avisos: [] });
    expect(m.agent.enqueue).toHaveBeenLastCalledWith(12, { type: 'interfone_restaurar', copia: COPIA_INSTALADOR });
    const dev = m.tabelas['facial_Devices'].find((d: any) => d.id === 12);
    expect(dev.interfone_habilitado).toBe(0);
    expect(m.tabelas['interfone_Facial_Copias']).toHaveLength(1); // a cópia fica
    expect(m.auditado()).toContain('desfeito');
    expect(m.auditado()).not.toContain(SENHA_ANTIGA);
  });

  it('parcial: continua marcado (clique de novo); falha: {ok:false} e continua marcado', async () => {
    const m = montar({ agente: { interfone_restaurar: { ok: true, parcial: true, restantes: 12, avisos: [] } } });
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await m.svc.copiarConfigFacial(1, 12, ATOR);
    await expect(m.svc.desfazerFacial(1, 12, ATOR)).resolves.toMatchObject({ ok: true, parcial: true, restantes: 12 });
    const dev = m.tabelas['facial_Devices'].find((d: any) => d.id === 12);
    expect(dev.interfone_habilitado).toBe(1);
    m.respostas['interfone_restaurar'] = { ok: false, error: `interfone: o aparelho recusou voltar a conta SIP (HTTP 400): "AuthPassword=***"` };
    await expect(m.svc.desfazerFacial(1, 12, ATOR)).resolves.toMatchObject({ ok: false, erro: expect.stringMatching(/recusou/) });
    expect(dev.interfone_habilitado).toBe(1);
  });

  it('sem cópia: nada a desfazer, sem falar com o agente', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await expect(m.svc.desfazerFacial(1, 12, ATOR)).resolves.toMatchObject({ ok: false, erro: expect.stringMatching(/cópia/) });
    expect(m.agent.enqueue).not.toHaveBeenCalled();
  });
});

describe('Remover do interfone e senha para copiar', () => {
  it('remover desmarca, mantém a senha e a cópia; audita', async () => {
    const m = montar();
    await m.svc.usarComoInterfone(1, 12, ATOR);
    await m.svc.copiarConfigFacial(1, 12, ATOR);
    const dev = m.tabelas['facial_Devices'].find((d: any) => d.id === 12);
    const senha = dev.interfone_senha;
    const r = await m.svc.removerDoInterfone(1, 12, ATOR);
    expect(r).toMatchObject({ id: 12, interfone: false, copia_em: expect.any(Date) });
    expect(dev.interfone_habilitado).toBe(0);
    expect(dev.interfone_senha).toBe(senha);
    expect(m.tabelas['interfone_Facial_Copias']).toHaveLength(1);
    expect(m.auditado()).toContain('removido do interfone');
  });

  it('senha para o instalador: só com o facial marcado; auditada sem o valor', async () => {
    const m = montar();
    await expect(m.svc.senhaParaCopiar(1, 12, ATOR)).rejects.toMatchObject({ status: 400 });
    await m.svc.usarComoInterfone(1, 12, ATOR);
    const { senha } = await m.svc.senhaParaCopiar(1, 12, ATOR);
    expect(senha).toMatch(/^[A-Za-z0-9]{24}$/);
    expect(m.auditado()).toContain('Senha SIP copiada');
    expect(m.auditado()).not.toContain(senha);
  });
});

describe('controller: só síndico, condomínio do token, no-store e sem auditoria automática', () => {
  const SINDICO: any = { sub: 50, nome: 'Síndica Sara', id_condominio: 1, typeAccess: 'Sindico' };
  const PORTEIRO: any = { sub: 3, nome: 'Carlos', id_condominio: 1, tipo_sub: 'funcionario_portaria', turno: 'Síndico' };

  it('cada rota nova recusa o porteiro e passa o condomínio do token ao serviço', async () => {
    const svc: any = {
      estadoFaciais: jest.fn(async () => ({})),
      usarComoInterfone: jest.fn(async () => ({})),
      copiarConfigFacial: jest.fn(async () => ({})),
      desfazerFacial: jest.fn(async () => ({})),
      removerDoInterfone: jest.fn(async () => ({})),
      senhaParaCopiar: jest.fn(async () => ({})),
    };
    const c = new InterfoneSindicoController(svc, {} as any);
    expect(() => c.estadoFaciais(PORTEIRO)).toThrow();
    await c.estadoFaciais(SINDICO);
    expect(svc.estadoFaciais).toHaveBeenCalledWith(1);
    for (const [rota, metodo] of [
      ['usarFacial', 'usarComoInterfone'],
      ['copiaFacial', 'copiarConfigFacial'],
      ['desfazerFacial', 'desfazerFacial'],
      ['removerDoInterfone', 'removerDoInterfone'],
      ['senhaFacial', 'senhaParaCopiar'],
    ] as const) {
      expect(() => (c as any)[rota](12, PORTEIRO)).toThrow();
      await (c as any)[rota](12, SINDICO);
      expect(svc[metodo]).toHaveBeenCalledWith(1, 12, expect.objectContaining({ nome: 'Síndica Sara' }));
      const h = Reflect.getMetadata('__headers__', (InterfoneSindicoController.prototype as any)[rota]) ?? [];
      expect(h).toContainEqual({ name: 'Cache-Control', value: 'no-store' });
    }
  });
});
