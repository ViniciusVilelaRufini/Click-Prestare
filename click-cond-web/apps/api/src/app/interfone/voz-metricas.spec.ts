import { InterfoneInternoController } from './interfone-interno.controller';
import { InterfoneEscutaInternoController } from './interfone-escuta-interno.controller';
import { emfBatimentoVoz, emfEscutaFim, emfMinutosIa } from './voz-metricas';

/**
 * Observabilidade do voz (frente INFRA, 30/11): o batimento por minuto do serviço de voz vira métricas EMF
 * (CloudWatch, `Prestare/Interfone`) — o alarme de dados ausentes do `VozBatimento` pega o voz parado ou
 * sem caminho até a API; IA lotada e fim de escuta com erro também viram métrica.
 */
describe('métricas EMF do voz', () => {
  it('batimento: VozBatimento=1 + ativas, sessões de IA, escutas, ARI e contadores, sem dimensão', () => {
    const emf = emfBatimentoVoz(
      { ativas: 3, sessoes_ia: 1, escutas: 2, ari: true, drenando: false, ia_lotada: 2, escuta_erro: 1, escuta_lotada: 0 },
      1_800_000_000_000,
    );
    expect(emf._aws.Timestamp).toBe(1_800_000_000_000);
    expect(emf._aws.CloudWatchMetrics[0].Namespace).toBe('Prestare/Interfone');
    expect(emf._aws.CloudWatchMetrics[0].Dimensions).toEqual([[]]);
    expect(emf._aws.CloudWatchMetrics[0].Metrics.map((m: any) => m.Name).sort()).toEqual(
      ['VozAriConectada', 'VozBatimento', 'VozChamadasAtivas', 'VozDrenando', 'VozEscutaLotada', 'VozEscutas', 'VozEscutaErro', 'VozIaLotada', 'VozSessoesIa'].sort(),
    );
    expect(emf).toMatchObject({
      VozBatimento: 1,
      VozChamadasAtivas: 3,
      VozSessoesIa: 1,
      VozEscutas: 2,
      VozAriConectada: 1,
      VozDrenando: 0,
      VozIaLotada: 2,
      VozEscutaErro: 1,
      VozEscutaLotada: 0,
    });
  });

  it('batimento com corpo ruim: números inválidos viram 0 (nunca NaN/negativo), ARI só com true', () => {
    const emf = emfBatimentoVoz({ ativas: -1, sessoes_ia: 'x', escutas: 1e9, ari: 'true', ia_lotada: 2.7 } as any, 1);
    expect(emf).toMatchObject({ VozChamadasAtivas: 0, VozSessoesIa: 0, VozEscutas: 10_000, VozAriConectada: 0, VozIaLotada: 2 });
  });

  it('batimento com cert_dias: VozCertificadoDias (alarme < 20); sem o campo, a métrica não sai', () => {
    const com = emfBatimentoVoz({ ativas: 0, cert_dias: 19 }, 1);
    expect(com).toMatchObject({ VozCertificadoDias: 19 });
    expect(com._aws.CloudWatchMetrics[0].Metrics.map((m: any) => m.Name)).toContain('VozCertificadoDias');
    const sem = emfBatimentoVoz({ ativas: 0 }, 1);
    expect(sem).not.toHaveProperty('VozCertificadoDias');
    expect(sem._aws.CloudWatchMetrics[0].Metrics.map((m: any) => m.Name)).not.toContain('VozCertificadoDias');
  });

  it('fim de escuta: erro e lotada viram métrica; fim normal não', () => {
    expect(emfEscutaFim('erro', 5, 9)).toMatchObject({ EscutaFimErro: 1, chamada: 9 });
    expect(emfEscutaFim('lotada', 5, 9)).toMatchObject({ EscutaLotada: 1 });
    for (const m of ['chamada', 'tempo', 'porteiro', undefined, 'qualquer']) expect(emfEscutaFim(m, 5, 9)).toBeNull();
  });

  it('minutos de IA por condomínio: métrica com dimensão condominio e cota estourada', () => {
    const emf = emfMinutosIa({ condominio: 4, minutosHoje: 31.5, cotaMinutos: 30 }, 2);
    expect(emf._aws.CloudWatchMetrics[0].Dimensions).toEqual([['condominio']]);
    expect(emf).toMatchObject({ IaMinutosDia: 31.5, IaCotaEstourada: 1, condominio: '4' });
    expect(emfMinutosIa({ condominio: 4, minutosHoje: 3, cotaMinutos: 30 }, 2)).toMatchObject({ IaCotaEstourada: 0 });
  });
});

describe('rotas', () => {
  const antes = process.env['VOZ_INTERNAL_TOKEN'];
  beforeEach(() => (process.env['VOZ_INTERNAL_TOKEN'] = 'tok'));
  afterAll(() => {
    if (antes === undefined) delete process.env['VOZ_INTERNAL_TOKEN'];
    else process.env['VOZ_INTERNAL_TOKEN'] = antes;
  });

  it('POST interno/interfone/voz/batimento: exige x-voz-token, no-store, escreve uma linha EMF', () => {
    const c = new InterfoneInternoController({} as any);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      expect(() => c.batimento(undefined, { ativas: 1 })).toThrow();
      expect(log).not.toHaveBeenCalled();
      expect(c.batimento('tok', { ativas: 1, ari: true })).toEqual({ ok: true });
      expect(log).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(log.mock.calls[0][0]))).toMatchObject({ VozBatimento: 1, VozChamadasAtivas: 1, VozAriConectada: 1 });
    } finally {
      log.mockRestore();
    }
    const h = Reflect.getMetadata('__headers__', (InterfoneInternoController.prototype as any).batimento) ?? [];
    expect(h).toContainEqual({ name: 'Cache-Control', value: 'no-store' });
    expect(Reflect.getMetadata('path', (InterfoneInternoController.prototype as any).batimento)).toBe('voz/batimento');
  });

  it('fim da escuta com erro escreve a métrica EscutaFimErro e segue para o serviço', async () => {
    const escuta = { fim: jest.fn(async () => ({ ok: true })) };
    const c = new InterfoneEscutaInternoController(escuta as any);
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await c.fim('tok', 9, { motivo: 'erro' });
      await c.fim('tok', 9, { motivo: 'chamada' });
      const linhas = log.mock.calls.map((a) => JSON.parse(String(a[0])));
      expect(linhas).toHaveLength(1);
      expect(linhas[0]).toMatchObject({ EscutaFimErro: 1, chamada: 9 });
      expect(escuta.fim).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
    }
  });
});
