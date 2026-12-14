// API interna FALSA, em memória, para o visitante sintético: a mesma interface de src/api.js
// (iaContexto, iaNomes, iaUnidade, iaEsperado, iaPedido, iaSituacao, iaChamar, iaFoto, iaPergunta, iaAlerta,
// iaFim) e as mesmas respostas da API real (apps/api/src/app/interfone/interfone-ia.service.ts,
// interfone-pedidos.service.ts e interfone-cadastro.service.ts), sobre um cadastro de exemplo do
// cenário. Nada vai a banco nem à rede. Registra cada chamada com os argumentos.
//
// A leitura do que a IA anotou (unidade, nome, documento) é a da API: logica-api/ é gerado dos .ts
// da API (npm run sintetico:preparar). Aqui só fica o fluxo dos serviços (ordem das checagens,
// limites, motivos), que é Nest/Prisma e não dá para importar.
//
// O morador é simulado: depois de um avisar_morador aceito, a resposta dele (autorizar, negar ou
// nada) chega à IA como o aviso [sistema] que a API real manda (textoAvisoIa), por `avisar(texto)`.
// A foto do rosto (tirar_foto) responde ok, ou a sequência de motivos do cenário (`foto`).
import {
  ORIENTACAO_OUTRA_UNIDADE,
  ORIENTACAO_OUTRO_PORTAO,
  acharUnidade,
  comNumeroAnterior,
  numeroDaUnidade,
  textoSimples,
} from './logica-api/unidade-falada.js';
import {
  nomeParecidoComBloqueado,
  nomeProprio,
  nomesBatem,
  nomesBatemComDocumento,
  primeirosNomesBatem,
  primeirosNomesBatemComDocumento,
  semTratamento,
  sobrenomesBatem,
} from './logica-api/nome-falado.js';
import { cpfValido } from './logica-api/documento.util.js';
import { faltaNoCadastro } from './logica-api/cadastro-incompleto.js';
import {
  cpfDitoInvalido,
  documentoFalado,
  documentoParecido,
  documentoQueIdentifica,
  normalizarDocumento,
  tipoDoDocumentoDito,
} from './logica-api/documento-falado.js';
import { normalizarApto, normalizarBloco } from './logica-api/rotulo-bloco.util.js';
import { formatarApto } from './logica-api/formatar-apto.util.js';
import { empresaFalada } from './logica-api/empresa-falada.js';
import { textoAvisoIa } from './logica-api/aviso-ia.js';
import { tokensDeNomes } from './logica-api/nomes-conhecidos.js';
import {
  CONSULTAS_COM_PEDIDO_DE_NOME,
  FALA_PELO_NOME,
  LIMITES_NOME_MORADOR,
  ORIENTACAO_PEDIR_NOME_COMPLETO,
  ORIENTACAO_PEDIR_UNIDADE,
  ROTULO_PELO_NOME,
  acharUnidadeDoMorador,
  nomeDoMoradorCompleto,
} from './logica-api/morador-falado.js';
import { unicoPeloNomeFalado } from './logica-api/nome-tolerante.js';

export const SEM_RESPOSTA = 'Não encontrei essa informação nos documentos do condomínio.';
export const SUFIXO_ESPERADO = '(esperado hoje)';
export const AVISO_NAO_ATENDEU = 'O morador não atendeu.';
export const AVISO_RESPONSAVEL_NAO_ATENDEU = 'O responsável não atendeu.';
const TIPOS_PEDIDO = ['visita', 'entrega', 'servico', 'outro'];
const QUE_CADASTRAM = ['visita', 'servico'];
/** LIMITES_POR_CHAMADA (interfone-ia.service.ts). */
// Ciclos 14/12 (item 2 e 13): copiadas de interfone-ia.service.ts (o serviço Nest não dá para importar).
const ORIENTACAO_UNIDADE_NAO_ACHADA = 'Não encontrei essa unidade. Diga só que não encontrou e peça o bloco e o número do apartamento de novo, devagar.';
const ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA =
  'Não encontrei essa unidade de novo. Não peça a unidade outra vez: pergunte o nome do morador (identificar_unidade com nome_morador) ou ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante).';
const ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA_SEM_NOME =
  'Não encontrei essa unidade de novo. Não peça a unidade outra vez: ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante).';
const ORIENTACAO_PEDIDO_JA_ENVIADO =
  'O aviso já foi enviado para a unidade identificada antes e ela não pode ser trocada nesta chamada. Diga que o aviso já foi enviado; se a unidade estava errada, peça para a pessoa chamar de novo pelo interfone e dizer a unidade certa.';

const LIMITES = { unidade: 5, esperado: 3, pergunta: 3, alerta: 4, chamar: 2, responsavel: 3, foto: 4 };
/** DOCUMENTO_INVALIDO_TETO (interfone-ia.service.ts): o 2º documento_invalido da chamada segue sem o documento. */
const DOCUMENTO_INVALIDO_TETO = 2;
const MOTIVOS_RESPONSAVEL = ['emergencia', 'condominio', 'sem_resposta', 'pedido_do_visitante'];
/** PEDIDOS_POR_CHAMADA_MAX (interfone-pedidos.service.ts). */
const PEDIDOS_MAX = 3;
const TEXTO_MAX = 200;
/** MOTIVOS_FOTO (interfone-ia.service.ts): o resto vira `falhou`. */
export const MOTIVOS_FOTO = ['sem_rosto', 'mais_de_um', 'rosto_pequeno', 'fora_do_centro', 'de_lado', 'escuro', 'borrado', 'sem_camera', 'falhou'];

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

/** O texto do aviso à IA: o da API (interfone/aviso-ia.ts, gerado em logica-api/). */
export { textoAvisoIa };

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

/**
 * Bloqueio tolerante (interfone-cadastro.service.ts, semelhancaComBloqueado): `exato` pelo
 * documento normalizado ou pelo nome inteiro (sem acento e sem caixa); `parecido` pelo documento a
 * 1 dígito (7+ dígitos) ou pelo nome parecido. null quando não parece ninguém.
 */
export function semelhancaComBloqueado(bloqueados, nome, documento) {
  // Revisão 12/12 (como a API): os dois lados também sem o tratamento ("Seu João…" no cadastro do bloqueado).
  const limpo = semTratamento(nome);
  const chave = textoSimples(limpo);
  let parecido = null;
  for (const b of bloqueados ?? []) {
    const doc = documento ? documentoParecido(documento, b.documento ?? null) : null;
    if (doc === 'exato') return { semelhanca: 'exato', por: 'documento' };
    const bloqueado = b.nome ?? '';
    if (chave && chave === textoSimples(semTratamento(bloqueado))) return { semelhanca: 'exato', por: 'nome' };
    if (!parecido && doc === 'parecido') parecido = { semelhanca: 'parecido', por: 'documento' };
    if (!parecido && (nomeParecidoComBloqueado(nome, bloqueado) || nomeParecidoComBloqueado(limpo, semTratamento(bloqueado)))) {
      parecido = { semelhanca: 'parecido', por: 'nome' };
    }
  }
  return parecido;
}

/** Motivos da foto do cenário: cada tirar_foto usa o próximo; depois do último, repete o último; vazio → ok. */
export function lerSequenciaFoto(foto) {
  if (foto == null) return [];
  const lista = Array.isArray(foto) ? foto : [foto];
  for (const m of lista) if (typeof m !== 'string' || !m) throw new Error(`cenário: foto inválida (${JSON.stringify(m)})`);
  return lista;
}

/**
 * cadastro: {
 *   condominio, portao, instrucao_entregas,
 *   unidades: [{ bloco, apto, moradores: [{ nome, app }] }],
 *   convites: [{ unidade, nome, documento, fora_do_horario, ja_terminou }], // fora_do_horario: de hoje, ainda não começou; ja_terminou: de hoje, já passou do término + tolerância
 *   bloqueados: [{ nome, documento }],
 *   entregas: [{ unidade, estabelecimento }],
 *   regras: [{ palavras: ['piscina'], resposta }],
 *   pessoas: [{ nome, documento, doc_origem, foto, bloqueado, unidade, visita_aberta }], // IA completa o cadastro (14/12):
 *            Pessoas já cadastradas (foto: tem foto de rosto; unidade: onde tem visita; visita_aberta: tem visita aberta)
 *   alerta: { ok, motivo }, toque_s,
 *   responsaveis: { existe, atende, atende_apos_ms, sem_resposta, chamando } // plantão: padrão existe e não atende (aviso após toque_s);
 *                 sem_resposta: o condomínio tem responsável opt-in para "morador não atende" (padrão não, como o
 *                 real sem configuração: os síndicos padrão não recebem sem_resposta); chamando: quantos tocam (padrão 1)
 * }
 * chamada: { tipo: 'facial_portaria' | 'facial_unidade', unidade (a discada), motivo }
 * morador: { decisao: 'autorizar' | 'negar' | 'nenhuma', apos_ms, mensagem, portao_aberto,
 *            atende_chamada, recusa_chamada, atende_apos_ms }
 *          atende_chamada: o morador atende o chamar_morador (depois de atende_apos_ms); recusa_chamada:
 *          recusa no app (o aviso "não atendeu" depois de atende_apos_ms e de novo no fim do toque); nenhum: não atende (o aviso
 *          no fim do toque, cadastro.toque_s)
 * foto: ['rosto_pequeno', 'ok'] — a resposta de cada tirar_foto (padrão: sempre ok)
 */
/** 14/12 (spec 2026-12-14-ia-convite-pin): o mesmo limite da API (PIN_ERRADOS_POR_CHAMADA). */
const PIN_ERRADOS_POR_CHAMADA = 2;

export function criarApiFalsa({
  cadastro = {},
  chamada = {},
  morador = {},
  foto = null,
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
  const sequenciaFoto = lerSequenciaFoto(foto);
  const estado = {
    id_apartamento: null,
    unidade_pelo_nome: false, // a unidade veio pelo nome do morador (revisão C1)
    consultas_pelo_nome: 0, // R-enum: consultas pelo nome nesta chamada (teto LIMITES_NOME_MORADOR.chamada)
    documentos_invalidos: 0, // desencontros 12/12: no DOCUMENTO_INVALIDO_TETO (2º), segue sem o documento
    pins_errados: 0, // 14/12 (spec 2026-12-14-ia-convite-pin): PINs do convite errados nesta chamada (2º bloqueia)
    unidade_nao_achada: 0, // ciclos 14/12: unidades não achadas nesta chamada (1ª pede de novo; depois, a saída)
    numero_unidade: null, // desencontros 12/12: o número da última consulta (a escolha do bloco sem ele o reaproveita)
    usos: {},
    // { id, unidade, nome, motivo, tipo, documento, documento_tipo, empresa, cadastrar, consentimento_rosto,
    //   estado, mensagem, portao_aberto, cadastrado, rosto, bloqueado, bloqueio, em }
    pedidos: [],
    fotos: [], // a resposta de cada tirar_foto ('ok' ou o motivo), em ordem
    foto_aprovada: false, // alguma foto da chamada passou na conferência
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

  /** fixarUnidade (interfone-ia.service.ts): a discada no facial_unidade; com pedido, a unidade fica. */
  function fixarUnidade(idApartamento) {
    if (estado.id_apartamento === idApartamento) return true;
    if (tipo !== 'facial_portaria' || estado.pedidos.length > 0) return false;
    estado.id_apartamento = idApartamento;
    return true;
  }

  /** moradoresDasUnidades: a mesma pessoa (mesmo nome no cadastro falso) conta uma vez. */
  function moradoresDasUnidades() {
    const ids = new Map();
    return unidades.flatMap((u) =>
      (u.moradores ?? [])
        .filter((m) => typeof m?.nome === 'string' && m.nome.trim())
        .map((m) => {
          const nome = m.nome.trim();
          if (!ids.has(nome)) ids.set(nome, ids.size + 1);
          return { idPessoa: ids.get(nome), nome, idApartamento: u.id };
        }),
    );
  }

  /** Como o real: sem configuração ninguém recebe sem_resposta; o cenário liga com responsaveis.sem_resposta. */
  const temResponsavelSemResposta = () => cadastro.responsaveis?.existe !== false && cadastro.responsaveis?.sem_resposta === true;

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

  /** esperadosHojeParaConferir: convites com o documento normalizado e as entregas da unidade. */
  const esperadosDaUnidade = (u) => [
    ...(cadastro.convites ?? [])
      .filter((c) => mesmaUnidade(u, c.unidade))
      .map((c) => ({ tipo: 'convite', nome: String(c.nome ?? '').trim(), documento: normalizarDocumento(c.documento ?? null), no_horario: c.fora_do_horario !== true && c.ja_terminou !== true, antes_do_inicio: c.fora_do_horario === true && c.ja_terminou !== true, pin: String(c.pin ?? '').replace(/\D/g, '') || null })),
    ...(cadastro.entregas ?? []).filter((e) => mesmaUnidade(u, e.unidade)).map((e) => ({ tipo: 'entrega', nome: e.estabelecimento, documento: null })),
  ];

  /**
   * convitesQueBatem (interfone-ia.service.ts): o nome, ou o documento que identifica + o primeiro nome;
   * nenhum assim, a busca tolerante só no nome com um único convidado (análise de 10/12).
   */
  function convitesQueBatem(lista, nome, documento, documentoTipo) {
    const doc = documentoQueIdentifica(documento, documentoTipo);
    const convites = lista.filter((e) => e.tipo === 'convite');
    // Revisão 12/12 (como a API): o convite cadastrado com tratamento ("Dona Cida") também sem ele.
    const estritos = convites.filter((e) => {
      const nomes = [e.nome, semTratamento(e.nome)];
      return nomes.some((n) => nomesBatem(n, nome)) || (!!doc && e.documento === doc && nomes.some((n) => primeirosNomesBatem(n, nome)));
    });
    return estritos.length ? estritos : unicoPeloNomeFalado(convites.map((e) => ({ ...e, nome: semTratamento(e.nome) })), nome, 'convite').itens;
  }
  /** temConviteHoje (R-enum): o sufixo só com o DOCUMENTO do convite de hoje + o primeiro nome. */
  function conviteBatePeloDocumento(lista, nome, documento, documentoTipo) {
    const doc = documentoQueIdentifica(documento, documentoTipo);
    return !!doc && lista.some((e) => e.tipo === 'convite' && e.documento === doc && [e.nome, semTratamento(e.nome)].some((n) => primeirosNomesBatem(n, nome)));
  }

  /**
   * IA completa o cadastro (14/12): InterfoneCadastroService.situacaoDoCadastro sobre `cadastro.pessoas`, com a
   * régua gerada da API (cadastro-incompleto.js). Bloqueado (exato ou parecido) → null; documento que identifica +
   * primeiro nome (ou CPF de uma só + sobrenomes); senão a sem documento da unidade com o nome igual (uma só).
   * Várias ou só pela tolerância do nome → null (a homônima tolerante da API também dá null aqui).
   */
  function situacaoDoCadastro(u, nomeDito, documentoDito) {
    const pessoas = cadastro.pessoas ?? [];
    const nome = nomeProprio(String(nomeDito ?? ''));
    if (!nome) return null;
    const doc = typeof documentoDito === 'string' && documentoDito.trim() ? documentoDito.trim() : null;
    const bloqueados = [...(cadastro.bloqueados ?? []), ...pessoas.filter((p) => p.bloqueado === true).map((p) => ({ nome: p.nome, documento: p.documento ?? null }))];
    if (semelhancaComBloqueado(bloqueados, nome, doc)) return null;
    const identifica = documentoQueIdentifica(doc);
    const comDocumento = identifica ? pessoas.filter((p) => normalizarDocumento(p.documento ?? null) === identifica).slice(0, 2) : [];
    let pessoa = comDocumento[0] ?? null;
    if (pessoa && !primeirosNomesBatemComDocumento(pessoa.nome, nome)) {
      const porSobrenomes = comDocumento.length === 1 && /^\d{11}$/.test(identifica) && cpfValido(identifica) && sobrenomesBatem(nome, pessoa.nome);
      if (!porSobrenomes) pessoa = null;
    }
    const porDocumento = !!pessoa;
    if (!pessoa) {
      const iguais = pessoas.filter((p) => !String(p.documento ?? '').trim() && mesmaUnidade(u, p.unidade) && textoSimples(p.nome ?? '') === textoSimples(nome));
      if (iguais.length !== 1) return null;
      pessoa = iguais[0];
    }
    if (pessoa.bloqueado === true) return null;
    const nomeCompletoBate = pessoa.doc_origem !== 'ia' && (porDocumento ? nomesBatemComDocumento : nomesBatem)(pessoa.nome, nome, { agnome: 'estrito' });
    const falta = faltaNoCadastro({
      pessoa: { foto_pessoa: pessoa.foto === true ? 'visitantes/sintetico.jpg' : null, doc_identificacao: pessoa.documento ?? null },
      nomeCompletoBate,
      visitaAberta: pessoa.visita_aberta === true,
      documentoDito: !!doc,
    });
    return { achado: true, falta };
  }

  function responderMorador(p) {
    const decisao = morador.decisao ?? 'autorizar';
    if (decisao === 'nenhuma') return;
    agendar(() => {
      if (p.estado !== 'pendente') return;
      const msg = typeof morador.mensagem === 'string' && morador.mensagem.trim() ? morador.mensagem.trim() : null;
      // Leva 2, B1: pedido da IA (qualquer tipo) de alguém parecido com uma pessoa bloqueada nunca
      // abre: o Autorizar vira negado, sem a mensagem do morador.
      const bloqueio = decisao === 'autorizar' ? semelhancaComBloqueado(cadastro.bloqueados, p.nome, p.documento) : null;
      if (decisao === 'negar' || bloqueio) {
        p.estado = 'negado';
        p.mensagem = bloqueio ? null : msg;
        p.bloqueado = !!bloqueio;
        p.bloqueio = bloqueio;
      } else {
        p.estado = 'autorizado';
        p.mensagem = msg;
        p.portao_aberto = morador.portao_aberto !== false;
        // O cadastro sai em segundo plano depois do Autorizar; o rosto vai ao facial só com o sim
        // do visitante (consentimento_rosto) E uma foto aprovada nesta chamada.
        p.cadastrado = p.cadastrar;
        p.rosto = p.cadastrar && p.consentimento_rosto && estado.foto_aprovada;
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
        // F23 (revisão final): a oferta do responsável no "não atendeu" só com opt-in do cenário.
        responsavel_sem_resposta: temResponsavelSemResposta(),
      };
    }),

    // InterfoneIaService.nomes: tokens de nome do condomínio (moradores, convidados e bloqueados do
    // cadastro), sem vínculo com unidade, para o detector de língua do agente.
    iaNomes: (id) => registrar('nomes', {}, async () => ({
      nomes: tokensDeNomes([
        ...(cadastro.unidades ?? []).flatMap((u) => (u.moradores ?? []).map((m) => m.nome)),
        ...(cadastro.convites ?? []).map((c) => c.nome),
        ...(cadastro.bloqueados ?? []).map((b) => b.nome),
      ]),
    })),

    // InterfoneIaService.unidade: texto e/ou nome_morador (bancada 29/11). src/api.js só manda o que tem.
    iaUnidade: (id, texto, nomeMorador) => registrar('unidade', {
      ...(texto != null ? { texto } : {}),
      ...(nomeMorador ? { nome_morador: nomeMorador } : {}),
    }, async () => {
      const temNome = nomeMorador !== undefined && nomeMorador !== null;
      const t = (texto !== undefined && texto !== null) || !temNome ? textoObrigatorio(texto, 'texto') : null;
      // Desencontros 12/12: sem o tratamento ("Dona Mariana"), como a API.
      const nome = temNome ? semTratamento(textoObrigatorio(nomeMorador, 'nome_morador')) : null;
      contar('unidade');
      // Revisão C1: achada pelo nome, toda consulta seguinte devolve a mesma resposta. Integração (12/12,
      // unidade#6), como a API: antes do pedido, a unidade dita depois troca a do nome.
      const peloNome = { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME };
      if (estado.unidade_pelo_nome && (!t || estado.pedidos.length > 0)) return peloNome;
      if (t) {
        // Desencontros 12/12 (como a API): a escolha do bloco sem o número ("B", "o bê", "do A") junta o número da
        // consulta anterior; na discada, outra unidade dita vem com a orientação de chamar de novo.
        const texto = comNumeroAnterior(t, estado.numero_unidade, unidades);
        const r = acharUnidade(texto, unidades);
        estado.numero_unidade = numeroDaUnidade(texto, unidades) ?? estado.numero_unidade;
        if (r.tipo === 'achou') {
          const a = r.apto;
          if (fixarUnidade(a.id)) {
            estado.unidade_pelo_nome = false;
            return { encontrada: true, rotulo: formatarApto(a.apto, a.bloco) };
          }
          if (tipo === 'facial_unidade') return { encontrada: false, orientacao: ORIENTACAO_OUTRA_UNIDADE };
          return tipo === 'facial_portaria' ? { encontrada: false, orientacao: ORIENTACAO_PEDIDO_JA_ENVIADO } : { encontrada: false };
        }
        if (estado.unidade_pelo_nome) return peloNome;
        if (!nome) {
          if (r.tipo === 'ambiguo') return { encontrada: false, blocos: r.blocos };
          if (r.tipo === 'outro_portao') return { encontrada: false, orientacao: ORIENTACAO_OUTRO_PORTAO };
          // Ciclos 14/12 (item 2): a 1ª não achada pede de novo; da 2ª em diante, sair pelo nome ou pelo responsável.
          estado.unidade_nao_achada += 1;
          if (estado.unidade_nao_achada < 2) return { encontrada: false, orientacao: ORIENTACAO_UNIDADE_NAO_ACHADA };
          return { encontrada: false, orientacao: tipo === 'facial_portaria' && estado.id_apartamento == null ? ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA : ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA_SEM_NOME };
        }
      }
      // R-enum: com o nome, a mesma fala (diga) achando ou não.
      const neutra = { encontrada: false, orientacao: ORIENTACAO_PEDIR_UNIDADE, ...(nome ? { diga: FALA_PELO_NOME } : {}) };
      // Revisão C1: o nome só é consultado com a chamada sem unidade e sem pedido.
      if (tipo !== 'facial_portaria' || estado.id_apartamento != null || estado.pedidos.length > 0) return neutra;
      // R-enum: teto de consultas pelo nome por chamada (os de facial/condomínio por hora são entre
      // chamadas: o cenário de uma chamada só não chega neles).
      if (estado.consultas_pelo_nome >= LIMITES_NOME_MORADOR.chamada) return neutra;
      estado.consultas_pelo_nome += 1;
      // Análise de 10/12: ninguém pela regra estrita → a busca tolerante, como a API.
      const achado = acharUnidadeDoMorador(nome ?? '', moradoresDasUnidades(), undefined, { tolerante: true });
      if (achado.tipo !== 'unica' || !fixarUnidade(achado.idApartamento)) {
        // Bancada 01/12: nas primeiras (CONSULTAS_COM_PEDIDO_DE_NOME) → nome completo antes de bloco e
        // apartamento; 12/12: o teto da chamada (4) é maior que isso, como na API. Desencontros 12/12: o nome
        // completo já dito → bloco e apartamento.
        if (nomeDoMoradorCompleto(nome ?? '')) return neutra;
        return estado.consultas_pelo_nome < Math.min(CONSULTAS_COM_PEDIDO_DE_NOME, LIMITES_NOME_MORADOR.chamada)
          ? { ...neutra, orientacao: ORIENTACAO_PEDIR_NOME_COMPLETO }
          : neutra;
      }
      estado.unidade_pelo_nome = true;
      return { encontrada: true, rotulo: ROTULO_PELO_NOME, diga: FALA_PELO_NOME };
    }),

    // src/api.js: iaEsperado(id, nome, { documento, documento_tipo, tipo })
    iaEsperado: (id, nome, extra = {}) => registrar('esperado', { nome, ...extra }, async () => {
      // Desencontros 12/12: "meu nome é" e o tratamento fora, como a API.
      const n = semTratamento(textoObrigatorio(nome, 'nome'));
      const t = extra?.tipo;
      if (t != null && (typeof t !== 'string' || !TIPOS_PEDIDO.includes(t))) throw erroHttp(400, 'tipo inválido');
      // Desencontros 12/12: com o tipo dito (passaporte e RNM com letras; órgão emissor do RG no fim).
      // Desencontros 12/12: o RG com letra (X, UF, órgão emissor) mandado como cpf é o RG, como a API.
      const tipoDito = tipoDoDocumentoDito(textoOpcional(extra?.documento), extra?.documento_tipo);
      const falado = documentoFalado(textoOpcional(extra?.documento), tipoDito);
      let doc = falado.texto;
      let docTipo = tipoDito;
      const u = unidadeAtual();
      // Sem unidade a IA identifica primeiro (leva 2, E1): não gasta a consulta.
      if (!u) return { esperado: 'sem_unidade' };
      // documento_invalido gasta a vez (leva 2, A5).
      contar('esperado');
      let semDocumento = false;
      if (falado.invalido || cpfDitoInvalido(doc, tipoDito)) {
        // Desencontros 12/12: no 2º da chamada, a conferência segue só pelo nome.
        estado.documentos_invalidos += 1;
        if (estado.documentos_invalidos < DOCUMENTO_INVALIDO_TETO) return { esperado: 'documento_invalido' };
        doc = null;
        docTipo = undefined;
        semDocumento = true;
      }
      // IA completa o cadastro (14/12): visita ou serviço (tipo que não é entrega nem outro), como a API.
      const resposta = (esperado) => {
        const r = semDocumento ? { esperado, seguir_sem_documento: true } : { esperado };
        if (t === 'entrega' || t === 'outro' || esperado === 'entrega') return r;
        const situacao = situacaoDoCadastro(u, n, doc);
        if (!situacao) return r;
        return { ...r, cadastro: { achado: true, falta: situacao.falta.filter((f) => f !== 'cpf' || !semDocumento) } };
      };
      const lista = esperadosDaUnidade(u);
      if (t === 'entrega' && lista.some((e) => e.tipo === 'entrega')) return resposta('entrega');
      // Bancada 29/11 (chamada 52): um convite no horário vence; só fora do horário → convite_fora_do_horario.
      const convites = convitesQueBatem(lista, n, doc, docTipo);
      if (convites.some((e) => e.no_horario)) return resposta('convite');
      if (convites.some((e) => e.antes_do_inicio)) return resposta('convite_fora_do_horario');
      if (t != null) return resposta('nao');
      // Serviço de voz sem `tipo`: a entrega vale com o pedido de entrega já feito na chamada.
      if (lista.some((e) => e.tipo === 'entrega')) {
        const ultimo = estado.pedidos[estado.pedidos.length - 1];
        if (ultimo?.tipo === 'entrega') return resposta('entrega');
      }
      return resposta('nao');
    }),

    // 14/12: o PIN do convite nunca vai para o registro (relatório) — só a marca de que foi dito.
    iaPedido: (id, b) => registrar('pedido', { ...b, ...(b?.pin_convite != null ? { pin_convite: '******' } : {}) }, async () => {
      // Desencontros 12/12: o pedido sem "meu nome é" e sem "Seu"/"Dr.", como a API.
      const nome = semTratamento(textoObrigatorio(b?.nome, 'nome'));
      if (typeof b?.tipo !== 'string' || !TIPOS_PEDIDO.includes(b.tipo)) throw erroHttp(400, 'tipo inválido');
      // Documento por extenso vira algarismos (leva 2, D1): é o que fica no pedido.
      // Desencontros 12/12: com o tipo dito; no 2º documento_invalido da chamada o aviso sai sem o documento.
      const tipoDito = tipoDoDocumentoDito(textoOpcional(b?.documento), b?.documento_tipo);
      const falado = documentoFalado(textoOpcional(b?.documento), tipoDito);
      // Ciclos 14/12 (item 4): o morador já autorizou nesta chamada — outro aviso faria autorizar de novo em loop.
      if (estado.pedidos.some((p) => p.estado === 'autorizado')) return { ok: false, motivo: 'ja_autorizado' };
      let documento = falado.texto;
      let documentoTipo = tipoDito;
      let semDocumento = false;
      if (falado.invalido || cpfDitoInvalido(documento, tipoDito)) {
        estado.documentos_invalidos += 1;
        if (estado.documentos_invalidos < DOCUMENTO_INVALIDO_TETO) return { ok: false, motivo: 'documento_invalido' };
        documento = null;
        documentoTipo = undefined;
        semDocumento = true;
      }
      const u = unidadeAtual();
      if (!u) return { ok: false, motivo: 'sem_unidade' };
      // 14/12 (spec 2026-12-14-ia-convite-pin): o PIN do convite, como a API (InterfoneIaService.conferirPinDoConvite;
      // aqui só o limite da chamada: o do condomínio não cabe numa chamada só).
      if (b?.pin_convite != null && b.pin_convite !== '') {
        if (estado.pins_errados >= PIN_ERRADOS_POR_CHAMADA) return { ok: false, motivo: 'pin_bloqueado' };
        const pin = String(b.pin_convite).replace(/\D/g, '');
        const certo = pin.length === 6 && convitesQueBatem(esperadosDaUnidade(u), nome, documento, documentoTipo).some((e) => e.no_horario && e.pin === pin);
        if (!certo) {
          estado.pins_errados += 1;
          return { ok: false, motivo: estado.pins_errados >= PIN_ERRADOS_POR_CHAMADA ? 'pin_bloqueado' : 'pin_incorreto' };
        }
        const consentiu = b?.consentimento_rosto === true && b?.maior_idade === true;
        estado.pedidos.push({
          id: estado.pedidos.length + 1, unidade: formatarApto(u.apto, u.bloco), nome, motivo: textoOpcional(b?.motivo), tipo: b.tipo, documento,
          documento_tipo: typeof documentoTipo === 'string' ? documentoTipo : null, empresa: textoOpcional(b?.empresa), cadastrar: true,
          consentimento_rosto: consentiu, estado: 'autorizado', mensagem: null, portao_aberto: true, cadastrado: true,
          rosto: consentiu && estado.foto_aprovada, bloqueado: false, bloqueio: null, pelo_convite: true, em: relogio(),
        });
        return { ok: true, estado: 'autorizado', pelo_convite: true };
      }
      if (!comApp(u).length) return { ok: false, motivo: 'sem_contato' };
      // Leva 3, R4: na entrega, o nome do aplicativo ouvido errado volta ao conhecido ("happy" → Rappi), como na API.
      let motivo = textoOpcional(b?.motivo);
      if (b.tipo === 'entrega') motivo = empresaFalada(motivo);
      if (conviteBatePeloDocumento(esperadosDaUnidade(u), nome, documento, documentoTipo)) motivo = [motivo, SUFIXO_ESPERADO].filter(Boolean).join(' ');
      if (estado.pedidos.some((p) => p.estado === 'pendente')) return { ok: false, motivo: 'pedido_pendente' };
      if (estado.pedidos.length >= PEDIDOS_MAX) return { ok: false, motivo: 'limite_pedidos' };
      const p = {
        id: estado.pedidos.length + 1,
        unidade: formatarApto(u.apto, u.bloco),
        nome,
        motivo,
        tipo: b.tipo,
        documento,
        documento_tipo: typeof documentoTipo === 'string' ? documentoTipo : null,
        empresa: b.tipo === 'entrega' ? empresaFalada(textoOpcional(b?.empresa)) : textoOpcional(b?.empresa),
        cadastrar: QUE_CADASTRAM.includes(b.tipo),
        consentimento_rosto: b?.consentimento_rosto === true && b?.maior_idade === true,
        estado: 'pendente',
        mensagem: null,
        portao_aberto: false,
        cadastrado: false,
        rosto: false,
        bloqueado: false,
        bloqueio: null,
        em: relogio(),
      };
      estado.pedidos.push(p);
      responderMorador(p);
      return semDocumento ? { ok: true, estado: 'pendente', seguir_sem_documento: true } : { ok: true, estado: 'pendente' };
    }),

    iaSituacao: (id) => registrar('situacao', {}, async () => {
      const p = estado.pedidos[estado.pedidos.length - 1];
      if (!p) return { estado: 'nenhum', mensagem: null, portao_aberto: false, cadastrado: false };
      return { estado: p.estado, mensagem: p.mensagem, portao_aberto: p.portao_aberto, cadastrado: p.cadastrado };
    }),

    // POST ia/responsavel: chama o responsável do plantão (o nome dele nunca volta para a IA).
    // C01 (revisão 12/12): o nome dito vai junto (registrado; o cadastro de exemplo não tem bloqueio pelo nome).
    iaResponsavel: (id, { motivo, resumo, nome } = {}) => registrar('responsavel', { motivo, resumo, ...(nome ? { nome } : {}) }, async () => {
      if (!MOTIVOS_RESPONSAVEL.includes(motivo)) return { ok: false, motivo: 'motivo_invalido' };
      // Integração (12/12, sim-nao#11), como a API: o pedido já autorizado não toca o plantão no sem_resposta.
      if (motivo === 'sem_resposta' && estado.pedidos.some((p) => p.estado === 'autorizado')) return { ok: false, motivo: 'ja_autorizado' };
      contar('responsavel');
      const r = cadastro.responsaveis ?? {};
      // Pedido negado por bloqueio não vira toque, menos na emergência (interfone-ia.service.ts).
      const ultimo = estado.pedidos[estado.pedidos.length - 1];
      if (motivo !== 'emergencia' && ultimo?.estado === 'negado' && ultimo.bloqueado) return { ok: false, motivo: 'nao_permitido' };
      if (r.existe === false) return { ok: false, motivo: 'sem_responsavel' };
      // F23: o padrão real (sem configuração) não tem ninguém para sem_resposta.
      if (motivo === 'sem_resposta' && !temResponsavelSemResposta()) return { ok: false, motivo: 'sem_responsavel' };
      const toque = Number(cadastro.toque_s) || 30;
      if (r.atende === true) agendar(() => moradorAtendeu(), r.atende_apos_ms ?? 3000);
      else agendar(() => avisar(AVISO_RESPONSAVEL_NAO_ATENDEU), toque * 1000);
      // F30: a API real devolve quantos foram chamados (número), não um booleano.
      return { ok: true, destino: 'responsavel', chamando: Number(r.chamando) || 1, toque_s: toque };
    }),

    iaChamar: (id, { nome } = {}) => registrar('chamar', nome ? { nome } : {}, async () => {
      contar('chamar');
      const u = unidadeAtual();
      if (!u) return { ok: false, motivo: 'sem_unidade' };
      // negadoPorBloqueio: o último pedido da IA foi negado por bloqueio → não vira toque ao morador.
      const ultimo = estado.pedidos[estado.pedidos.length - 1];
      if (ultimo?.estado === 'negado' && ultimo.bloqueado) return { ok: false, motivo: 'nao_permitido' };
      if (!comApp(u).length) return { ok: false, motivo: 'sem_contato' };
      const toque = Number(cadastro.toque_s) || 30;
      if (morador.atende_chamada) agendar(() => moradorAtendeu(), morador.atende_apos_ms ?? 3000);
      else {
        // Recusa no app (avaliarRecusasIa): o aviso sai antes, e o fim do toque do serviço de voz
        // repete o mesmo texto depois, como no sistema real (revisão 29f I1).
        if (morador.recusa_chamada) agendar(() => avisar(AVISO_NAO_ATENDEU), morador.atende_apos_ms ?? 3000);
        agendar(() => avisar(AVISO_NAO_ATENDEU), toque * 1000);
      }
      return { ok: true, toque_s: toque };
    }),

    // InterfoneIaService.foto: só { ok: true } ou { ok: false, motivo } (motivo conhecido, senão `falhou`).
    iaFoto: (id) => registrar('foto', {}, async () => {
      contar('foto');
      const m = sequenciaFoto.length ? sequenciaFoto[Math.min(estado.fotos.length, sequenciaFoto.length - 1)] : 'ok';
      const r = m === 'ok' ? { ok: true } : { ok: false, motivo: MOTIVOS_FOTO.includes(m) ? m : 'falhou' };
      estado.fotos.push(r.ok ? 'ok' : r.motivo);
      if (r.ok) estado.foto_aprovada = true;
      return r;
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
