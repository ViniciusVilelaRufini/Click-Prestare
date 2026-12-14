// Ferramentas da portaria virtual: o que a IA pode pedir à API (rotas
// interno/interfone/chamadas/:id/ia/*). Nenhuma abre portão nem transfere
// para pessoa: o portão só abre pelo Autorizar do morador ou pelo convite/PIN.
// O executor valida os argumentos, aplica os limites por chamada, nunca lança
// e devolve à IA só os campos do contrato (nada de nome, telefone ou e-mail).

import { mascararArgs, resumirResultado } from './mascara.js';

const MAX_TEXTO = 200;
/**
 * Integração dos desencontros (12/12): o documento como a IA anotou o que ouviu, antes da API normalizar. O CPF
 * por extenso em grupos ("trezentos e vinte e um, …") tem de 58 a 97 caracteres e era barrado aqui (50, o
 * tamanho de Interfone_Pedidos.documento) antes de a API, que lê e normaliza, ver. A API confere o tamanho
 * do documento normalizado.
 */
const MAX_DOCUMENTO = 120;
const MAX_EMPRESA = 120; // Interfone_Pedidos.empresa
const TIPOS_PEDIDO = ['visita', 'entrega', 'servico', 'outro'];
/** Tipos em que autorizar cadastra o visitante (a API decide igual): só neles a IA pergunta do rosto. */
const TIPOS_QUE_CADASTRAM = ['visita', 'servico'];
const CLASSIFICACOES = ['normal', 'suspeita', 'urgente'];
/** O visitante disse o que o documento é; `cpf` que a API não reconhece volta documento_invalido. */
const TIPOS_DOCUMENTO = ['cpf', 'rg', 'outro'];
/** Resposta da API para "disse CPF e o anotado não é um CPF": a IA pede para repetir (gasta a vez: leva 2, A5). */
const DOCUMENTO_INVALIDO = 'documento_invalido';
/** "Visitante estrangeiro" (a IA escreve assim no motivo), sem acento, caixa nem pontuação nas pontas. */
function motivoEstrangeiro(motivo) {
  const t = String(motivo ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  return t === 'visitante estrangeiro';
}
const PEDIDO_PENDENTE = 'pedido_pendente';
const ORIENTACAO_PEDIDO_PENDENTE = 'O morador já foi avisado e ainda não respondeu. Diga que ele já recebeu o aviso e que você segue aguardando a resposta; nunca diga que não conseguiu falar com ele.';
// nao_permitido (14/12): pessoa bloqueada com o PIN certo do convite — a IA não insiste.
const MOTIVOS_PEDIDO = new Set(['sem_unidade', 'sem_contato', PEDIDO_PENDENTE, 'limite_pedidos', DOCUMENTO_INVALIDO, 'nao_permitido']);
// 14/12 (spec 2026-12-14-ia-convite-pin): o PIN do convite dito pelo convidado.
const PIN_INCORRETO = 'pin_incorreto';
const PIN_BLOQUEADO = 'pin_bloqueado';
const ORIENTACAO_PIN_CERTO = 'O PIN conferiu e o portão foi liberado. Diga à pessoa que pode entrar, sem repetir o PIN, e despeça-se.';
const ORIENTACAO_PIN_INCORRETO = 'O PIN não conferiu. Peça para a pessoa dizer o PIN de novo, um número de cada vez, só esta vez, e chame avisar_morador de novo com ele. Nunca repita o PIN.';
const ORIENTACAO_PIN_SEM_PORTAO = 'O PIN conferiu, mas o portão não abriu daqui. Peça para a pessoa digitar o PIN do convite no leitor do portão; não diga que o portão foi liberado.';
// Revisão final 14/12 (minor 9): o executor manda o PIN no máximo esta quantidade de vezes por chamada.
const PIN_TENTATIVAS_MAX = 2;
const ORIENTACAO_PIN_BLOQUEADO = 'Não dá para conferir o PIN agora. Diga que vai avisar o morador e chame avisar_morador de novo sem pin_convite, com o mesmo cadastro.';
// Ciclos 14/12 (item 4): o morador já autorizou um pedido nesta chamada (a API recusa o aviso repetido);
// sem a orientação a IA caía no "não deu certo" e avisava de novo.
const JA_AUTORIZADO = 'ja_autorizado';
const ORIENTACAO_JA_AUTORIZADO_AVISO = 'O morador já autorizou a entrada: não avise de novo. Diga que a entrada foi autorizada e, se o portão não abriu, peça para tentar o leitor ou aguardar o morador.';
const ESTADOS_PEDIDO = new Set(['nenhum', 'pendente', 'autorizado', 'negado', 'expirado']);
// nao_permitido: o último pedido foi negado por bloqueio (revisão final I2a) — a IA não insiste.
const MOTIVOS_CHAMAR = new Set(['sem_unidade', 'sem_contato', 'nao_permitido']);
/** 14/12: o morador da unidade já assiste pela câmera do app (tela ao vivo do pedido) e pode assumir. */
const MORADOR_ACOMPANHANDO = 'morador_acompanhando';
const ORIENTACAO_MORADOR_ACOMPANHANDO =
  'O morador já está acompanhando pela câmera e pode falar com a pessoa a qualquer momento. Diga isso e continue o atendimento normalmente; não ligue de novo.';
const MOTIVOS_RESPONSAVEL = new Set(['motivo_invalido', 'sem_responsavel', 'nao_permitido', 'ja_autorizado']);
/** Integração (12/12, sim-nao#11): o "Pode" à oferta do plantão depois de o morador autorizar. */
const ORIENTACAO_JA_AUTORIZADO = 'O morador já autorizou a entrada: não chame o responsável; diga só que a entrada foi autorizada.';
// Por que a IA chama o responsável (a API valida de novo).
const MOTIVOS_PEDIDO_RESPONSAVEL = new Set(['emergencia', 'condominio', 'sem_resposta', 'pedido_do_visitante']);
const MOTIVOS_ALERTA = new Set(['limite', 'sem_destino', 'falha', 'tipo_invalido']);
/** sem_unidade: a chamada ainda não tem unidade (a IA identifica primeiro; não gasta a consulta). */
const SEM_UNIDADE = 'sem_unidade';
const ESPERADOS = new Set(['convite', 'convite_fora_do_horario', 'entrega', 'nao', DOCUMENTO_INVALIDO, SEM_UNIDADE]);
/** tirar_foto: o que corrigir (a API confere o rosto) ou por que não deu; o resto vira falhou. */
// Ciclos 14/12 (item 11): pedido_em_andamento (a API ainda processa a foto anterior) passa igual.
const MOTIVOS_FOTO = new Set(['sem_rosto', 'mais_de_um', 'rosto_pequeno', 'fora_do_centro', 'de_lado', 'escuro', 'borrado', 'sem_camera', 'falhou', 'pedido_em_andamento']);
/** Depois desta resposta documento_invalido na mesma chamada, a IA desiste do documento (A, sintético 39). */
// Integração (12/12): o mesmo teto da API (DOCUMENTO_INVALIDO_TETO = 2, esperados_hoje e avisar_morador
// somados). A API é quem decide: na 2ª ela já responde sem o documento (seguir_sem_documento) e o executor
// repassa. O executor só faz o mesmo quando a API ainda devolve documento_invalido na 2ª (API antiga ou sem
// o estado): manda de novo sem o documento — no esperados_hoje, o convite é conferido pelo nome.
const DOCUMENTO_INVALIDO_DESISTE_NA = 2;
const INSTRUCAO_SEM_DOCUMENTO = 'O documento ficou de fora (não conferiu duas vezes): não peça de novo. Siga o esperado que veio, conferido pelo nome.';
const INSTRUCAO_AVISO_SEM_DOCUMENTO = 'O documento não foi aceito e o aviso saiu sem documento. Não peça o documento de novo; diga que avisou o morador e que aguarda a resposta.';
const SEM_RESPOSTA = 'Não encontrei essa informação nos documentos do condomínio.';
/** IA completa o cadastro (14/12): o que o servidor completa no cadastro do visitante ao ser autorizado. */
const FALTAS_CADASTRO = new Set(['foto', 'cpf']);
/**
 * O `cadastro` do esperados_hoje só passa bem formado: { achado: true, falta: subconjunto sem repetição de
 * foto/cpf }. Qualquer outra coisa (campo a mais, falta desconhecida, nome, id) é descartada — a IA segue o
 * fluxo de sempre.
 */
function cadastroValido(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c) || c.achado !== true || !Array.isArray(c.falta)) return null;
  if (c.falta.length > FALTAS_CADASTRO.size || !c.falta.every((f) => FALTAS_CADASTRO.has(f)) || new Set(c.falta).size !== c.falta.length) return null;
  return { achado: true, falta: [...c.falta] };
}

/** Limites por chamada (o que passar disso volta { erro: 'limite' } sem ir à API). */
export const LIMITES_PADRAO = Object.freeze({
  // 12/12 (sintético "RG com X"): com 3, o ASR errou a unidade e o nome três vezes e a 4ª tentativa,
  // com a unidade CERTA, voltou { erro: 'limite' } — o visitante legítimo ficou de fora. Igual à API
  // (LIMITES_POR_CHAMADA.unidade = 5), que é a trava de verdade contra a enumeração.
  identificar_unidade: 5,
  esperados_hoje: 3,
  perguntar_condominio: 3,
  // A API tem cotas separadas (2 urgentes + 2 suspeitas): duas suspeitas não gastam a emergência.
  alertar_sindico: 4,
  chamar_morador: 2,
  chamar_responsavel: 3,
  avisar_morador: 4, // a API já limita a 3 pedidos; o 4º volta limite_pedidos dela
  situacao_do_pedido: 10, // a IA não fica consultando em laço
  tirar_foto: 4, // o prompt manda no máximo 3 tentativas; a API também limita a 4
});

const texto = (descricao, maxLength = MAX_TEXTO) => ({ type: 'string', maxLength, description: descricao });
const objeto = (properties = {}, required = []) => ({ type: 'object', properties, required });
/**
 * N5 (10/12): o nome do visitante (avisar_morador.nome e esperados_hoje.nome_visitante) com a grafia
 * soletrada. Sem "com maiúsculas" (o nomeProprio da API já capitaliza) e sem "mantendo H, K, Y, W" (a
 * IA inventaria grafia rara para quem não soletrou). O nome_morador não muda.
 */
export const DESCRICAO_NOME_VISITANTE =
  "Nome completo como a pessoa disse; se ela soletrou, exatamente como soletrou (com acentos, letras dobradas, hífen e apóstrofo). Sem 'meu nome é', tratamento ou empresa.";
const tipoDocumento = () => ({
  type: 'string',
  enum: TIPOS_DOCUMENTO,
  description: 'cpf, rg ou outro: o que a pessoa disse ou o que o número mostra (11 dígitos é cpf). Mande sempre que mandar documento.',
});

export const FERRAMENTAS = Object.freeze([
  {
    name: 'identificar_unidade',
    description: 'Procura a unidade pelo que a pessoa disse (ex.: "bloco A 106", "casa 5"), ou, se a pessoa não sabe a unidade, pelo nome do morador (nome_morador). Pela unidade: devolve o rótulo, ou os blocos possíveis quando o número existe em mais de um. Pelo nome: encontrada verdadeiro com um rótulo que não revela a unidade (avisar_morador e chamar_morador vão para ela), ou encontrada falso com uma orientacao: pedir o nome completo do morador e chamar de novo (enquanto restar consulta) ou pedir o bloco e o apartamento; na primeira consulta pelo nome vem diga, a frase que você fala primeiro, achando ou não (nas seguintes ela não vem: não a repita). Não diz se há morador. Mande texto ou nome_morador (pelo menos um).',
    inputSchema: objeto(
      {
        texto: texto('O que a pessoa disse sobre a unidade.'),
        nome_morador: texto('Nome e sobrenome do morador que a pessoa procura, quando ela não sabe a unidade.'),
      },
      [],
    ),
  },
  {
    name: 'avisar_morador',
    description: 'Avisa o morador da unidade pelo aplicativo que há alguém no portão. Em visita ou serviço, se o morador autorizar, a pessoa fica cadastrada até o fim do dia com estes dados (com o rosto no reconhecimento facial só se ela autorizou). A resposta do morador chega depois numa mensagem [sistema].',
    inputSchema: objeto({
      nome: texto(DESCRICAO_NOME_VISITANTE),
      documento: texto('Documento (RG ou CPF) que a pessoa disse e confirmou; omita se ela não disse.', MAX_DOCUMENTO),
      documento_tipo: tipoDocumento(),
      empresa: texto('Empresa de quem está no portão (serviço ou entrega); omita se não houver.', MAX_EMPRESA),
      // 12/12 (desencontros f): o motivo recusado e o tipo outro (motorista de corrida, buscar alguém, coleta).
      motivo: texto('Motivo da visita, em poucas palavras; se a pessoa não quis dizer, o que ela disse (ex.: assunto pessoal) ou "não quis informar".'),
      tipo: { type: 'string', enum: TIPOS_PEDIDO, description: 'visita, entrega (trouxe algo), servico (prestador) ou outro (motorista de corrida esperando passageiro, quem veio buscar alguém, coleta de pacote, quem não quis dizer o nome: ninguém é cadastrado).' },
      consentimento_rosto: {
        type: 'boolean',
        description: 'Obrigatório em visita e servico: verdadeiro só se a própria pessoa respondeu com um sim claro que autoriza cadastrar o rosto dela no reconhecimento facial; qualquer outra resposta é falso. Omita em entrega e outro.',
      },
      maior_idade: {
        type: 'boolean',
        description: 'Obrigatório quando consentimento_rosto é verdadeiro: verdadeiro só se a pessoa disse com clareza que tem 18 anos ou mais.',
      },
      // 14/12 (spec 2026-12-14-ia-convite-pin).
      pin_convite: texto('Só quando esperados_hoje respondeu convite e a pessoa disse o PIN do convite: os seis números, sem espaço. O sistema confere; certo, o portão é liberado sem o morador responder. Omita se ela não disse.', 20),
    }, ['nome', 'motivo', 'tipo']),
  },
  {
    name: 'situacao_do_pedido',
    description: 'Consulta se o morador já respondeu ao aviso (pendente, autorizado, negado ou expirado), a mensagem dele, se houver, e se a pessoa já ficou cadastrada (cadastrado).',
    inputSchema: objeto(),
  },
  {
    name: 'chamar_morador',
    description: 'Liga no aplicativo do morador da unidade para ele falar com a pessoa no portão (áudio e vídeo pelo facial). Use quando a pessoa pedir para falar, ligar, chamar ou interfonar para o morador ou a unidade: basta a unidade identificada e o nome completo da pessoa confirmado (mande em nome), sem documento, foto nem motivo. ok com toque_s: o morador está sendo chamado; espere o aviso [sistema] de que ele atendeu ou não atendeu. ok falso com motivo sem_unidade (identifique a unidade), sem_contato (não dá para ligar agora; ofereça avisar pelo aplicativo) ou nao_permitido.',
    // C01 (revisão 12/12): o nome confirmado vai à API, que confere o bloqueio antes de tocar.
    inputSchema: objeto({
      nome: texto(DESCRICAO_NOME_VISITANTE),
      documento: texto('Documento (RG ou CPF) que a pessoa disse e confirmou; omita se ela não disse.', MAX_DOCUMENTO),
      documento_tipo: tipoDocumento(),
    }, ['nome']),
  },
  {
    name: 'chamar_responsavel',
    description: 'Liga no aplicativo do responsável do condomínio (plantão), que atende em vídeo e voz. Motivo emergencia: socorro, assalto, fogo, alguém passando mal, violência, ou SAMU, bombeiros ou polícia chegando. Motivo condominio: a pessoa vem para o condomínio e não para uma unidade (manutenção de área comum, elevador, portão, administradora, leitura de consumo, oficial de justiça). Motivo pedido_do_visitante: a pessoa pediu para falar com uma pessoa, atendente ou porteiro e você já tentou ajudar uma vez. Motivo sem_resposta: o morador não atendeu e a pessoa aceitou chamar o responsável. Passe um resumo curto do que a pessoa diz (opcional). No sem_resposta, mande o nome completo da pessoa, confirmado (obrigatório); em condominio e pedido_do_visitante e na emergência, não pergunte o nome: chame logo e mande só o que ela já disse. ok com toque_s: o responsável está sendo chamado; espere o aviso [sistema] de que atendeu ou não atendeu. ok falso com motivo sem_responsavel (não há ninguém para atender agora), nao_permitido ou motivo_invalido. Nunca diga quem foi chamado.',
    inputSchema: objeto({
      motivo: { type: 'string', enum: [...MOTIVOS_PEDIDO_RESPONSAVEL], description: 'Por que está chamando o responsável.' },
      resumo: texto('O que a pessoa disse querer, em uma frase (opcional).'),
      nome: texto(`${DESCRICAO_NOME_VISITANTE} Obrigatório no sem_resposta.`),
      documento: texto('Documento (RG ou CPF) que a pessoa disse e confirmou; omita se ela não disse.', MAX_DOCUMENTO),
      documento_tipo: tipoDocumento(),
    }, ['motivo']),
  },
  {
    name: 'esperados_hoje',
    description: 'Confere se a pessoa tem convite para hoje na unidade, ou se há entrega esperada (passe tipo entrega para o entregador). Passe o nome e, se a pessoa disse, o documento. Não devolve nomes nem horários. convite_fora_do_horario: o convite é de hoje, mas ainda não está no horário (o QR Code e o PIN ainda não abrem). cadastro (só em visita ou serviço, quando a pessoa já tem cadastro): achado verdadeiro e falta com o que falta completar (foto, cpf; vazia = cadastro completo); sem cadastro, siga o fluxo de sempre. documento_invalido: o CPF anotado não é um CPF; peça para repetir uma vez; se vier seguir_sem_documento, siga sem documento. sem_unidade: identifique a unidade primeiro. aguarde_documento: pergunte o documento e chame de novo, como a orientacao pede.',
    inputSchema: objeto({
      nome_visitante: texto(DESCRICAO_NOME_VISITANTE),
      documento: texto('Documento (RG ou CPF) que a pessoa disse e confirmou; omita se ela não disse.', MAX_DOCUMENTO),
      documento_tipo: tipoDocumento(),
      tipo: { type: 'string', enum: TIPOS_PEDIDO, description: 'O que a pessoa veio fazer: visita, entrega, servico ou outro (opcional).' },
    }, ['nome_visitante']),
  },
  {
    name: 'tirar_foto',
    description: 'Tira a foto do rosto de quem está no portão para o cadastro. Antes, peça para a pessoa olhar de frente para a câmera, perto, sem boné/óculos escuros. Responde ok ou o que corrigir.',
    inputSchema: objeto(),
  },
  {
    name: 'perguntar_condominio',
    description: 'Responde dúvidas sobre as regras do condomínio (horários, áreas comuns, mudanças) pelos documentos do condomínio.',
    inputSchema: objeto({ pergunta: texto('A dúvida, em uma frase.') }, ['pergunta']),
  },
  {
    name: 'alertar_sindico',
    description: 'Alerta o síndico. Em emergência (socorro, assalto, fogo, alguém passando mal, violência) use urgente verdadeiro na hora. Responde ok verdadeiro só quando o síndico foi avisado.',
    inputSchema: objeto({
      motivo: texto('O que está acontecendo, em uma frase.'),
      urgente: { type: 'boolean', description: 'Verdadeiro em emergência.' },
    }, ['motivo', 'urgente']),
  },
  {
    name: 'encerrar',
    description: 'Encerra o atendimento depois da despedida, com um resumo de uma frase (sem telefone nem documento) e a classificação.',
    inputSchema: objeto({
      resumo: texto('Resumo do atendimento em uma frase.'),
      classificacao: { type: 'string', enum: CLASSIFICACOES, description: 'normal, suspeita ou urgente.' },
    }, ['resumo', 'classificacao']),
  },
]);

const INVALIDO = Object.freeze({ erro: 'argumentos_invalidos' });
const invalidoCampo = (campo) => ({ erro: 'argumentos_invalidos', campo });
/**
 * Integração dos desencontros (12/12, prompt-x-codigo 6): a IA podia repetir a mesma chamada inválida sem fim.
 * A 1ª volta só com o campo; da 2ª em diante da mesma ferramenta, a orientação dá a saída (nunca trava o
 * atendimento: o aviso mínimo continua válido).
 */
const INVALIDOS_ATE_A_SAIDA = 2;
const SAIDA_INVALIDO = {
  avisar_morador: 'Chame avisar_morador de novo só com nome, motivo e tipo (sem documento nem empresa) e, em visita ou servico, consentimento_rosto falso.',
  esperados_hoje: 'Siga sem esperados_hoje: chame avisar_morador com o que já tem.',
};
const saidaInvalido = (nome) => SAIDA_INVALIDO[nome] ?? 'Não chame esta ferramenta de novo: siga o atendimento sem ela.';
/** Integração (12/12): o enum com acento ou maiúscula ("serviço", "Visita", "CPF") vale como o do contrato. */
const CAMPOS_ENUM = { tipo: TIPOS_PEDIDO, documento_tipo: TIPOS_DOCUMENTO, classificacao: CLASSIFICACOES };
const formaDoEnum = (v) => String(v).normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase().replace(/[\s-]+/g, '_');
function normalizarEnums(nome, a) {
  const campos = nome === 'chamar_responsavel' ? { ...CAMPOS_ENUM, motivo: [...MOTIVOS_PEDIDO_RESPONSAVEL] } : CAMPOS_ENUM;
  let saida = a;
  for (const [campo, valores] of Object.entries(campos)) {
    if (typeof a[campo] !== 'string' || valores.includes(a[campo])) continue;
    const f = formaDoEnum(a[campo]);
    if (valores.includes(f)) saida = { ...saida, [campo]: f };
  }
  return saida;
}
/** Integração (12/12): a orientação da API cortada no fim de uma palavra, nunca no meio ("do apa"). */
function cortarNaPalavra(v, max) {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length <= max) return t;
  const corte = t.slice(0, max - 1);
  const espaco = corte.lastIndexOf(' ');
  return `${(espaco > max / 2 ? corte.slice(0, espaco) : corte).replace(/[\s,;:]+$/, '')}…`;
}

/**
 * 12/12 (desencontros d, unidade 11): o limite do identificar_unidade chegava a um fluxo legítimo (ASR
 * errando a unidade) e a IA ficava sem saída: só "não use de novo essa ferramenta". Agora vem a saída.
 */
const ORIENTACAO_UNIDADE_LIMITE = 'Não dá para procurar mais a unidade nesta chamada. Diga que não conseguiu identificar a unidade e ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante); se a pessoa não quiser, oriente usar o QR Code ou o PIN do convite no leitor e despeça-se.';
const comSaida = (nome, r) => (nome === 'identificar_unidade' && r?.erro === 'limite' ? { ...r, orientacao: ORIENTACAO_UNIDADE_LIMITE } : r);

/** Erro HTTP da API que a IA precisa entender (o resto vira "indisponivel"). */
function erroDaApi(e) {
  if (e?.status === 409) return { erro: 'fora_da_ia' }; // a chamada já não está com a portaria virtual
  if (e?.status === 429) return { erro: 'limite' }; // limite da ferramenta nesta chamada (na API)
  return null;
}

/**
 * C06 (12/12): a prova do consentimento anexada pelo agente — três textos curtos, senão nada. Desencontros
 * (12/12): mais a idade em anos, quando dita (inteiro 18–120, a faixa da API); remontar a prova só com os
 * três textos a cortava antes do HTTP, e a idade em anos nunca chegava ao pedido.
 */
function provaValida(p) {
  if (!p || typeof p !== 'object') return null;
  const curto = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
  const prova = { versao: curto(p.versao, 20), rosto: curto(p.rosto, 200), idade: curto(p.idade, 200) };
  if (!prova.versao || !prova.rosto || !prova.idade) return null;
  const anos = p.idade_anos;
  return Number.isInteger(anos) && anos >= 18 && anos <= 120 ? { ...prova, idade_anos: anos } : prova;
}

/** Texto obrigatório de 1 a `max` caracteres (opcional: ausente/vazio = ''); `null` se inválido. */
function textoValido(v, { opcional = false, max = MAX_TEXTO } = {}) {
  if (v == null && opcional) return '';
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if ((!t && !opcional) || t.length > max) return null;
  return t;
}

/**
 * 12/12 (desencontros d): o novo pedido do nome manda começar com "meu nome é" (a muleta contra o corte do
 * começo). A descrição já manda tirar, mas o modelo às vezes copia a fala: o "meu nome é"/"me chamo" do
 * começo sai do nome do visitante antes da API (o convite e o bloqueio comparam o nome).
 */
const APRESENTACAO = /^(?:o\s+)?(?:meu\s+nome\s+[ée]|me\s+chamo)[\s,:]+(?=\S)/iu;
function nomeDoVisitante(v) {
  const t = textoValido(v);
  return t == null ? t : t.replace(APRESENTACAO, '');
}

/** documento_tipo opcional: ausente → '' ; fora do enum → null (inválido). */
const tipoDocumentoValido = (v) => (v == null || v === '' ? '' : TIPOS_DOCUMENTO.includes(v) ? v : null);

const cortar = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/**
 * C01 (revisão 12/12): nome e documento do chamar_morador/chamar_responsavel. null sem nome (ou vazio);
 * INVALIDO com nome longo, documento longo ou documento_tipo fora do enum; senão { nome, documento?, documento_tipo? }.
 */
function nomeEDocumento(a) {
  if (a.nome == null || (typeof a.nome === 'string' && !a.nome.trim())) return null;
  const nome = nomeDoVisitante(a.nome);
  const documento = textoValido(a.documento, { opcional: true, max: MAX_DOCUMENTO });
  const documentoTipo = tipoDocumentoValido(a.documento_tipo);
  if (nome == null || documento == null || documentoTipo == null) return INVALIDO;
  return { nome, ...(documento ? { documento, ...(documentoTipo ? { documento_tipo: documentoTipo } : {}) } : {}) };
}

export function criarExecutor({ api, idChamada, limites = LIMITES_PADRAO, aoEncerrar = null, aoChamarMorador = null, log = console }) {
  const tag = `[ia ${idChamada}]`;
  const usos = {};
  let documentosInvalidos = 0; // respostas documento_invalido do esperados_hoje nesta chamada
  let pinsEnviados = 0; // 14/12: PINs do convite mandados à API nesta chamada (PIN_TENTATIVAS_MAX)
  const falasDitas = new Set(); // N4: o `diga` do identificar_unidade já repassado nesta chamada
  const invalidos = {}; // argumentos_invalidos por ferramenta nesta chamada
  // Ciclos 14/12 (item 6): o 1º cadastro válido do esperados_hoje nesta chamada. A 2ª consulta voltava
  // outro (falta: [] depois da foto, ou nenhum) e a IA reabria a oferta; agora volta o mesmo, já informado.
  let cadastroInformado = null;

  // Ciclos 14/12 (item 11): o prazo do aviso estourava com o pedido já criado e o morador avisado. Erro sem
  // status HTTP (prazo/rede): a situação decide — pendente é o aviso que saiu; o resto relança (indisponivel).
  async function pedirAviso(pedido) {
    try {
      return await api.iaPedido(idChamada, pedido);
    } catch (e) {
      if (erroDaApi(e) || e?.status != null) throw e;
      let situacao = null;
      try {
        situacao = await api.iaSituacao(idChamada);
      } catch {
        throw e;
      }
      // Ciclos 14/12 (revisão final, menor 1): o prazo estourou e o morador já autorizou (o pedido saiu e foi
      // respondido): é o ja_autorizado, não indisponivel (que levaria a IA a dizer que não falou com o morador).
      if (situacao?.estado === 'autorizado') {
        log.info(`${tag} avisar_morador: prazo estourado, mas o pedido já está autorizado na API`);
        return { ok: false, motivo: JA_AUTORIZADO, orientacao: ORIENTACAO_JA_AUTORIZADO_AVISO };
      }
      if (situacao?.estado !== 'pendente') throw e;
      log.info(`${tag} avisar_morador: prazo estourado, mas o pedido está pendente na API`);
      return { ok: true, estado: 'pendente' };
    }
  }

  function dentroDoLimite(nome) {
    const max = limites?.[nome];
    if (max == null) return true;
    usos[nome] = (usos[nome] ?? 0) + 1;
    return usos[nome] <= max;
  }

  // Cada ferramenta: valida → (limite) → API → só os campos do contrato.
  const tratar = {
    async identificar_unidade(a) {
      // Texto da unidade e/ou o nome do morador (bancada 29/11: quem só sabe o nome). Com o nome,
      // texto vazio é ignorado; sem os dois, inválido.
      const temNome = a.nome_morador !== undefined && a.nome_morador !== null;
      const nome = temNome ? textoValido(a.nome_morador) : undefined;
      if (nome === null) return INVALIDO;
      const textoVazio = typeof a.texto === 'string' && !a.texto.trim();
      const t = a.texto === undefined || a.texto === null || (textoVazio && nome) ? undefined : textoValido(a.texto);
      if (t === null || (t === undefined && !nome)) return INVALIDO;
      if (!dentroDoLimite('identificar_unidade')) return { erro: 'limite' };
      const r = nome ? await api.iaUnidade(idChamada, t, nome) : await api.iaUnidade(idChamada, t);
      // R-enum: pelo nome do morador a API manda a mesma fala (diga) achando ou não.
      // N4 (12/12, transcrições reais): a 2ª consulta pelo nome (o nome completo, depois do primeiro nome)
      // devolvia a mesma fala e a IA a repetia em seguida. A fala já dita nesta chamada não volta, achando
      // ou não (as duas respostas seguem iguais na forma: nada revela se achou).
      const fala = typeof r?.diga === 'string' && r.diga.trim() ? cortar(r.diga, 160) : null;
      const diga = fala && !falasDitas.has(fala) ? { diga: fala } : {};
      if (fala) falasDitas.add(fala);
      if (r?.encontrada === true) return { encontrada: true, rotulo: cortar(r.rotulo, 40), ...diga };
      const saida = { encontrada: false };
      if (Array.isArray(r?.blocos)) {
        saida.blocos = r.blocos.filter((b) => typeof b === 'string').slice(0, 20).map((b) => cortar(b, 40));
      }
      // 12/12 (desencontros, prompt-x-codigo 11): 120 cortava a orientação da API no meio ("do apa").
      if (typeof r?.orientacao === 'string' && r.orientacao.trim()) saida.orientacao = cortarNaPalavra(r.orientacao, 240);
      return { ...saida, ...diga };
    },

    async avisar_morador(a) {
      const nome = nomeDoVisitante(a.nome);
      const motivo = textoValido(a.motivo, { opcional: true });
      const documento = textoValido(a.documento, { opcional: true, max: MAX_DOCUMENTO });
      const empresa = textoValido(a.empresa, { opcional: true, max: MAX_EMPRESA });
      const documentoTipo = tipoDocumentoValido(a.documento_tipo);
      const ruim = nome == null ? 'nome' : motivo == null ? 'motivo' : documento == null ? 'documento' : empresa == null ? 'empresa'
        : documentoTipo == null ? 'documento_tipo' : !TIPOS_PEDIDO.includes(a.tipo) ? 'tipo' : null;
      if (ruim) return invalidoCampo(ruim);
      // LGPD (revisão final, I4): o rosto só vai ao facial com o sim do próprio visitante, maior de idade.
      const cadastra = TIPOS_QUE_CADASTRAM.includes(a.tipo);
      if (cadastra && typeof a.consentimento_rosto !== 'boolean') return invalidoCampo('consentimento_rosto');
      if (cadastra && a.consentimento_rosto === true && typeof a.maior_idade !== 'boolean') return invalidoCampo('maior_idade');
      if (!dentroDoLimite('avisar_morador')) return { erro: 'limite' };
      // Fora do português não há consentimento válido de rosto (B, sintético 42): força falso no código.
      const estrangeiro = motivoEstrangeiro(motivo);
      const consentimentoRosto = estrangeiro ? false : a.consentimento_rosto;
      const pedido = { nome, motivo, tipo: a.tipo };
      // PIN do convite (14/12): só os dígitos; a API confere (e conta os errados).
      const pin = typeof a.pin_convite === 'string' || typeof a.pin_convite === 'number' ? String(a.pin_convite).replace(/\D/g, '') : '';
      if (pin && pinsEnviados < PIN_TENTATIVAS_MAX) {
        pedido.pin_convite = pin;
        pinsEnviados += 1;
      }
      if (documento) pedido.documento = documento;
      if (documento && documentoTipo) pedido.documento_tipo = documentoTipo;
      if (empresa) pedido.empresa = empresa;
      if (cadastra) {
        pedido.consentimento_rosto = consentimentoRosto;
        if (consentimentoRosto === true) pedido.maior_idade = a.maior_idade;
        // C06 (12/12): a prova (falas mascaradas + versão das perguntas) que o agente anexou depois de
        // conferir a transcrição; só com o sim ao rosto e à idade.
        const prova = provaValida(a.prova_consentimento);
        if (consentimentoRosto === true && a.maior_idade === true && prova) pedido.prova_consentimento = prova;
      }
      let r = await pedirAviso(pedido);
      // 12/12 (desencontros d, documento 0): o documento_invalido do aviso não tinha teto — cada recusa
      // gastava um dos usos e o aviso podia acabar em "limite" sem nunca sair. A recusa não cria pedido
      // (não gasta o uso) e conta no mesmo teto do esperados_hoje: na 2ª, o aviso sai sem o documento.
      let semDocumento = r?.ok === true && r?.seguir_sem_documento === true; // a API já seguiu sem ele
      if (semDocumento) documentosInvalidos += 1;
      if (r?.motivo === DOCUMENTO_INVALIDO && pedido.documento) {
        usos.avisar_morador -= 1;
        documentosInvalidos += 1;
        if (documentosInvalidos >= DOCUMENTO_INVALIDO_DESISTE_NA && dentroDoLimite('avisar_morador')) {
          delete pedido.documento;
          delete pedido.documento_tipo;
          semDocumento = true;
          log.info(`${tag} avisar_morador: documento recusado de novo; o aviso sai sem documento`);
          r = await pedirAviso(pedido);
        }
      }
      if (r?.ok === true && r?.pelo_convite === true) {
        // Revisão final 14/12 (I4): o portão não abriu — orienta o leitor, nunca "liberado".
        if (r?.portao_aberto === false) return { ok: true, estado: 'autorizado', pelo_convite: true, portao_aberto: false, orientacao: ORIENTACAO_PIN_SEM_PORTAO };
        return { ok: true, estado: 'autorizado', pelo_convite: true, orientacao: ORIENTACAO_PIN_CERTO };
      }
      // PIN errado ou bloqueado: nenhum pedido saiu — não gasta o uso do aviso.
      if (r?.motivo === PIN_INCORRETO || r?.motivo === PIN_BLOQUEADO) {
        usos.avisar_morador -= 1;
        return { ok: false, motivo: r.motivo, orientacao: r.motivo === PIN_INCORRETO ? ORIENTACAO_PIN_INCORRETO : ORIENTACAO_PIN_BLOQUEADO };
      }
      if (r?.ok === true) {
        const ok = { ok: true, estado: ESTADOS_PEDIDO.has(r.estado) ? r.estado : 'pendente' };
        return semDocumento ? { ...ok, seguir_sem_documento: true, instrucao: INSTRUCAO_AVISO_SEM_DOCUMENTO } : ok;
      }
      // 12/12 (tempo-turnos 4): o aviso repetido com o pedido no ar caía no "não deu certo" do prompt e a
      // IA desmentia o aviso que o morador já tinha recebido.
      if (r?.motivo === PEDIDO_PENDENTE) return { ok: false, motivo: PEDIDO_PENDENTE, orientacao: ORIENTACAO_PEDIDO_PENDENTE };
      if (r?.motivo === JA_AUTORIZADO) return { ok: false, motivo: JA_AUTORIZADO, orientacao: ORIENTACAO_JA_AUTORIZADO_AVISO };
      return MOTIVOS_PEDIDO.has(r?.motivo) ? { ok: false, motivo: r.motivo } : { ok: false };
    },

    async situacao_do_pedido() {
      if (!dentroDoLimite('situacao_do_pedido')) return { erro: 'limite' };
      const r = await api.iaSituacao(idChamada);
      return {
        estado: ESTADOS_PEDIDO.has(r?.estado) ? r.estado : 'nenhum',
        mensagem: typeof r?.mensagem === 'string' && r.mensagem.trim() ? cortar(r.mensagem, 300) : null,
        portao_aberto: r?.portao_aberto === true,
        // O cadastro roda em segundo plano depois do Autorizar: false logo depois é "em andamento".
        cadastrado: r?.cadastrado === true,
      };
    },

    async chamar_morador(a) {
      // C01 (revisão 12/12): o nome confirmado (e o documento, se disse) vai à API para a conferência de
      // bloqueio — "quero falar com o 101" não passa pelo avisar_morador.
      const dito = nomeEDocumento(a);
      if (!dito) return invalidoCampo('nome');
      if (dito === INVALIDO) return INVALIDO;
      if (!dentroDoLimite('chamar_morador')) return { erro: 'limite' };
      const r = await api.iaChamar(idChamada, dito);
      const toque = Number(r?.toque_s);
      if (r?.ok === true && Number.isFinite(toque) && toque > 0) {
        try {
          aoChamarMorador?.(toque);
        } catch (e) {
          log.warn(`${tag} aviso de morador chamado falhou: ${e.message}`);
        }
        return { ok: true, toque_s: toque };
      }
      if (r?.motivo === MORADOR_ACOMPANHANDO) return { ok: false, motivo: MORADOR_ACOMPANHANDO, orientacao: ORIENTACAO_MORADOR_ACOMPANHANDO };
      return MOTIVOS_CHAMAR.has(r?.motivo) ? { ok: false, motivo: r.motivo } : { ok: false };
    },

    async esperados_hoje(a) {
      const nome = nomeDoVisitante(a.nome_visitante);
      const documento = textoValido(a.documento, { opcional: true, max: MAX_DOCUMENTO });
      const documentoTipo = tipoDocumentoValido(a.documento_tipo);
      const tipo = a.tipo == null || a.tipo === '' ? '' : TIPOS_PEDIDO.includes(a.tipo) ? a.tipo : null;
      const ruim = nome == null ? 'nome_visitante' : documento == null ? 'documento' : documentoTipo == null ? 'documento_tipo' : tipo == null ? 'tipo' : null;
      if (ruim) return invalidoCampo(ruim);
      if (!dentroDoLimite('esperados_hoje')) return { erro: 'limite' };
      // Sem documento nem tipo, a chamada de sempre (só o nome).
      const extra = {
        ...(documento ? { documento, ...(documentoTipo ? { documento_tipo: documentoTipo } : {}) } : {}),
        ...(tipo ? { tipo } : {}),
      };
      let r = Object.keys(extra).length ? await api.iaEsperado(idChamada, nome, extra) : await api.iaEsperado(idChamada, nome);
      // sem_unidade: a API não consultou nada; a IA identifica a unidade e consulta de novo.
      if (r?.esperado === SEM_UNIDADE && usos.esperados_hoje > 0) usos.esperados_hoje -= 1;
      let semDocumento = r?.seguir_sem_documento === true;
      if (semDocumento) documentosInvalidos += 1; // a API contou o documento_invalido desta vez
      if (r?.esperado === DOCUMENTO_INVALIDO && documento) {
        documentosInvalidos += 1;
        if (documentosInvalidos >= DOCUMENTO_INVALIDO_DESISTE_NA) {
          // A API não seguiu sem o documento: a conferência vai de novo só pelo nome (o convite fica).
          log.info(`${tag} esperados_hoje: documento recusado de novo; confere só pelo nome`);
          r = tipo ? await api.iaEsperado(idChamada, nome, { tipo }) : await api.iaEsperado(idChamada, nome);
          semDocumento = true;
        }
      }
      const esperado = ESPERADOS.has(r?.esperado) ? r.esperado : 'nao';
      // IA completa o cadastro (14/12): só o bem formado passa; nunca na entrega nem com documento_invalido.
      const comCadastro = esperado !== 'entrega' && esperado !== DOCUMENTO_INVALIDO && esperado !== SEM_UNIDADE;
      let cadastro = null;
      if (comCadastro && cadastroInformado) {
        // Ciclos 14/12 (item 6): o mesmo da 1ª vez, marcado, mesmo que a API mande outro ou nenhum.
        cadastro = { ...cadastroInformado, falta: [...cadastroInformado.falta], ja_informado: true };
      } else if (comCadastro) {
        cadastro = cadastroValido(r?.cadastro);
        if (cadastro) cadastroInformado = { achado: true, falta: [...cadastro.falta] };
      }
      const base = semDocumento ? { esperado, seguir_sem_documento: true, instrucao: INSTRUCAO_SEM_DOCUMENTO } : { esperado };
      return cadastro ? { ...base, cadastro } : base;
    },

    async tirar_foto() {
      if (!dentroDoLimite('tirar_foto')) return { erro: 'limite' };
      // Nunca repassa imagem, caixa ou erro técnico: só ok ou o motivo.
      let r;
      try {
        r = await api.iaFoto(idChamada);
      } catch (e) {
        // Ciclos 14/12 (item 11): prazo/rede virava "indisponivel" e a IA repetia sem fim; agora é uma
        // tentativa que falhou (conta no limite). Erro HTTP conhecido (409/429) segue o caminho de hoje.
        if (erroDaApi(e) || e?.status != null) throw e;
        log.warn(`${tag} tirar_foto: ${e.message}`);
        return { ok: false, motivo: 'falhou' };
      }
      if (r?.ok === true) return { ok: true };
      return { ok: false, motivo: MOTIVOS_FOTO.has(r?.motivo) ? r.motivo : 'falhou' };
    },

    async perguntar_condominio(a) {
      const pergunta = textoValido(a.pergunta);
      if (pergunta == null) return INVALIDO;
      if (!dentroDoLimite('perguntar_condominio')) return { erro: 'limite' };
      const r = await api.iaPergunta(idChamada, pergunta);
      return { resposta: cortar(r?.resposta, 600) || SEM_RESPOSTA };
    },

    async chamar_responsavel(a) {
      if (!MOTIVOS_PEDIDO_RESPONSAVEL.has(a?.motivo)) return INVALIDO;
      // F31 (11/12): o resumo é opcional e só informativo; longo ou inválido nunca barra o toque
      // (em plena emergência, argumentos_invalidos atrasava o chamado): corta em 200 ou vai vazio.
      const resumo = cortar(a.resumo, MAX_TEXTO);
      // C01 (revisão 12/12): fora da emergência o nome confirmado vai à API, que confere o bloqueio; na
      // emergência é opcional e nunca barra o toque (nome ou documento inválido vão de fora).
      // 12/12 (revisão da integração): obrigatório só no sem_resposta, como na API; em condominio e
      // pedido_do_visitante quem não quer dizer o nome ("só quero falar com alguém") chega ao plantão.
      let dito = nomeEDocumento(a);
      if (a.motivo !== 'emergencia') {
        if (!dito && a.motivo === 'sem_resposta') return invalidoCampo('nome');
        if (dito === INVALIDO) return INVALIDO;
      } else if (dito === INVALIDO) {
        const nome = nomeDoVisitante(a.nome);
        dito = nome ? { nome } : null;
      }
      if (!dentroDoLimite('chamar_responsavel')) return { erro: 'limite' };
      const r = await api.iaResponsavel(idChamada, { motivo: a.motivo, resumo, ...(dito ?? {}) });
      const toque = Number(r?.toque_s);
      if (r?.ok === true && Number.isFinite(toque) && toque > 0) {
        // 2º argumento: o aviso de toque esgotado diz "responsável", não "morador".
        try { aoChamarMorador?.(toque, 'responsavel', Array.isArray(r.ids) ? r.ids : null); } catch (e) { log.warn(`${tag} aviso de responsável chamado falhou: ${e.message}`); }
        return { ok: true, toque_s: toque };
      }
      if (r?.motivo === 'ja_autorizado') return { ok: false, motivo: r.motivo, orientacao: ORIENTACAO_JA_AUTORIZADO };
      return MOTIVOS_RESPONSAVEL.has(r?.motivo) ? { ok: false, motivo: r.motivo } : { ok: false };
    },

    async alertar_sindico(a) {
      const motivo = textoValido(a.motivo);
      if (motivo == null || typeof a.urgente !== 'boolean') return INVALIDO;
      if (!dentroDoLimite('alertar_sindico')) return { erro: 'limite' };
      // A IA só diz que avisou o síndico com ok verdadeiro (a API confirma a entrega).
      const r = await api.iaAlerta(idChamada, { motivo, urgente: a.urgente });
      if (r?.ok === true) return { ok: true };
      return MOTIVOS_ALERTA.has(r?.motivo) ? { ok: false, motivo: r.motivo } : { ok: false };
    },

    async encerrar(a) {
      const resumo = typeof a.resumo === 'string' ? a.resumo.trim().slice(0, MAX_TEXTO) : null;
      if (resumo == null || !CLASSIFICACOES.includes(a.classificacao)) return INVALIDO;
      // 12/12: o dono decide se repete (o agente ignora a despedida em curso e refaz a que foi desfeita
      // porque a pessoa voltou a falar).
      try {
        aoEncerrar?.({ resumo, classificacao: a.classificacao });
      } catch (e) {
        log.warn(`${tag} encerrar falhou: ${e.message}`);
      }
      return { ok: true };
    },
  };

  return async function executar(nome, args) {
    const fn = Object.hasOwn(tratar, nome) ? tratar[nome] : null;
    if (!fn) {
      log.warn(`${tag} ferramenta desconhecida: ${String(nome).slice(0, 60)}`);
      return { erro: 'ferramenta_desconhecida' };
    }
    const a = normalizarEnums(nome, args && typeof args === 'object' && !Array.isArray(args) ? args : {});
    // Leva 2, F (auditoria O1): os argumentos vão ao log MASCARADOS (nome: primeiro nome + inicial;
    // documento: 3 + 2 caracteres; texto livre sem 9+ dígitos) e o resultado resumido.
    const argsLog = (() => {
      try {
        return JSON.stringify(mascararArgs(a));
      } catch {
        return '{}';
      }
    })();
    const comTeto = (r) => {
      if (r?.erro !== 'argumentos_invalidos') return r;
      invalidos[nome] = (invalidos[nome] ?? 0) + 1;
      return invalidos[nome] >= INVALIDOS_ATE_A_SAIDA ? { ...r, orientacao: saidaInvalido(nome) } : r;
    };
    try {
      const r = comTeto(comSaida(nome, await fn(a)));
      log.info(`${tag} ferramenta ${nome} args=${argsLog} → ${resumirResultado(r)}`);
      return r;
    } catch (e) {
      const conhecido = erroDaApi(e);
      log.warn(`${tag} ferramenta ${nome} args=${argsLog} → ${conhecido ? conhecido.erro : 'indisponível'}: ${e.message}`);
      return comSaida(nome, conhecido) ?? { erro: 'indisponivel' };
    }
  };
}
