import { agruparEventosRuidosos } from './dashboard.service';

/**
 * Varredura do console 30/11: o card "Últimos eventos" enchia de offline/online do mesmo
 * dispositivo (flaps de poucos segundos) e de tentativas negadas repetidas da mesma pessoa.
 */
describe('agruparEventosRuidosos', () => {
  const t = (s: string) => new Date(`2026-11-30T${s}-03:00`).toISOString();
  const disp = (id: number, nome: string, on: boolean, hora: string) => ({
    tipo: 'Dispositivo',
    descricao: `O dispositivo "${nome}" ${on ? 'voltou a ficar online' : 'ficou offline'}.`,
    quando: t(hora),
    direcao: on ? ('online' as const) : ('offline' as const),
    detalhes: { id, nome: 'Dispositivos', status: on ? 'Online' : 'Offline' },
  });
  const negado = (id: number, nome: string, hora: string) => ({
    tipo: 'Acesso Facial',
    descricao: `${nome} (Sem visita/autorização ativa) tentou acesso (negado) pelo terminal facial`,
    quando: t(hora),
    direcao: 'negado' as const,
    detalhes: { id, nome },
  });

  it('offline e online do mesmo dispositivo com menos de 60 s viram "oscilou (Ns)"', () => {
    const r = agruparEventosRuidosos([disp(2, 'Portão', true, '11:45:52'), disp(1, 'Portão', false, '11:45:18')]);
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe('O dispositivo "Portão" oscilou (34s)');
    expect(r[0].quando).toBe(t('11:45:52'));
  });

  it('dono 12/12: queda de menos de 30 s que já voltou online some do painel', () => {
    expect(agruparEventosRuidosos([disp(2, 'Portão', true, '11:45:18'), disp(1, 'Portão', false, '11:45:18')])).toEqual([]);
    expect(agruparEventosRuidosos([disp(2, 'Portão', true, '11:45:47'), disp(1, 'Portão', false, '11:45:18')])).toEqual([]);
    const outros = agruparEventosRuidosos([
      negado(9, 'Ana', '11:46:00'), disp(2, 'Portão', true, '11:45:22'), disp(1, 'Portão', false, '11:45:18'),
    ]);
    expect(outros.map((e) => e.tipo)).toEqual(['Acesso Facial']);
  });

  it('30 s ou mais continua aparecendo', () => {
    const r = agruparEventosRuidosos([disp(2, 'Portão', true, '11:45:48'), disp(1, 'Portão', false, '11:45:18')]);
    expect(r[0].descricao).toBe('O dispositivo "Portão" oscilou (30s)');
  });

  it('quatro oscilações seguidas viram um evento só, com o tempo total', () => {
    const r = agruparEventosRuidosos([
      disp(4, 'Portão', true, '09:53:10'), disp(3, 'Portão', false, '09:53:00'),
      disp(2, 'Portão', true, '09:52:50'), disp(1, 'Portão', false, '09:52:40'),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe('O dispositivo "Portão" oscilou (30s)');
  });

  it('intervalo de 60 s ou mais não agrupa, nem dispositivos diferentes', () => {
    const r = agruparEventosRuidosos([
      disp(2, 'Portão', true, '11:46:18'), disp(1, 'Portão', false, '11:45:18'),
      disp(4, 'Garagem', true, '12:00:05'), disp(3, 'Portão', false, '12:00:00'),
    ]);
    expect(r).toHaveLength(4);
  });

  it('tentativas negadas da mesma pessoa em até 5 min viram "N tentativas negadas"', () => {
    const r = agruparEventosRuidosos([
      negado(3, 'Vinicius', '09:32:00'), negado(2, 'Vinicius', '09:31:00'), negado(1, 'Vinicius', '09:30:00'),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe('Vinicius — 3 tentativas negadas (Sem visita/autorização ativa)');
    expect(r[0].quando).toBe(t('09:32:00'));
  });

  it('pessoas diferentes ou intervalo maior que 5 min ficam separados; ordem decrescente se mantém', () => {
    const r = agruparEventosRuidosos([
      negado(3, 'Ana', '09:40:00'), negado(2, 'Vinicius', '09:31:00'), negado(1, 'Vinicius', '09:20:00'),
    ]);
    expect(r).toHaveLength(3);
    expect(r.map((e) => e.quando)).toEqual([t('09:40:00'), t('09:31:00'), t('09:20:00')]);
  });
});

describe('agruparEventosRuidosos — oscilação (teto e último estado)', () => {
  const t = (s: string) => new Date(`2026-11-30T${s}-03:00`).toISOString();
  const disp = (id: number, on: boolean, seg: number) => ({
    tipo: 'Dispositivo',
    descricao: `O dispositivo "Portão" ${on ? 'voltou a ficar online' : 'ficou offline'}.`,
    quando: t(`10:${String(Math.floor(seg / 60)).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`),
    direcao: on ? ('online' as const) : ('offline' as const),
    detalhes: { id, nome: 'Dispositivos', status: on ? 'Online' : 'Offline' },
  });

  it('oscilação curta que termina offline continua aparecendo', () => {
    const r = agruparEventosRuidosos([disp(3, false, 4), disp(2, true, 2), disp(1, false, 0)]);
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe('O dispositivo "Portão" oscilou (4s) e segue offline');
  });

  it('termina offline: "e segue offline", direção e status offline', () => {
    const r = agruparEventosRuidosos([disp(3, false, 20), disp(2, true, 10), disp(1, false, 0)]);
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe('O dispositivo "Portão" oscilou (20s) e segue offline');
    expect(r[0].direcao).toBe('offline');
    expect(r[0].detalhes.status).toBe('Offline');
  });

  it('dois offline seguidos não são oscilação', () => {
    expect(agruparEventosRuidosos([disp(2, false, 10), disp(1, false, 0)])).toHaveLength(2);
  });

  it('rede ruim longa: cada grupo tem no máximo 10 min', () => {
    const evs = Array.from({ length: 30 }, (_, i) => disp(i, i % 2 === 1, i * 50));
    const r = agruparEventosRuidosos(evs.reverse());
    expect(r.length).toBeGreaterThan(1);
    for (const e of r) {
      const m = /\((\d+)s\)/.exec(e.descricao);
      if (m) expect(Number(m[1])).toBeLessThanOrEqual(600);
    }
  });
});

describe('agruparEventosRuidosos — negados por pessoa', () => {
  const t = (s: string) => new Date(`2026-11-30T${s}-03:00`).toISOString();
  const neg = (id: number, nome: string, hora: string, motivo = 'Sem visita') => ({
    tipo: 'Acesso Facial',
    descricao: `${nome} (${motivo}) tentou acesso (negado) pelo terminal facial`,
    quando: t(hora),
    direcao: 'negado' as const,
    detalhes: { id, nome },
  });
  const pessoas: Record<number, string | null> = { 1: 'morador:10', 2: 'morador:10', 3: 'morador:11', 4: 'morador:11', 5: null, 6: null, 7: 'visitante:1', 8: 'visitante:1' };
  const ident = (e: any) => pessoas[e.detalhes.id] ?? null;

  it('homônimos com ids diferentes não se fundem', () => {
    const r = agruparEventosRuidosos([neg(4, 'Ana Silva', '09:02:00'), neg(3, 'Ana Silva', '09:01:00'), neg(2, 'Ana Silva', '09:00:30'), neg(1, 'Ana Silva', '09:00:00')], ident);
    expect(r).toHaveLength(2);
    expect(r.every((e) => /2 tentativas negadas/.test(e.descricao))).toBe(true);
  });

  it('"Desconhecido" e rosto sem pessoa nunca agrupam', () => {
    expect(agruparEventosRuidosos([neg(8, 'Desconhecido', '09:02:00'), neg(7, 'Desconhecido', '09:01:00')], ident)).toHaveLength(2);
    expect(agruparEventosRuidosos([neg(6, 'Carlos', '09:02:00'), neg(5, 'Carlos', '09:01:00')], ident)).toHaveLength(2);
  });

  it('motivos diferentes não agrupam', () => {
    expect(agruparEventosRuidosos([neg(2, 'Ana', '09:01:00', 'Fora do horário'), neg(1, 'Ana', '09:00:00', 'Sem visita')], ident)).toHaveLength(2);
  });
});
