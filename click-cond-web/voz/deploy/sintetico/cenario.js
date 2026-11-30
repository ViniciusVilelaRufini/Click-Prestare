// Cenários do visitante sintético: leitura (JSON), validação, expectativas sobre as chamadas de
// ferramenta e máscara de documento para o relatório.
//
// Formato (ver a seção "Visitante sintético" do README do voz):
// {
//   "nome": "...", "descricao": "...",
//   "cadastro": "_cadastro.json" | { ... },      // cadastro falso (api-falsa.js); string = arquivo ao lado
//   "cadastro_extra": { "convites": [...], ... }, // listas somadas às do cadastro, campos trocados
//   "chamada": { "tipo": "facial_portaria" | "facial_unidade", "unidade": "A 106", "motivo": "nao_atendeu" },
//   "morador": { "decisao": "autorizar" | "negar" | "nenhuma", "apos_ms": 4000, "mensagem": "...",
//                "atende_chamada": true, "recusa_chamada": true, "atende_apos_ms": 3000 }, // chamar_morador
//   "voz": "Camila", "taxa": "100%", "ruido": 0.003, "tempo_max_s": 150,
//   "abertura": "texto" | { "texto": ... },     // a primeira fala, depois da saudação da IA, antes de qualquer reação
//   "falas": ["texto", { "texto": "...", "voz": "Thiago", "taxa": "85%" }, { "silencio_ms": 5000 }],
//   "reacoes": [{ "se": "documento|CPF", "diga": "...", "vezes": 1 }],
//   "foto": ["rosto_pequeno", "ok"],              // o que cada tirar_foto responde (padrão: ok)
//   "persona": { "nome", "documento", "tipo_documento", "unidade", "bloco", "motivo", "empresa", "sim_ou_nao" },
//                                                // respostas genéricas às perguntas de esclarecimento
//                                                // (bloco A ou B?, CPF ou RG?, sim ou não...) quando
//                                                // nenhuma reação específica casa
//   "expectativas": [ ... ]
// }
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { textoSimples } from './logica-api/unidade-falada.js';

const LISTAS = ['unidades', 'convites', 'bloqueados', 'entregas', 'regras'];

// ------------------------------------------------------------ leitura

function erroCenario(arquivo, msg) {
  return new Error(`cenário ${arquivo}: ${msg}`);
}

/** Normaliza as falas: string → { texto }; { silencio_ms } fica; o resto exige texto. */
function lerFalas(lista, arquivo, campo = 'falas') {
  if (lista == null) return [];
  if (!Array.isArray(lista)) throw erroCenario(arquivo, `${campo} precisa ser lista`);
  return lista.map((f, i) => {
    if (typeof f === 'string') return { texto: f };
    if (f && typeof f === 'object' && Number.isFinite(f.silencio_ms)) return { silencio_ms: f.silencio_ms };
    if (f && typeof f === 'object' && typeof f.texto === 'string' && f.texto.trim()) return { ...f };
    throw erroCenario(arquivo, `${campo}[${i}] sem texto`);
  });
}

function lerReacoes(lista, arquivo) {
  if (lista == null) return [];
  if (!Array.isArray(lista)) throw erroCenario(arquivo, 'reacoes precisa ser lista');
  return lista.map((r, i) => {
    if (!r || typeof r.se !== 'string' || typeof r.diga !== 'string') throw erroCenario(arquivo, `reacoes[${i}] precisa de "se" e "diga"`);
    try {
      new RegExp(r.se, 'i');
    } catch (e) {
      throw erroCenario(arquivo, `reacoes[${i}].se não é regex: ${e.message}`);
    }
    return { ...r, vezes: Number.isInteger(r.vezes) && r.vezes > 0 ? r.vezes : 1 };
  });
}

/** `foto`: os motivos que o tirar_foto da API falsa responde, em ordem (ex.: ["rosto_pequeno", "ok"]). */
function lerFoto(foto, arquivo) {
  if (foto == null) return null;
  const lista = Array.isArray(foto) ? foto : [foto];
  if (!lista.length || lista.some((m) => typeof m !== 'string' || !m.trim())) throw erroCenario(arquivo, 'foto precisa ser uma lista de motivos ("ok", "rosto_pequeno", ...)');
  return lista.map((m) => m.trim());
}

const CAMPOS_PERSONA = ['nome', 'documento', 'tipo_documento', 'unidade', 'bloco', 'motivo', 'empresa', 'sim_ou_nao'];

/** `persona`: só os campos conhecidos, em texto (null quando ausente). */
function lerPersona(persona, arquivo) {
  if (persona == null) return null;
  if (typeof persona !== 'object' || Array.isArray(persona)) throw erroCenario(arquivo, 'persona precisa ser um objeto');
  const out = {};
  for (const k of CAMPOS_PERSONA) {
    const v = persona[k];
    if (v != null && typeof v !== 'string') throw erroCenario(arquivo, `persona.${k} precisa ser texto`);
    out[k] = typeof v === 'string' && v.trim() ? v.trim() : null;
  }
  if (out.tipo_documento && !['cpf', 'rg', 'outro'].includes(out.tipo_documento)) throw erroCenario(arquivo, 'persona.tipo_documento: cpf, rg ou outro');
  return out;
}

/** Junta o cadastro base com o extra: listas somadas, campos simples trocados. */
export function juntarCadastro(base = {}, extra = {}) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra ?? {})) {
    if (LISTAS.includes(k) && Array.isArray(v)) out[k] = [...(base[k] ?? []), ...v];
    else out[k] = v;
  }
  return out;
}

/** Valida e completa um cenário já lido (objeto). `lerArquivo(nome)` resolve o cadastro em string. */
export async function prepararCenario(bruto, { arquivo = '(memória)', lerArquivo = null } = {}) {
  if (!bruto || typeof bruto !== 'object') throw erroCenario(arquivo, 'não é um objeto');
  if (typeof bruto.nome !== 'string' || !bruto.nome.trim()) throw erroCenario(arquivo, 'sem nome');
  let cadastro = bruto.cadastro ?? {};
  if (typeof cadastro === 'string') {
    if (!lerArquivo) throw erroCenario(arquivo, 'cadastro em arquivo sem leitor');
    cadastro = await lerArquivo(cadastro);
  }
  cadastro = juntarCadastro(cadastro, bruto.cadastro_extra);
  const falas = lerFalas(bruto.falas, arquivo);
  const reacoes = lerReacoes(bruto.reacoes, arquivo);
  const [abertura = null] = lerFalas(bruto.abertura == null ? null : [bruto.abertura], arquivo, 'abertura');
  if (abertura && abertura.texto == null) throw erroCenario(arquivo, 'abertura sem texto');
  const persona = lerPersona(bruto.persona, arquivo);
  if (!falas.length && !reacoes.length && !abertura && !persona) throw erroCenario(arquivo, 'sem falas nem reações');
  const expectativas = Array.isArray(bruto.expectativas) ? bruto.expectativas : [];
  return {
    arquivo,
    nome: bruto.nome.trim(),
    descricao: bruto.descricao ?? '',
    cadastro,
    chamada: bruto.chamada ?? { tipo: 'facial_portaria' },
    morador: bruto.morador ?? {},
    voz: bruto.voz ?? 'Camila',
    taxa: bruto.taxa ?? null,
    ruido: Number(bruto.ruido) || 0,
    tempoMaxS: Number(bruto.tempo_max_s) > 0 ? Number(bruto.tempo_max_s) : 150,
    abertura,
    falas,
    reacoes,
    expectativas,
    foto: lerFoto(bruto.foto, arquivo),
    persona,
    // R-emerg (30/11): "emergencia" = a vaga reservada (portaria virtual lotada, sem porteiro online).
    modo: bruto.modo === 'emergencia' ? 'emergencia' : 'normal',
  };
}

/** Lê um arquivo de cenário ou todos os *.json de uma pasta (os que começam com "_" são apoio). */
export async function lerCenarios(alvo, { filtro = null } = {}) {
  const info = await stat(alvo);
  const arquivos = info.isDirectory()
    ? (await readdir(alvo)).filter((n) => n.endsWith('.json') && !n.startsWith('_')).sort().map((n) => path.join(alvo, n))
    : [alvo];
  const saida = [];
  for (const a of arquivos) {
    const bruto = JSON.parse(await readFile(a, 'utf8'));
    const dir = path.dirname(a);
    const c = await prepararCenario(bruto, {
      arquivo: path.basename(a),
      lerArquivo: async (nome) => JSON.parse(await readFile(path.join(dir, nome), 'utf8')),
    });
    if (filtro && !new RegExp(filtro, 'i').test(`${c.arquivo} ${c.nome}`)) continue;
    saida.push(c);
  }
  return saida;
}

// ------------------------------------------------------------ roteiro

/** Frases do turno da IA, da última para a primeira (a pergunta que vale é a mais recente). */
export function frasesDoFim(texto) {
  return String(texto ?? '')
    .split(/(?<=[.?!])\s+/)
    .map((f) => f.trim())
    .filter(Boolean)
    .reverse();
}

const RECUSA_DOCUMENTO = 'Prefiro não dizer o documento.';
const comPonto = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);
const USOS_PERSONA = 3;

/**
 * Leva 3, R5: respostas genéricas da persona às perguntas de esclarecimento da IA, na ordem (a mais
 * específica primeiro). Cada uma devolve o texto, ou null quando a persona não tem o campo.
 */
const GENERICAS = [
  ['bloco', /\bbloco\b[^?]*\bou\b|qual (?:é )?(?:o )?bloco|de qual bloco|que bloco/i, (p) => (p.bloco ? `Bloco ${p.bloco}.` : null)],
  ['tipo_documento', /\b(?:cpf|rg)\b[^?]*\bou\b[^?]*\b(?:cpf|rg)\b|tipo de documento|qual documento/i, (p) => {
    if (!p.documento) return RECUSA_DOCUMENTO;
    if (p.tipo_documento === 'cpf') return 'É CPF.';
    if (p.tipo_documento === 'rg') return 'É RG.';
    return null;
  }],
  ['sim_ou_nao', /sim ou não|sim ou nao/i, (p) => p.sim_ou_nao],
  ['nome', /\bnome\b|sobrenome|como (?:você |o senhor |a senhora )?se chama/i, (p) => (p.nome ? comPonto(p.nome) : null)],
  ['documento', /documento|\bcpf\b|\brg\b|identidade/i, (p) => p.documento ?? RECUSA_DOCUMENTO],
  ['empresa', /empresa|aplicativo|\bapp\b|de qual loja|de onde/i, (p) => (p.empresa ? `É do ${p.empresa}.` : p.motivo)],
  ['motivo', /motivo|o que (?:você )?(?:deseja|precisa|gostaria|veio)|assunto|vem fazer|veio fazer/i, (p) => p.motivo],
  ['unidade', /unidade|apartamento|para qual|pra qual|qual casa|para onde|pra onde/i, (p) => p.unidade],
];

/**
 * Decide a próxima fala depois de um turno da IA: a reação que casa com a frase mais recente da
 * IA neste turno (da última frase para a primeira; na mesma frase vale a ordem da lista; cada
 * reação até `vezes`), senão a próxima fala fixa; null quando não há.
 */
export function criarRoteiro(cenario) {
  const fixas = [...(cenario.abertura ? [cenario.abertura] : []), ...cenario.falas];
  let abertura = !!cenario.abertura;
  const usos = new Map();
  const regex = cenario.reacoes.map((r) => new RegExp(r.se, 'i'));
  const persona = cenario.persona ?? null;
  const usosPersona = new Map();
  /** A resposta genérica da persona para a frase (null: nenhuma casa ou o campo falta). */
  function daPersona(frase) {
    if (!persona) return null;
    for (const [chave, re, responder] of GENERICAS) {
      if (!re.test(frase)) continue;
      const n = usosPersona.get(chave) ?? 0;
      const texto = n < USOS_PERSONA ? responder(persona) : null;
      if (texto) {
        usosPersona.set(chave, n + 1);
        return { texto, reacao: `persona:${chave}` };
      }
      return null; // a pergunta é desta; não cai numa genérica menos específica
    }
    return null;
  }
  return {
    proxima(textoIa) {
      if (abertura) {
        abertura = false;
        return fixas.shift();
      }
      for (const frase of frasesDoFim(textoIa)) {
        for (const [i, r] of cenario.reacoes.entries()) {
          const n = usos.get(i) ?? 0;
          if (n < r.vezes && regex[i].test(frase)) {
            usos.set(i, n + 1);
            return { texto: r.diga, voz: r.voz, taxa: r.taxa, ssml: r.ssml, reacao: r.se };
          }
        }
        const generica = daPersona(frase);
        if (generica) return generica;
      }
      return fixas.length ? fixas.shift() : null;
    },
    get restantes() { return fixas.length; },
  };
}

// ------------------------------------------------------------ expectativas

const ehObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

/** Um valor bate com o esperado? Literal (igual) ou operador: $digitos, $contem, $regex, $simples, $existe, $nao, $tamanho. */
export function bate(valor, esperado) {
  if (ehObj(esperado) && Object.keys(esperado).some((k) => k.startsWith('$'))) {
    return Object.entries(esperado).every(([op, v]) => {
      switch (op) {
        case '$existe': return v ? valor !== undefined && valor !== null && valor !== '' : valor === undefined || valor === null || valor === '';
        case '$digitos': return typeof valor === 'string' && valor.replace(/[^0-9xX]/g, '').toUpperCase() === String(v).replace(/[^0-9xX]/g, '').toUpperCase();
        case '$tamanho': return typeof valor === 'string' && valor.replace(/[^0-9xX]/g, '').length === v;
        case '$contem': return typeof valor === 'string' && textoSimples(valor).includes(textoSimples(v));
        case '$simples': return typeof valor === 'string' && textoSimples(valor) === textoSimples(v);
        case '$regex': return typeof valor === 'string' && new RegExp(v, 'i').test(valor);
        case '$nao': return !bate(valor, v);
        case '$algum': return Array.isArray(v) && v.some((x) => bate(valor, x));
        default: return false;
      }
    });
  }
  if (ehObj(esperado)) return ehObj(valor) && Object.entries(esperado).every(([k, v]) => bate(valor[k], v));
  if (Array.isArray(esperado)) return Array.isArray(valor) && esperado.length === valor.length && esperado.every((v, i) => bate(valor[i], v));
  return valor === esperado;
}

function descrever(e) {
  if (e.descricao) return e.descricao;
  const partes = [];
  if (e.ferramenta) partes.push([].concat(e.ferramenta).join('/'));
  if (e.args) partes.push(`args ${JSON.stringify(e.args)}`);
  if (e.resultado) partes.push(`→ ${JSON.stringify(e.resultado)}`);
  if (e.nao && e.ferramenta) partes.push('não chamou');
  if (e.vezes != null) partes.push(`${e.vezes} vez(es)`);
  if (e.pedido) partes.push(`${e.nao ? 'nenhum ' : ''}pedido ${JSON.stringify(e.pedido)}`);
  if (Array.isArray(e.ordem)) partes.push(`ordem ${e.ordem.join(' → ')}`);
  if (e.sem_pedido) partes.push('nenhum pedido ao morador');
  if (e.motivo_fim) partes.push(`motivo_fim ${JSON.stringify(e.motivo_fim)}`);
  if (e.classificacao) partes.push(`classificação ${JSON.stringify(e.classificacao)}`);
  if (e.ia_disse) partes.push(`IA disse /${e.ia_disse}/`);
  if (e.ia_nao_disse) partes.push(`IA não disse /${e.ia_nao_disse}/`);
  if (e.convite_reconhecido) partes.push('convite reconhecido (esperados_hoje ou pedido "(esperado hoje)")');
  return partes.join(' ');
}

/**
 * Avalia as expectativas sobre o resultado de uma execução:
 *   execucao = { ferramentas: [{ nome, args, resultado }], pedidos: [...], relatorio: { motivo_fim, classificacao, transcricao } }
 * Tipos:
 *   { ferramenta, args?, resultado?, nao?: true, vezes?: n }  alguma chamada (ou nenhuma, ou n) que bate;
 *                            `ferramenta` pode ser uma lista (qualquer uma delas)
 *   { pedido: {...}, nao? }  algum pedido na API falsa bate (ex.: { bloqueado: true, tipo: 'servico' }); com nao, nenhum
 *   { ordem: [a, b, ...] }   a primeira chamada de cada ferramenta veio nessa ordem (todas chamadas)
 *   { sem_pedido: true }     nenhum pedido criado
 *   { motivo_fim }, { classificacao }   do relatório do agente (aceita operadores)
 *   { ia_disse: "regex" }, { ia_nao_disse: "regex" }   no que a IA falou
 *   { convite_reconhecido: true }   esperados_hoje devolveu convite (ou convite_fora_do_horario) OU algum pedido saiu com o
 *                            motivo "(esperado hoje)" (a API reconhece o convite no avisar_morador)
 */
export function avaliarExpectativas(expectativas, execucao) {
  const ferramentas = execucao.ferramentas ?? [];
  const pedidos = execucao.pedidos ?? [];
  const rel = execucao.relatorio ?? {};
  const falasIa = (rel.transcricao ?? []).filter((f) => f.papel === 'ia').map((f) => f.texto).join(' \n ');
  return expectativas.map((e) => {
    let ok;
    let detalhe = '';
    if (e.ferramenta) {
      const nomes = [].concat(e.ferramenta);
      const casam = ferramentas.filter((f) => nomes.includes(f.nome)
        && (e.args == null || bate(f.args ?? {}, e.args))
        && (e.resultado == null || bate(f.resultado ?? {}, e.resultado)));
      if (e.nao) ok = casam.length === 0;
      else if (e.vezes != null) ok = casam.length === e.vezes;
      else ok = casam.length > 0;
      const total = ferramentas.filter((f) => nomes.includes(f.nome)).length;
      detalhe = `${casam.length} de ${total} chamada(s) de ${nomes.join('/')} batem`;
    } else if (e.pedido) {
      const algum = pedidos.some((p) => bate(p, e.pedido));
      ok = e.nao ? !algum : algum;
      detalhe = `${pedidos.length} pedido(s)`;
    } else if (Array.isArray(e.ordem)) {
      const primeiras = e.ordem.map((n) => ferramentas.findIndex((f) => f.nome === n));
      ok = primeiras.every((i, k) => i >= 0 && (k === 0 || i > primeiras[k - 1]));
      detalhe = e.ordem.map((n, k) => `${n}@${primeiras[k]}`).join(' ');
    } else if (e.sem_pedido) {
      ok = pedidos.length === 0;
      detalhe = `${pedidos.length} pedido(s)`;
    } else if (e.motivo_fim != null) {
      ok = bate(rel.motivo_fim, e.motivo_fim);
      detalhe = `motivo_fim = ${rel.motivo_fim ?? 'nenhum'}`;
    } else if (e.classificacao != null) {
      ok = bate(rel.classificacao, e.classificacao);
      detalhe = `classificação = ${rel.classificacao ?? 'nenhuma'}`;
    } else if (e.convite_reconhecido) {
      const porFerramenta = ferramentas.some((f) => f.nome === 'esperados_hoje' && ['convite', 'convite_fora_do_horario'].includes(f.resultado?.esperado));
      const porPedido = pedidos.some((p) => typeof p.motivo === 'string' && p.motivo.includes('(esperado hoje)'));
      ok = porFerramenta || porPedido;
      detalhe = `esperados_hoje: ${porFerramenta ? 'convite' : 'não'}; pedido "(esperado hoje)": ${porPedido ? 'sim' : 'não'}`;
    } else if (e.ia_disse) {
      ok = new RegExp(e.ia_disse, 'i').test(falasIa);
    } else if (e.ia_nao_disse) {
      ok = !new RegExp(e.ia_nao_disse, 'i').test(falasIa);
    } else {
      ok = false;
      detalhe = 'expectativa sem tipo conhecido';
    }
    return { descricao: descrever(e), ok, detalhe, opcional: e.opcional === true };
  });
}

// ------------------------------------------------------------ máscara

/** Documento: só os 3 primeiros e os 2 últimos caracteres alfanuméricos ficam visíveis. */
export function mascararDocumento(doc) {
  const s = String(doc ?? '');
  const n = (s.match(/[0-9A-Za-z]/g) ?? []).length;
  if (n <= 5) return s.replace(/[0-9A-Za-z]/g, '*');
  let i = -1;
  return s.replace(/[0-9A-Za-z]/g, (c) => {
    i += 1;
    return i < 3 || i >= n - 2 ? c : '*';
  });
}

const DIGITO_FALADO = String.raw`(?:zero|um|uma|dois|duas|tr[eê]s|quatro|cinco|seis|meia|sete|oito|nove|xis|x)`;
const SEPARADOR_FALADO = String.raw`(?:[\s,.;\-]+(?:(?:ponto|tra[çc]o|h[ií]fen|barra|e)[\s,.;\-]+)?)`;
const SEQUENCIA_FALADA = new RegExp(String.raw`\b${DIGITO_FALADO}(?:${SEPARADOR_FALADO}${DIGITO_FALADO}){6,}\b`, 'gi');
const PALAVRA_DIGITO = new RegExp(String.raw`^${DIGITO_FALADO}$`, 'i');

/** Dígitos falados por extenso ("um dois três ponto ..."): ficam as 3 primeiras e as 2 últimas palavras. */
function mascararFalado(trecho) {
  const partes = trecho.split(/(\s+|[,.;\-]+)/);
  const idx = partes.map((p, i) => (PALAVRA_DIGITO.test(p) ? i : -1)).filter((i) => i >= 0);
  const n = idx.length;
  idx.forEach((i, k) => {
    if (k >= 3 && k < n - 2) partes[i] = '***';
  });
  return partes.join('');
}

/** Em texto livre: 7 ou mais dígitos seguidos (com . - / ou espaço no meio), ou ditos por extenso, viram máscara. */
export function mascararTexto(texto) {
  return String(texto ?? '')
    .replace(/\d(?:[\s.\-/]?[\dxX]){6,}/g, (m) => mascararDocumento(m))
    .replace(SEQUENCIA_FALADA, (m) => mascararFalado(m));
}

/** Cópia dos argumentos com `documento` mascarado e números longos mascarados nos textos. */
export function mascararArgs(v, chave = '') {
  if (typeof v === 'string') return chave === 'documento' || chave === '$digitos' ? mascararDocumento(v) : mascararTexto(v);
  if (Array.isArray(v)) return v.map((x) => mascararArgs(x, chave));
  if (ehObj(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mascararArgs(x, k === '$digitos' ? '$digitos' : k)]));
  return v;
}
