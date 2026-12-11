import { EstadoCompartilhado } from '../common/estado-compartilhado';
import {
  QR_ESTATICO_MIN,
  MOTIVO_QR_ESTATICO_DESLIGADO,
  MOTIVO_QR_ESTATICO_FRACO,
  erroCadastroQrEstatico,
  gerarQrEstaticoMorador,
  qrEstaticoForte,
  recusaQrEstatico,
} from './credencial-estatica.util';
import { DESVIO_MAX_EVENTO_MS, horaDoEvento } from './hora-do-evento.util';
import {
  JANELA_NEGACOES_MS,
  LIMITE_CODIGOS_CONDOMINIO,
  LIMITE_NEGACOES,
  TRAVA_MS,
  TravaForcaBrutaLeitor,
} from './trava-forca-bruta-leitor';

describe('segurança 11/12 — QR fixo do morador (A3/P7/E8)', () => {
  it('só abre com 12+ caracteres e com "QR no app" desligado', () => {
    expect(QR_ESTATICO_MIN).toBe(12);
    expect(recusaQrEstatico('101', false)).toBe(MOTIVO_QR_ESTATICO_FRACO);
    expect(recusaQrEstatico('482913', false)).toBe(MOTIVO_QR_ESTATICO_FRACO);
    expect(recusaQrEstatico('ABCDEFGHIJK', false)).toBe(MOTIVO_QR_ESTATICO_FRACO);
    expect(recusaQrEstatico('ABCDEFGHIJKL', false)).toBeNull();
    expect(recusaQrEstatico('ABCDEFGHIJKL', true)).toBe(MOTIVO_QR_ESTATICO_DESLIGADO);
    expect(recusaQrEstatico(null, false)).toBe(MOTIVO_QR_ESTATICO_FRACO);
  });

  it('um QR fixo aceito nunca coincide com um PIN de visita (6 dígitos)', () => {
    for (const pin of ['100000', '999999', '482913']) expect(qrEstaticoForte(pin)).toBe(false);
  });

  it('cadastro recusa QR curto e aceita vazio ou forte; o gerador produz QR forte e aleatório', () => {
    expect(erroCadastroQrEstatico('101')).toMatch(/fraco/);
    expect(erroCadastroQrEstatico('  12345678901  ')).toMatch(/fraco/);
    expect(erroCadastroQrEstatico('')).toBeNull();
    expect(erroCadastroQrEstatico(null)).toBeNull();
    const a = gerarQrEstaticoMorador();
    expect(qrEstaticoForte(a)).toBe(true);
    expect(a).not.toBe(gerarQrEstaticoMorador());
  });
});

describe('segurança 11/12 — hora do evento (P2)', () => {
  const AGORA = new Date('2026-12-11T15:00:00.000Z');
  it('evento ao vivo com horário a mais de 10 min usa a hora do servidor', () => {
    const passado = new Date(AGORA.getTime() - DESVIO_MAX_EVENTO_MS - 1000).toISOString();
    expect(horaDoEvento(passado, false, AGORA)).toEqual({ timestamp: AGORA, descartado: true });
    const futuro = new Date(AGORA.getTime() + DESVIO_MAX_EVENTO_MS + 1000).toISOString();
    expect(horaDoEvento(futuro, false, AGORA)).toEqual({ timestamp: AGORA, descartado: true });
  });
  it('dentro da tolerância mantém o horário do aparelho', () => {
    const t = new Date(AGORA.getTime() - 9 * 60_000);
    expect(horaDoEvento(t.toISOString(), false, AGORA)).toEqual({ timestamp: t, descartado: false });
  });
  it('replay offline do agente (backlog) mantém o horário original, mesmo antigo', () => {
    const antigo = new Date('2026-12-10T10:00:00.000Z');
    expect(horaDoEvento(antigo.toISOString(), true, AGORA)).toEqual({ timestamp: antigo, descartado: false });
  });
  it('sem horário ou ilegível: hora do servidor', () => {
    expect(horaDoEvento(undefined, false, AGORA).timestamp).toBe(AGORA);
    expect(horaDoEvento('lixo', false, AGORA).timestamp).toBe(AGORA);
  });
});

describe('segurança 11/12 — trava de força bruta no leitor (A1/P7)', () => {
  function montar() {
    let t = Date.parse('2026-12-11T15:00:00.000Z');
    const realNow = Date.now;
    const estado = new EstadoCompartilhado(null);
    const plantao = { avisar: jest.fn(async () => ({ avisados: 1 })) };
    const realtime = { emitirPortaria: jest.fn() };
    const trava = new TravaForcaBrutaLeitor(estado, () => ({ plantao, realtime }), () => t);
    const leitor = { id: 42, id_condominio: 1, nome: 'Leitor QR' };
    return {
      trava,
      leitor,
      plantao,
      realtime,
      avancar: (ms: number) => {
        t += ms;
        jest.setSystemTime(t);
      },
      inicio: () => jest.setSystemTime(t),
      realNow,
    };
  }
  beforeAll(() => jest.useFakeTimers());
  afterAll(() => jest.useRealTimers());

  const cod = (i: number) => `PIN-${100000 + i}`;

  it(`${LIMITE_NEGACOES} códigos distintos desconhecidos travam o leitor por 5 min e avisam plantão e portaria uma vez`, async () => {
    const m = montar();
    m.inicio();
    const travou: boolean[] = [];
    for (let i = 0; i < LIMITE_NEGACOES - 1; i++) travou.push(await m.trava.registrarDesconhecida(m.leitor, cod(i)));
    expect(travou.every((x) => !x)).toBe(true);
    expect(await m.trava.travado(42)).toBe(false);
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(99))).toBe(true);
    expect(await m.trava.travado(42)).toBe(true);
    expect(await m.trava.travado(43)).toBe(false);
    // Mais palpites durante a trava não reavisam.
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(100))).toBe(false);
    await Promise.resolve();
    await Promise.resolve();
    expect(m.plantao.avisar).toHaveBeenCalledTimes(1);
    expect(m.plantao.avisar).toHaveBeenCalledWith(expect.objectContaining({ idCondominio: 1, chave: 'leitor_travado:device:42' }));
    expect(m.realtime.emitirPortaria).toHaveBeenCalledWith(1, 'alerta:novo', expect.objectContaining({ tipo: 'leitor_travado' }));
    m.avancar(TRAVA_MS + 61_000);
    expect(await m.trava.travado(42)).toBe(false);
  });

  // Regressão 11/12 (I5): o visitante honesto que insiste no PIN de ontem não trava o leitor.
  it('o mesmo código repetido muitas vezes não trava (só conta código distinto)', async () => {
    const m = montar();
    m.inicio();
    for (let i = 0; i < 30; i++) {
      expect(await m.trava.registrarDesconhecida(m.leitor, '482913')).toBe(false);
      m.avancar(16_000);
    }
    expect(await m.trava.travado(42)).toBe(false);
  });

  it('janela deslizante de 10 min: códigos antigos saem da conta, os recentes seguem contando', async () => {
    const m = montar();
    m.inicio();
    // 7 códigos, um por minuto (0..6 min).
    for (let i = 0; i < LIMITE_NEGACOES - 1; i++) {
      await m.trava.registrarDesconhecida(m.leitor, cod(i));
      m.avancar(60_000);
    }
    // Aos 12,5 min do 1º: os 3 primeiros (0, 1, 2 min) já saíram — 4 na janela (3..6 min) + este = 5, não trava.
    m.avancar(5 * 60_000 + 30_000);
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(50))).toBe(false);
    // Uma janela FIXA zeraria aqui; a deslizante segue: mais 3 distintos travam.
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(51))).toBe(false);
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(52))).toBe(false);
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(53))).toBe(true);
  });

  it('códigos espalhados (fora da janela de 10 min) não travam', async () => {
    const m = montar();
    m.inicio();
    for (let i = 0; i < LIMITE_NEGACOES - 1; i++) await m.trava.registrarDesconhecida(m.leitor, cod(i));
    m.avancar(JANELA_NEGACOES_MS + 61_000);
    expect(await m.trava.registrarDesconhecida(m.leitor, cod(77))).toBe(false);
    expect(await m.trava.travado(42)).toBe(false);
  });

  it(`${LIMITE_CODIGOS_CONDOMINIO} distintos no condomínio (espalhados em vários leitores) travam o leitor da vez`, async () => {
    const m = montar();
    m.inicio();
    let travou = false;
    for (let i = 0; i < LIMITE_CODIGOS_CONDOMINIO; i++) {
      const leitor = { id: 100 + (i % 4), id_condominio: 1, nome: `L${i % 4}` }; // 5 por leitor, abaixo de 8
      travou = await m.trava.registrarDesconhecida(leitor, cod(i));
      if (i < LIMITE_CODIGOS_CONDOMINIO - 1) expect(travou).toBe(false);
    }
    expect(travou).toBe(true);
    expect(await m.trava.travado(100 + ((LIMITE_CODIGOS_CONDOMINIO - 1) % 4))).toBe(true);
    // Outro condomínio não é afetado.
    expect(await m.trava.registrarDesconhecida({ id: 999, id_condominio: 2 }, cod(1))).toBe(false);
  });

  it('o código não é guardado em claro', async () => {
    const m = montar();
    m.inicio();
    const definir = jest.spyOn((m.trava as any).estado, 'definir');
    await m.trava.registrarDesconhecida(m.leitor, '482913');
    expect(JSON.stringify(definir.mock.calls)).not.toContain('482913');
  });

  it('estado com erro não derruba a leitura', async () => {
    const quebrado: any = {
      obter: jest.fn(async () => {
        throw new Error('db');
      }),
      definir: jest.fn(async () => {
        throw new Error('db');
      }),
      criarSeAusente: jest.fn(),
    };
    const trava = new TravaForcaBrutaLeitor(quebrado, () => ({}));
    (trava as any).logger = { warn: jest.fn() };
    expect(await trava.travado(1)).toBe(false);
    expect(await trava.registrarDesconhecida({ id: 1, id_condominio: 1 }, 'X')).toBe(false);
  });

  it('durante a trava, no máximo um evento a cada 30 s por leitor', () => {
    const m = montar();
    expect(m.trava.gravarEventoTravado(42)).toBe(true);
    expect(m.trava.gravarEventoTravado(42)).toBe(false);
    expect(m.trava.gravarEventoTravado(43)).toBe(true);
    m.avancar(31_000);
    expect(m.trava.gravarEventoTravado(42)).toBe(true);
  });
});
