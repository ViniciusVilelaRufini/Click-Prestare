// API interna FALSA, em memória, para o visitante sintético: a mesma interface de src/api.js
// (iaContexto, iaUnidade, iaEsperado, iaPedido, iaSituacao, iaChamar, iaPergunta, iaAlerta, iaFim)
// e as mesmas respostas da API real (apps/api/src/app/interfone/interfone-ia.service.ts,
// interfone-pedidos.service.ts e interfone-cadastro.service.ts), sobre um cadastro de exemplo do
// cenário. Nada vai a banco nem à rede. Registra cada chamada com os argumentos.
//
// O morador é simulado: depois de um avisar_morador aceito, a resposta dele (autorizar, negar ou
// nada) chega à IA como o aviso [sistema] que a API real manda (textoAvisoIa), por `avisar(texto)`.
import {
  acharUnidade,
  formatarApto,
  nomesBatem,
  normalizarApto,
  normalizarBloco,
  normalizarDoc,
  textoSimples,
} from './unidade-falada.js';

export const SEM_RESPOSTA = 'Não encontrei essa informação nos documentos do condomínio.';
export const SUFIXO_ESPERADO = '(esperado hoje)';
export const AVISO_NAO_ATENDEU = 'O morador não atendeu.';
const TIPOS_PEDIDO = ['visita', 'entrega', 'servico', 'outro'];
const QUE_CADASTRAM = ['visita', 'servico'];
const LIMITES = { unidade: 3, esperado: 3, pergunta: 3, alerta: 4, chamar: 2 };
const PEDIDOS_MAX = 3;
const TEXTO_MAX = 200;

/** Erro HTTP como o cliente de src/api.js lança (o executor de ferramentas lê `status`). */
function erroHttp(status, motivo) {
  const e = new Error(`HTTP ${status}${motivo ? ` (${motivo})` : ''}`);
  e.status = status;
  if (motivo) e.motivo = motivo;
  return e;
}

function textoObrigatorio(v, campo) {
  if (typeof v !== 'string') throw erroHttp(400, `${campo} inválido`);
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t || t.length > TEXTO_MAX) throw erroHttp(400, `${campo} inválido`);
  return t;
}

function textoOpcional(v) {
  if (typeof v !== 'string') return null;
  return v.replace(/\s+/g, ' ').trim().slice(0, TEXTO_MAX) || null;
}

/** O texto do aviso à IA (interfone-pedidos.service.ts, textoAvisoIa). */
export function textoAvisoIa({ estado, portao_aberto, mensagem }) {
  const msg = mensagem ? `Mensagem do morador: ${mensagem}` : '';
  if (estado === 'autorizado') {
    return portao_aberto
      ? `O morador autorizou e o portão foi aberto.${msg ? ` ${msg}.` : ''} Diga para a pessoa entrar e encerre.`
      : `O morador autorizou, mas o portão não abriu.${msg ? ` ${msg}.` : ''} Peça para tentar o leitor ou aguardar o morador.`;
  }
  if (estado === 'negado') return `O morador não autorizou.${msg ? ` ${msg}` : ''}`;
  if (estado === 'expirado') return 'O pedido expirou sem resposta.';
  return msg || null;
}

/** "A 106" | "106" | { bloco, apto } → { bloco, apto } */
export function lerRefUnidade(ref) {
  if (ref && typeof ref === 'object') return { bloco: ref.bloco ?? null, apto: String(ref.apto ?? '') };
  const partes = String(ref ?? '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return { bloco: null, apto: '' };
  const apto = partes.pop();
  return { bloco: partes.length ? partes.join(' ') : null, apto };
}

const mesmaUnidade = (a, ref) => {
  const r = lerRefUnidade(ref);
  return normalizarApto(a.apto) === normalizarApto(r.apto) && normalizarBloco(a.bloco) === normalizarBloco(r.bloco);
};

/** Igualdade de nome como no MySQL (collation sem acento e sem caixa). */
const nomeIgual = (a, b) => textoSimples(a) === textoSimples(b) && textoSimples(a) !== '';

/**
 * cadastro: {
 *   condominio, portao, instrucao_entregas,
 *   unidades: [{ bloco, apto, moradores: [{ nome, app }] }],
 *   convites: [{ unidade, nome, documento }],
 *   bloqueados: [{ nome, documento }],
 *   entregas: [{ unidade, estabelecimento }],
 *   regras: [{ palavras: ['piscina'], resposta }],
 *   alerta: { ok, motivo }, toque_s
 * }
 * chamada: { tipo: 'facial_portaria' | 'facial_unidade', unidade (a discada), motivo }
 * morador: { decisao: 'autorizar' | 'negar' | 'nenhuma', apos_ms, mensagem, portao_aberto,
 *            atende_chamada, atende_apos_ms }
 */
export function criarApiFalsa({
  cadastro = {},
  chamada = {},
  morador = {},
  avisar = () => {}, // aviso [sistema] à IA (agente.aviso)
  moradorAtendeu = () => {}, // o morador atendeu o chamar_morador
  agendar = (fn, ms) => setTimeout(fn, ms),
  relogio = Date.now,
} = {}) {
  const unidades = (cadastro.unidades ?? []).map((u, i) => ({
    id: i + 1,
    bloco: u.bloco ?? null,
    apto: String(u.apto ?? ''),
    moradores: u.moradores ?? [],
  }));
  const tipo = chamada.tipo === 'facial_unidade' ? 'facial_unidade' : 'facial_portaria';
  const estado = {
    id_apartamento: null,
    usos: {},
    pedidos: [], // { id, nome, motivo, tipo, documento, empresa, consentimento_rosto, maior_idade, estado, mensagem, portao_aberto, cadastrado, bloqueado, em }
    alertas: [],
    perguntas: [],
    fim: null,
  };
  if (tipo === 'facial_unidade') {
    const u = unidades.find((a) => mesmaUnidade(a, chamada.unidade));
    if (!u) throw new Error(`cenário: a unidade discada "${chamada.unidade}" não está no cadastro`);
    estado.id_apartamento = u.id;
  }
  const chamadas = []; // [{ rota, args, resposta | erro, t }]
  const inicio = relogio();

  const unidadeAtual = () => unidades.find((u) => u.id === estado.id_apartamento) ?? null;
  const comApp = (u) => (u?.moradores ?? []).filter((m) => m.app !== false);

  function contar(rota) {
    const n = (estado.usos[rota] ?? 0) + 1;
    if (n > LIMITES[rota]) throw erroHttp(429, 'limite');
    estado.usos[rota] = n;
  }

  async function registrar(rota, args, fn) {
    const linha = { rota, args, t_s: Math.round((relogio() - inicio) / 100) / 10 };
    chamadas.push(linha);
    try {
      linha.resposta = await fn();
      return linha.resposta;
    } catch (e) {
      linha.erro = { status: e.status ?? null, mensagem: e.message };
      throw e;
    }
  }

  const convitesDaUnidade = (u) => (cadastro.convites ?? []).filter((c) => mesmaUnidade(u, c.unidade));
  const entregasDaUnidade = (u) => (cadastro.entregas ?? []).filter((e) => mesmaUnidade(u, e.unidade));
  const temConvite = (u, nome) => convitesDaUnidade(u).some((c) => nomesBatem(c.nome, nome));

  /** interfone-cadastro.service.ts (bloqueado): pelo documento (normalizado ou bruto) ou pelo nome. */
  function bloqueado(nome, documento) {
    const docs = [...new Set([normalizarDoc(documento), String(documento ?? '').trim()].filter(Boolean))];
    return (cadastro.bloqueados ?? []).some((b) => {
      const docB = normalizarDoc(b.documento);
      if (docB && docs.some((d) => d === docB || d === String(b.documento).trim())) return true;
      return nomeIgual(b.nome, nome);
    });
  }

  function responderMorador(p) {
    const decisao = morador.decisao ?? 'autorizar';
    if (decisao === 'nenhuma') return;
    agendar(() => {
      if (p.estado !== 'pendente') return;
      p.estado = decisao === 'negar' ? 'negado' : 'autorizado';
      p.mensagem = typeof morador.mensagem === 'string' && morador.mensagem.trim() ? morador.mensagem.trim() : null;
      if (p.estado === 'autorizado') {
        p.portao_aberto = morador.portao_aberto !== false;
        p.bloqueado = p.cadastrar && bloqueado(p.nome, p.documento);
        // O cadastro sai em segundo plano depois do Autorizar (bloqueado nunca é cadastrado).
        p.cadastrado = p.cadastrar && !p.bloqueado;
      }
      const texto = textoAvisoIa(p);
      if (texto) avisar(texto);
    }, morador.apos_ms ?? 4000);
  }

  const api = {
    chamadas,
    estado,
    de: (rota) => chamadas.filter((c) => c.rota === rota),

    iaContexto: (id) => registrar('contexto', { id }, async () => {
      const u = unidadeAtual();
      return {
        condominio: cadastro.condominio ?? 'Residencial Sintético',
        portao: cadastro.portao ?? 'Portão social',
        tipo,
        unidade: tipo === 'facial_unidade' && u ? formatarApto(u.apto, u.bloco) : null,
        motivo: chamada.motivo ?? (tipo === 'facial_portaria' ? 'portaria' : 'nao_atendeu'),
        instrucao_entregas: (cadastro.instrucao_entregas ?? '').trim() || null,
      };
    }),

    iaUnidade: (id, texto) => registrar('unidade', { texto }, async () => {
      const t = textoObrigatorio(texto, 'texto');
      contar('unidade');
      const r = acharUnidade(t, unidades);
      if (r.tipo === 'nao') return { encontrada: false };
      if (r.tipo === 'ambiguo') return { encontrada: false, blocos: r.blocos };
      const a = r.apto;
      if (estado.id_apartamento !== a.id) {
        if (tipo !== 'facial_portaria') return { encontrada: false };
        if (estado.pedidos.length > 0) return { encontrada: false };
        estado.id_apartamento = a.id;
      }
      return { encontrada: true, rotulo: formatarApto(a.apto, a.bloco) };
    }),

    iaEsperado: (id, nome) => registrar('esperado', { nome }, async () => {
      const n = textoObrigatorio(nome, 'nome');
      contar('esperado');
      const u = unidadeAtual();
      if (!u) return { esperado: 'nao' };
      if (temConvite(u, n)) return { esperado: 'convite' };
      if (entregasDaUnidade(u).length) {
        const ultimo = estado.pedidos[estado.pedidos.length - 1];
        if (ultimo?.tipo === 'entrega') return { esperado: 'entrega' };
      }
      return { esperado: 'nao' };
    }),

    iaPedido: (id, b) => registrar('pedido', { ...b }, async () => {
      const nome = textoObrigatorio(b?.nome, 'nome');
      if (typeof b?.tipo !== 'string' || !TIPOS_PEDIDO.includes(b.tipo)) throw erroHttp(400, 'tipo inválido');
      const u = unidadeAtual();
      if (!u) return { ok: false, motivo: 'sem_unidade' };
      if (!comApp(u).length) return { ok: false, motivo: 'sem_contato' };
      if (estado.pedidos.some((p) => p.estado === 'pendente')) return { ok: false, motivo: 'pedido_pendente' };
      if (estado.pedidos.length >= PEDIDOS_MAX) return { ok: false, motivo: 'limite_pedidos' };
      let motivo = textoOpcional(b?.motivo);
      if (temConvite(u, nome)) motivo = [motivo, SUFIXO_ESPERADO].filter(Boolean).join(' ');
      const p = {
        id: estado.pedidos.length + 1,
        unidade: formatarApto(u.apto, u.bloco),
        nome,
        motivo,
        tipo: b.tipo,
        documento: textoOpcional(b?.documento),
        empresa: textoOpcional(b?.empresa),
        cadastrar: QUE_CADASTRAM.includes(b.tipo),
        consentimento_rosto: b?.consentimento_rosto === true && b?.maior_idade === true,
        estado: 'pendente',
        mensagem: null,
        portao_aberto: false,
        cadastrado: false,
        bloqueado: false,
        em: relogio(),
      };
      estado.pedidos.push(p);
      responderMorador(p);
      return { ok: true, estado: 'pendente' };
    }),

    iaSituacao: (id) => registrar('situacao', {}, async () => {
      const p = estado.pedidos[estado.pedidos.length - 1];
      if (!p) return { estado: 'nenhum', mensagem: null, portao_aberto: false, cadastrado: false };
      return { estado: p.estado, mensagem: p.mensagem, portao_aberto: p.portao_aberto, cadastrado: p.cadastrado };
    }),

    iaChamar: (id) => registrar('chamar', {}, async () => {
      contar('chamar');
      const u = unidadeAtual();
      if (!u) return { ok: false, motivo: 'sem_unidade' };
      if (!comApp(u).length) return { ok: false, motivo: 'sem_contato' };
      const toque = Number(cadastro.toque_s) || 30;
      if (morador.atende_chamada) agendar(() => moradorAtendeu(), morador.atende_apos_ms ?? 3000);
      else agendar(() => avisar(AVISO_NAO_ATENDEU), toque * 1000);
      return { ok: true, toque_s: toque };
    }),

    iaPergunta: (id, pergunta) => registrar('pergunta', { pergunta }, async () => {
      const texto = textoObrigatorio(pergunta, 'pergunta');
      contar('pergunta');
      estado.perguntas.push(texto);
      const simples = textoSimples(texto);
      const regra = (cadastro.regras ?? []).find((r) => (r.palavras ?? []).some((p) => simples.includes(textoSimples(p))));
      return { resposta: regra?.resposta || SEM_RESPOSTA };
    }),

    iaAlerta: (id, a) => registrar('alerta', { ...a }, async () => {
      textoObrigatorio(a?.motivo, 'motivo');
      if (typeof a?.urgente !== 'boolean') throw erroHttp(400, 'urgente inválido');
      contar('alerta');
      estado.alertas.push({ motivo: a.motivo, urgente: a.urgente });
      const conf = cadastro.alerta ?? { ok: true };
      return conf.ok === false ? { ok: false, motivo: conf.motivo ?? 'falha' } : { ok: true };
    }),

    iaFim: (id, relatorio) => registrar('fim', { motivo_fim: relatorio?.motivo_fim }, async () => {
      if (!estado.fim) estado.fim = relatorio;
      return { ok: true };
    }),
  };
  return api;
}
