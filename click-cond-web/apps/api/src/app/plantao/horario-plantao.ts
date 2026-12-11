import { agoraEmBrasilia, paraMinutos } from '../interfone/destino-portaria';

/** Por que a IA precisa de uma pessoa (cada responsável escolhe quais motivos atende). */
export type MotivoResponsavel = 'emergencia' | 'condominio' | 'sem_resposta' | 'alarmes';

export const PAPEIS_RESPONSAVEL = ['sindico', 'subsindico', 'zelador', 'administradora', 'seguranca', 'outro'] as const;

export interface JanelaPlantao {
  /** Dígitos 0 (domingo) a 6 (sábado). */
  dias: string;
  hora_inicio: string | null;
  hora_fim: string | null;
}

/**
 * Está de plantão agora? Horas vazias = o dia todo. Fim menor que o início atravessa a
 * meia-noite: a madrugada conta como continuação do dia anterior (sexta 22h-06h cobre o sábado 02h).
 */
export function dentroDoPlantao(j: JanelaPlantao, agora: Date): boolean {
  const { diaSemana, minutos } = agoraEmBrasilia(agora);
  const temDia = (d: number) => (j.dias ?? '').includes(String(d));
  if (!j.hora_inicio || !j.hora_fim) return temDia(diaSemana);
  const ini = paraMinutos(j.hora_inicio);
  const fim = paraMinutos(j.hora_fim);
  if (ini === null || fim === null || ini === fim) return false;
  if (ini < fim) return temDia(diaSemana) && minutos >= ini && minutos < fim;
  return (temDia(diaSemana) && minutos >= ini) || (temDia((diaSemana + 6) % 7) && minutos < fim);
}

export interface ResponsavelEntrada {
  id_user: number;
  papel: string;
  ordem: number;
  emergencia: boolean;
  condominio: boolean;
  sem_resposta: boolean;
  alarmes: boolean;
  dias: string;
  hora_inicio: string | null;
  hora_fim: string | null;
  ativo: boolean;
}

const MAX_RESPONSAVEIS = 10;

export function validarResponsaveis(
  lista: unknown,
): { ok: true; itens: ResponsavelEntrada[] } | { ok: false; mensagem: string } {
  const erro = (mensagem: string) => ({ ok: false as const, mensagem });
  if (!Array.isArray(lista)) return erro('Lista de responsáveis inválida.');
  if (lista.length > MAX_RESPONSAVEIS) return erro(`No máximo ${MAX_RESPONSAVEIS} responsáveis por condomínio.`);
  const vistos = new Set<number>();
  const itens: ResponsavelEntrada[] = [];
  for (const bruto of lista) {
    const r = (bruto ?? {}) as Record<string, any>;
    if (!Number.isInteger(r.id_user) || r.id_user <= 0) return erro('Responsável inválido.');
    if (vistos.has(r.id_user)) return erro('Responsável repetido na lista.');
    vistos.add(r.id_user);
    if (!(PAPEIS_RESPONSAVEL as readonly string[]).includes(r.papel)) return erro('Papel inválido.');
    if (!Number.isInteger(r.ordem) || r.ordem < 0 || r.ordem > 99) return erro('Ordem inválida (0 a 99).');
    for (const flag of ['emergencia', 'condominio', 'sem_resposta', 'alarmes', 'ativo']) {
      if (typeof r[flag] !== 'boolean') return erro(`Campo ${flag} inválido.`);
    }
    if (typeof r.dias !== 'string' || !/^[0-6]{1,7}$/.test(r.dias) || new Set(r.dias).size !== r.dias.length) {
      return erro('Dias da semana inválidos.');
    }
    const ini = r.hora_inicio ?? null;
    const fim = r.hora_fim ?? null;
    if ((ini === null) !== (fim === null)) return erro('Informe o início e o fim do plantão, ou nenhum dos dois.');
    if (ini !== null) {
      const mi = typeof ini === 'string' ? paraMinutos(ini) : null;
      const mf = typeof fim === 'string' ? paraMinutos(fim) : null;
      if (mi === null || mf === null || mi >= 1440) return erro('Horário do plantão inválido.');
      if (mi === mf) return erro('O início e o fim do plantão não podem ser iguais.');
    }
    itens.push({
      id_user: r.id_user,
      papel: r.papel,
      ordem: r.ordem,
      emergencia: r.emergencia,
      condominio: r.condominio,
      sem_resposta: r.sem_resposta,
      alarmes: r.alarmes,
      dias: r.dias,
      hora_inicio: ini,
      hora_fim: fim,
      ativo: r.ativo,
    });
  }
  return { ok: true, itens };
}
