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
    const r = agruparEventosRuidosos([disp(2, 'Portão', true, '11:45:22'), disp(1, 'Portão', false, '11:45:18')]);
    expect(r).toHaveLength(1);
    expect(r[0].descricao).toBe('O dispositivo "Portão" oscilou (4s)');
    expect(r[0].quando).toBe(t('11:45:22'));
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
