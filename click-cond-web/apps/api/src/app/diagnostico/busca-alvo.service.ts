import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { TipoAlvo } from './diagnostico.tipos';

export interface Candidato { tipo: TipoAlvo; id: number; rotulo: string }

const MAX_CANDIDATOS = 5;
/** Teto de linhas lidas por consulta (nunca varre a tabela inteira). */
const LIMITE_CONSULTA = 200;
const JANELA_VISITANTE_DIAS = 30;
const JANELA_ENCOMENDA_DIAS = 30;
const JANELA_DELIVERY_DIAS = 2;
const GATILHO_ENCOMENDA = new Set(['encomenda', 'encomendas', 'pacote', 'pacotes', 'caixa', 'caixas']);
const GATILHO_DELIVERY = new Set(['delivery', 'entrega', 'entregas', 'entregador', 'ifood', 'rappi']);
const GATILHO_PORTEIRO = new Set(['porteiro', 'login', 'senha', 'entrar', 'no', 'sistema']);
/** Palavra de interfone + número de unidade: sem tipo, a busca traz a unidade (ficha interfone) antes dos moradores. */
const GATILHO_INTERFONE = new Set(['interfone', 'campainha', 'chamada', 'chamadas', 'toca', 'tocou', 'tocar', 'ligacao', 'atende', 'atendeu', 'autorizacao', 'portao']);
/** Palavras de ligação e ruído de frase: nunca viram termo obrigatório da busca. */
const RUIDO = new Set(['entrega', 'entregas', 'de', 'da', 'do', 'das', 'dos', 'o', 'a', 'os', 'as', 'e', 'em', 'no', 'na', 'para', 'pra', 'nao', 'consegue', 'conseguiu', 'esta', 'ta', 'recebeu', 'chegou', 'aviso', 'morador', 'moradora', 'porteiro', 'porteira', 'login', 'senha', 'entrar', 'sistema', 'encomenda', 'pacote', 'caixa', 'delivery', 'entregador', ...GATILHO_INTERFONE]);
const STATUS_DELIVERY: Record<string, string> = {
  AGENDADA: 'agendada', CHEGOU: 'entregador chegou', AGUARDANDO_AUTORIZACAO: 'aguardando autorização',
  AUTORIZADA: 'autorizada', RETIRADA_NA_PORTARIA: 'retirada na portaria', CONCLUIDA: 'concluída', CANCELADA: 'cancelada', RECUSADA: 'recusada',
};
const dataCurta = (d: unknown): string => {
  const x = d ? new Date(d as any) : null;
  return x && !isNaN(x.getTime()) ? `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}` : '';
};
const PALAVRAS_UNIDADE = new Set(['bloco', 'bl', 'apto', 'ap', 'apartamento', 'unidade', 'casa']);

/** Sem acento, sem caixa, espaços únicos. */
export function normalizar(s: unknown): string {
  return String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

interface Consulta { nome: string[]; apto: string | null; bloco: string | null; pin: string | null }

const ARTIGOS_1_LETRA = new Set(['a', 'o', 'e']);

export function interpretar(texto: string): Consulta {
  // Bloco explícito: "bloco a 106", "bl a", "a106", "a-106" (artigo solto como "a encomenda" nunca é bloco).
  let cru = String(texto ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  let blocoExplicito: string | null = null;
  cru = cru.replace(/\b(?:bloco|bl)\s+([a-z])\b/, (_m, l) => { blocoExplicito = l; return ' '; });
  cru = cru.replace(/\b([a-z])-?(\d{1,5})\b/, (_m, l, n) => { blocoExplicito = blocoExplicito ?? l; return ` ${n} `; });
  const toks = normalizar(cru).split(' ').filter(Boolean).filter((t) => !PALAVRAS_UNIDADE.has(t));
  const pin = toks.find((t) => /^\d{6}$/.test(t)) ?? null;
  const resto = toks.filter((t) => t !== pin);
  const apto = resto.find((t) => /^\d{1,5}$/.test(t)) ?? null;
  let bloco: string | null = null;
  let nome = resto.filter((t) => !/^\d+$/.test(t));
  if (apto) {
    // "B 204": letra solta (que não seja artigo) junto de um número é bloco, não parte do nome.
    const letra = nome.find((t) => t.length === 1 && !ARTIGOS_1_LETRA.has(t));
    if (letra) { bloco = letra; nome = nome.filter((t) => t !== letra); }
    nome = nome.filter((t) => !(t.length === 1 && ARTIGOS_1_LETRA.has(t)));
  }
  if (blocoExplicito) bloco = blocoExplicito;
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
        const pinOk = !!q.pin && v.codigo_acesso === q.pin && Number(v.liberado) === 1 && v.bloqueado !== 1 && (!v.data_hora_termino || new Date(v.data_hora_termino) >= agora);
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
        select: { id_pessoa: true, codigo_acesso: true, liberado: true, bloqueado: true, is_prestador: true, data_hora_termino: true, pessoa: { select: { id: true, nome: true } }, apartamento: { select: { bloco: true, apto: true } } },
        orderBy: { id: 'desc' },
        take: LIMITE_CONSULTA,
      });
      const vistos = new Set<number>();
      for (const v of rows) {
        const p = v.pessoa;
        if (!p || vistos.has(p.id)) continue;
        const pinOk = !!q.pin && v.codigo_acesso === q.pin && Number(v.liberado) === 1 && v.bloqueado !== 1 && (!v.data_hora_termino || new Date(v.data_hora_termino) >= agora);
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

    // Funcionário da equipe do app (Funcionarios): por nome, depois de prestador.
    if (!q.pin && q.nome.length && (tipo === 'funcionario' || (!tipo && !q.apto))) {
      const rows: any[] = await this.prisma.funcionarios.findMany({
        where: { id_condominio: idCondominio, ...filtroNome },
        select: { id: true, nome: true, funcao: true },
        take: LIMITE_CONSULTA,
      });
      for (const f of rows) {
        if (!nomeCasa(q, f.nome)) continue;
        const funcao = String(f.funcao ?? '').trim();
        add('funcionario', f.id, f.nome, funcao ? `funcionário (${funcao})` : 'funcionário', '', 4);
      }
    }

    // Termos livres de uma consulta depois de tirar as palavras-gatilho (sobra o que filtra de fato).
    const termos = (gatilho: Set<string>) => q.nome.filter((t) => !gatilho.has(t) && !RUIDO.has(t));
    const temGatilho = (gatilho: Set<string>) => q.nome.some((t) => gatilho.has(t));
    const casaPalavra = (ts: string[], ...campos: unknown[]) => {
      const palavras = campos.flatMap((c) => normalizar(c).split(' ')).filter(Boolean);
      return ts.every((t) => palavras.some((p) => p.startsWith(t)));
    };

    // Unidade (ficha interfone): só bloco e apto; sem tipo, só com palavra de interfone, e vem antes dos moradores.
    if (!q.pin && q.apto && (tipo === 'unidade' || (!tipo && temGatilho(GATILHO_INTERFONE)))) {
      const rows: any[] = await this.prisma.apartamentos.findMany({
        where: { id_condominio: idCondominio, apto: { contains: q.apto } },
        select: { id: true, bloco: true, apto: true },
        take: LIMITE_CONSULTA,
      });
      // Com tipo 'unidade' o texto é só a unidade: uma letra solta é o bloco, mesmo "a"/"o"/"e" ("A 106").
      const letras = normalizar(texto).split(' ').filter((t) => /^[a-z]$/.test(t));
      const qu: Consulta = tipo === 'unidade' && !q.bloco && letras.length === 1 ? { ...q, bloco: letras[0] } : q;
      for (const a of rows) {
        if (!unidadeCasa(qu, a.bloco, a.apto)) continue;
        achados.push({ tipo: 'unidade', id: a.id, rotulo: `Unidade ${rotuloUnidade(a.bloco, a.apto)}`, exato: false, pin: false, ordem: -1 });
      }
    }

    if (!q.pin && (tipo === 'encomenda' || (!tipo && temGatilho(GATILHO_ENCOMENDA))) && (q.apto || termos(GATILHO_ENCOMENDA).length)) {
      const ts = termos(GATILHO_ENCOMENDA);
      const desdeEnc = new Date(Date.now() - JANELA_ENCOMENDA_DIAS * 86400000);
      const filtroUn = q.apto ? { destinatario_apto: { contains: q.apto } } : {};
      const base = { id_condominio: idCondominio, recebido_em: { gte: desdeEnc }, ...filtroUn };
      const sel = { id: true, descricao: true, destinatario_apto: true, destinatario_bloco: true, codigo_rastreio: true, status: true, recebido_em: true, retirado_em: true };
      // Recentes (qualquer status) + abertas dos 30 dias: a encomenda parada nunca some atrás das mais novas.
      const [recentes, abertas]: any[][] = await Promise.all([
        this.prisma.encomendas.findMany({ where: base, select: sel, orderBy: { recebido_em: 'desc' }, take: LIMITE_CONSULTA }),
        this.prisma.encomendas.findMany({ where: { id_condominio: idCondominio, ...filtroUn, status: { in: ['Aguardando', 'Esperando'] } }, select: sel, orderBy: { recebido_em: 'desc' }, take: LIMITE_CONSULTA }),
      ]);
      const vistasEnc = new Set<number>();
      for (const e of [...abertas, ...recentes]) {
        if (vistasEnc.has(e.id)) continue;
        const abertaE = e.status === 'Aguardando' || e.status === 'Esperando';
        if (!abertaE && e.recebido_em && new Date(e.recebido_em) < desdeEnc) continue;
        if (!unidadeCasa(q, e.destinatario_bloco, e.destinatario_apto) || !casaPalavra(ts, e.descricao, e.codigo_rastreio)) continue;
        vistasEnc.add(e.id);
        const aberta = e.status === 'Aguardando' || e.status === 'Esperando';
        const quando = e.status === 'Esperando' ? `a chegar, registrada em ${dataCurta(e.recebido_em)}`
          : e.status === 'Aguardando' ? `aguardando desde ${dataCurta(e.recebido_em)}`
          : e.status === 'Retirada' ? `retirada${e.retirado_em ? ' em ' + dataCurta(e.retirado_em) : ''}`
          : `${normalizar(e.status) || 'registrada'} em ${dataCurta(e.recebido_em)}`;
        const un = rotuloUnidade(e.destinatario_bloco, e.destinatario_apto);
        achados.push({ tipo: 'encomenda', id: e.id, rotulo: `Encomenda — ${un ? un + ', ' : ''}${quando}`, exato: false, pin: false, ordem: aberta ? 5 : 6 });
      }
    }

    if (!q.pin && (tipo === 'delivery' || (!tipo && temGatilho(GATILHO_DELIVERY))) && (q.apto || q.nome.length)) {
      // 'delivery'/'entregador' só ligam a busca; ifood/rappi também filtram pela plataforma.
      const filtraPlataforma = q.nome.filter((t) => t === 'ifood' || t === 'rappi' || (!GATILHO_DELIVERY.has(t) && !RUIDO.has(t)));
      const desdeDel = new Date(Date.now() - JANELA_DELIVERY_DIAS * 86400000);
      const rows: any[] = await this.prisma.deliveryAtendimentos.findMany({
        where: { id_condominio: idCondominio, created_at: { gte: desdeDel } },
        select: { id: true, status: true, estabelecimento: true, created_at: true, apartamento: { select: { bloco: true, apto: true } }, entregador: { select: { plataforma: true } } },
        orderBy: { created_at: 'desc' },
        take: LIMITE_CONSULTA,
      });
      for (const d of rows) {
        if (d.created_at && new Date(d.created_at) < desdeDel) continue;
        if (!unidadeCasa(q, d.apartamento?.bloco, d.apartamento?.apto) || !casaPalavra(filtraPlataforma, d.entregador?.plataforma, d.estabelecimento)) continue;
        const plat = String(d.entregador?.plataforma || d.estabelecimento || '').trim();
        const un = unidadeDe(d.apartamento);
        const st = STATUS_DELIVERY[d.status] ?? normalizar(d.status);
        achados.push({ tipo: 'delivery', id: d.id, rotulo: `Delivery${plat ? ' ' + plat : ''} — ${un ? un + ', ' : ''}${st}`, exato: false, pin: false, ordem: 5 });
      }
    }

    if (!q.pin && !q.apto && (tipo === 'porteiro' || (!tipo && (q.nome.some((t) => t === 'porteiro' || t === 'login' || t === 'senha') || (q.nome.includes('entrar') && q.nome.includes('sistema')))))) {
      const ts = termos(GATILHO_PORTEIRO);
      const rows: any[] = await this.prisma.funcionarios_Portaria.findMany({
        where: { id_condominio: idCondominio },
        select: { id: true, nome: true, login: true },
        take: LIMITE_CONSULTA,
      });
      for (const f of rows) {
        if (!casaPalavra(ts, f.nome, f.login) && !ts.every((t) => normalizar(f.login).startsWith(t))) continue;
        achados.push({ tipo: 'porteiro', id: f.id, rotulo: `${f.nome} — porteiro`, exato: !!ts.length && normalizar(f.nome) === ts.join(' '), pin: false, ordem: 5 });
      }
    }

    achados.sort((a, b) => Number(b.pin) - Number(a.pin) || Number(b.exato) - Number(a.exato) || a.ordem - b.ordem);
    return achados.slice(0, MAX_CANDIDATOS).map(({ tipo: t, id, rotulo }) => ({ tipo: t, id, rotulo }));
  }
}
