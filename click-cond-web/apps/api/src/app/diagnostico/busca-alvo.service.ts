import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TipoAlvo } from './diagnostico.tipos';

export interface Candidato { tipo: TipoAlvo; id: number; rotulo: string }

const MAX_CANDIDATOS = 5;
/** Teto de linhas lidas por consulta (nunca varre a tabela inteira). */
const LIMITE_CONSULTA = 200;
const JANELA_VISITANTE_DIAS = 30;
const PALAVRAS_UNIDADE = new Set(['bloco', 'bl', 'apto', 'ap', 'apartamento', 'unidade', 'casa']);

/** Sem acento, sem caixa, espaços únicos. */
export function normalizar(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

interface Consulta { nome: string[]; apto: string | null; bloco: string | null; pin: string | null }

export function interpretar(texto: string): Consulta {
  const toks = normalizar(texto).split(' ').filter(Boolean).filter((t) => !PALAVRAS_UNIDADE.has(t));
  const pin = toks.find((t) => /^\d{6}$/.test(t)) ?? null;
  const resto = toks.filter((t) => t !== pin);
  const apto = resto.find((t) => /^\d{1,5}$/.test(t)) ?? null;
  let bloco: string | null = null;
  let nome = resto.filter((t) => !/^\d+$/.test(t));
  if (apto) {
    // "A 204": letra solta junto de um número é bloco, não parte do nome.
    const letra = nome.find((t) => t.length === 1);
    if (letra) { bloco = letra; nome = nome.filter((t) => t !== letra); }
  }
  return { nome, apto, bloco, pin };
}

const unidadeCasa = (q: Consulta, bloco?: string | null, apto?: string | null): boolean => {
  if (!q.apto) return true;
  if (!normalizar(apto).split(' ').includes(q.apto)) return false;
  if (q.bloco) {
    const b = normalizar(bloco).split(' ');
    return b[b.length - 1] === q.bloco;
  }
  return true;
};
const rotuloUnidade = (bloco?: string | null, apto?: string | null): string =>
  [bloco, apto].map((x) => (x ?? '').trim()).filter(Boolean).join(' ');
/** Cada termo começa alguma palavra do nome ("ana" casa "Ana Souza" e "Anabela", não "Mariana"). */
const nomeCasa = (q: Consulta, nome: string): boolean => {
  const palavras = normalizar(nome).split(' ').filter(Boolean);
  return q.nome.every((t) => palavras.some((p) => p.startsWith(t)));
};

interface Achado extends Candidato { exato: boolean; pin: boolean; ordem: number }

/** Acha pessoa/aparelho do condomínio pelo que o porteiro disse. Só leitura. */
@Injectable()
export class BuscaAlvoService {
  constructor(private readonly prisma: PrismaService) {}

  async buscar(idCondominio: number, texto: string, tipo?: TipoAlvo): Promise<Candidato[]> {
    const q = interpretar(String(texto ?? ''));
    if (!q.nome.length && !q.apto && !q.pin) return [];
    const quer = (t: TipoAlvo) => !tipo || tipo === t;
    const achados: Achado[] = [];
    const exato = (nome: string) => !!q.nome.length && normalizar(nome) === q.nome.join(' ');
    const add = (tipoA: TipoAlvo, id: number, nome: string, desc: string, unidade: string, ordem: number, pin = false) =>
      achados.push({ tipo: tipoA, id, rotulo: `${nome} — ${desc}${unidade ? ', ' + unidade : ''}`, exato: exato(nome), pin, ordem });
    const filtroNome = q.nome.length ? { nome: { contains: [...q.nome].sort((a, b) => b.length - a.length)[0] } } : {};
    const filtroApto = q.apto && !q.nome.length ? { apartamento: { contains: q.apto } } : {};
    const desde = new Date(Date.now() - JANELA_VISITANTE_DIAS * 86400000);
    const agora = new Date();
    const unidadeDe = (a: any) => rotuloUnidade(a?.bloco, a?.apto);

    if (quer('morador') && (q.nome.length || q.apto)) {
      const rows: any[] = await this.prisma.moradores.findMany({
        where: { id_condominio: idCondominio, ...filtroNome, ...filtroApto },
        select: { id: true, nome: true, tipo: true, bloco: true, apartamento: true },
        take: LIMITE_CONSULTA,
      });
      for (const m of rows) {
        if (!nomeCasa(q, m.nome) || !unidadeCasa(q, m.bloco, m.apartamento)) continue;
        const t = normalizar(m.tipo);
        add('morador', m.id, m.nome, t && t !== 'morador' ? `morador (${t})` : 'morador', rotuloUnidade(m.bloco, m.apartamento), 0);
      }
    }

    if (quer('visitante') && (q.nome.length || q.apto || q.pin)) {
      const rows: any[] = await this.prisma.visitantes.findMany({
        where: {
          id_condominio: idCondominio,
          OR: [{ created_at: { gte: desde } }, { data_hora_termino: { gte: desde } }, { data_entrada: { gte: desde } }],
          ...(q.pin ? { codigo_acesso: q.pin } : filtroNome),
        },
        select: { id: true, nome: true, codigo_acesso: true, liberado: true, bloqueado: true, data_hora_termino: true, apartamento: { select: { bloco: true, apto: true } } },
        take: LIMITE_CONSULTA,
      });
      for (const v of rows) {
        const pinOk = !!q.pin && v.codigo_acesso === q.pin && v.bloqueado !== 1 && (!v.data_hora_termino || new Date(v.data_hora_termino) >= agora);
        if (q.pin) { if (!pinOk) continue; }
        else if (!nomeCasa(q, v.nome) || !unidadeCasa(q, v.apartamento?.bloco, v.apartamento?.apto)) continue;
        add('visitante', v.id, v.nome, 'visitante', unidadeDe(v.apartamento), 1, pinOk);
      }
    }

    // Visitantes/prestadores novos vivem em Pessoas+Visitas: 'visitante' e 'prestador' também consultam aqui (candidato segue tipo 'pessoa').
    if ((quer('pessoa') || quer('visitante') || quer('prestador')) && (q.nome.length || q.apto || q.pin)) {
      const rows: any[] = await this.prisma.visitas.findMany({
        where: {
          id_condominio: idCondominio,
          ...(q.pin ? { codigo_acesso: q.pin } : { pessoa: filtroNome }),
        },
        select: { id_pessoa: true, codigo_acesso: true, bloqueado: true, is_prestador: true, data_hora_termino: true, pessoa: { select: { id: true, nome: true } }, apartamento: { select: { bloco: true, apto: true } } },
        orderBy: { id: 'desc' },
        take: LIMITE_CONSULTA,
      });
      const vistos = new Set<number>();
      for (const v of rows) {
        const p = v.pessoa;
        if (!p || vistos.has(p.id)) continue;
        const pinOk = !!q.pin && v.codigo_acesso === q.pin && v.bloqueado !== 1 && (!v.data_hora_termino || new Date(v.data_hora_termino) >= agora);
        if (q.pin) { if (!pinOk) continue; }
        else if (!nomeCasa(q, p.nome) || !unidadeCasa(q, v.apartamento?.bloco, v.apartamento?.apto)) continue;
        vistos.add(p.id);
        add('pessoa', p.id, p.nome, v.is_prestador === 1 ? 'prestador' : 'visitante', unidadeDe(v.apartamento), 2, pinOk);
      }
      if (!q.pin && !q.apto && q.nome.length) {
        const sem: any[] = await this.prisma.pessoas.findMany({
          where: { id_condominio: idCondominio, ...filtroNome },
          select: { id: true, nome: true },
          take: LIMITE_CONSULTA,
        });
        for (const p of sem) if (!vistos.has(p.id) && nomeCasa(q, p.nome)) { vistos.add(p.id); add('pessoa', p.id, p.nome, 'visitante', '', 2); }
      }
    }

    if (quer('prestador') && !q.pin && (q.nome.length || q.apto)) {
      const rows: any[] = await this.prisma.prestadores_servico.findMany({
        where: { id_condominio: idCondominio, ...filtroNome },
        select: { id: true, nome: true, apartamento: { select: { bloco: true, apto: true } } },
        take: LIMITE_CONSULTA,
      });
      for (const p of rows) {
        if (!nomeCasa(q, p.nome) || !unidadeCasa(q, p.apartamento?.bloco, p.apartamento?.apto)) continue;
        add('prestador', p.id, p.nome, 'prestador', unidadeDe(p.apartamento), 3);
      }
    }

    if (quer('aparelho') && !q.pin && !q.apto && q.nome.length) {
      const rows: any[] = await this.prisma.facial_Devices.findMany({
        where: { id_condominio: idCondominio, ...filtroNome },
        select: { id: true, nome: true },
        take: LIMITE_CONSULTA,
      });
      for (const d of rows) if (nomeCasa(q, d.nome)) add('aparelho', d.id, d.nome, 'aparelho', '', 4);
    }

    achados.sort((a, b) => Number(b.pin) - Number(a.pin) || Number(b.exato) - Number(a.exato) || a.ordem - b.ordem);
    return achados.slice(0, MAX_CANDIDATOS).map(({ tipo: t, id, rotulo }) => ({ tipo: t, id, rotulo }));
  }
}
