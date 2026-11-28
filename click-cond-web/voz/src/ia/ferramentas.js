// Ferramentas da portaria virtual: o que a IA pode pedir à API (rotas
// interno/interfone/chamadas/:id/ia/*). Nenhuma abre portão nem transfere
// para pessoa: o portão só abre pelo Autorizar do morador ou pelo convite/PIN.
// O executor valida os argumentos, aplica os limites por chamada, nunca lança
// e devolve à IA só os campos do contrato (nada de nome, telefone ou e-mail).

const MAX_TEXTO = 200;
const TIPOS_PEDIDO = ['visita', 'entrega', 'servico', 'outro'];
const CLASSIFICACOES = ['normal', 'suspeita', 'urgente'];
const MOTIVOS_PEDIDO = new Set(['sem_unidade', 'sem_contato', 'pedido_pendente', 'limite_pedidos']);
const ESTADOS_PEDIDO = new Set(['nenhum', 'pendente', 'autorizado', 'negado', 'expirado']);
const MOTIVOS_CHAMAR = new Set(['sem_unidade', 'sem_contato']);
const ESPERADOS = new Set(['convite', 'entrega', 'nao']);
const SEM_RESPOSTA = 'Não encontrei essa informação nos documentos do condomínio.';

/** Limites por chamada (o que passar disso volta { erro: 'limite' } sem ir à API). */
export const LIMITES_PADRAO = Object.freeze({
  identificar_unidade: 3,
  esperados_hoje: 3,
  perguntar_condominio: 3,
  alertar_sindico: 2,
  chamar_morador: 2,
  avisar_morador: 4, // a API já limita a 3 pedidos; o 4º volta limite_pedidos dela
  situacao_do_pedido: 10, // a IA não fica consultando em laço
});

const texto = (descricao) => ({ type: 'string', maxLength: MAX_TEXTO, description: descricao });
const objeto = (properties = {}, required = []) => ({ type: 'object', properties, required });

export const FERRAMENTAS = Object.freeze([
  {
    name: 'identificar_unidade',
    description: 'Procura a unidade pelo que a pessoa disse (ex.: "bloco A 106", "casa 5"). Devolve o rótulo da unidade, ou os blocos possíveis quando o número existe em mais de um. Não diz se há morador.',
    inputSchema: objeto({ texto: texto('O que a pessoa disse sobre a unidade.') }, ['texto']),
  },
  {
    name: 'avisar_morador',
    description: 'Avisa o morador da unidade pelo aplicativo que há alguém no portão. A resposta do morador chega depois numa mensagem [sistema].',
    inputSchema: objeto({
      nome: texto('Nome de quem está no portão.'),
      motivo: texto('Motivo da visita, em poucas palavras.'),
      tipo: { type: 'string', enum: TIPOS_PEDIDO, description: 'Tipo do pedido.' },
    }, ['nome', 'motivo', 'tipo']),
  },
  {
    name: 'situacao_do_pedido',
    description: 'Consulta se o morador já respondeu ao aviso (pendente, autorizado, negado ou expirado) e a mensagem dele, se houver.',
    inputSchema: objeto(),
  },
  {
    name: 'chamar_morador',
    description: 'Liga para o morador da unidade para ele falar com a pessoa no portão. Use só quando a pessoa precisar falar com o morador.',
    inputSchema: objeto(),
  },
  {
    name: 'esperados_hoje',
    description: 'Confere se a pessoa tem convite para hoje na unidade, ou se há entrega esperada. Não devolve nomes nem horários.',
    inputSchema: objeto({ nome_visitante: texto('Nome completo que a pessoa disse.') }, ['nome_visitante']),
  },
  {
    name: 'perguntar_condominio',
    description: 'Responde dúvidas sobre as regras do condomínio (horários, áreas comuns, mudanças) pelos documentos do condomínio.',
    inputSchema: objeto({ pergunta: texto('A dúvida, em uma frase.') }, ['pergunta']),
  },
  {
    name: 'alertar_sindico',
    description: 'Alerta o síndico. Em emergência (socorro, assalto, fogo, alguém passando mal, violência) use urgente verdadeiro na hora.',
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

/** Texto obrigatório de 1 a 200 caracteres; `null` se inválido. */
function textoValido(v, { opcional = false } = {}) {
  if (v == null && opcional) return '';
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if ((!t && !opcional) || t.length > MAX_TEXTO) return null;
  return t;
}

const cortar = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function criarExecutor({ api, idChamada, limites = LIMITES_PADRAO, aoEncerrar = null, aoChamarMorador = null, log = console }) {
  const tag = `[ia ${idChamada}]`;
  const usos = {};
  let encerrou = false;

  function dentroDoLimite(nome) {
    const max = limites?.[nome];
    if (max == null) return true;
    usos[nome] = (usos[nome] ?? 0) + 1;
    return usos[nome] <= max;
  }

  // Cada ferramenta: valida → (limite) → API → só os campos do contrato.
  const tratar = {
    async identificar_unidade(a) {
      const t = textoValido(a.texto);
      if (t == null) return INVALIDO;
      if (!dentroDoLimite('identificar_unidade')) return { erro: 'limite' };
      const r = await api.iaUnidade(idChamada, t);
      if (r?.encontrada === true) return { encontrada: true, rotulo: cortar(r.rotulo, 40) };
      const saida = { encontrada: false };
      if (Array.isArray(r?.blocos)) {
        saida.blocos = r.blocos.filter((b) => typeof b === 'string').slice(0, 20).map((b) => cortar(b, 40));
      }
      return saida;
    },

    async avisar_morador(a) {
      const nome = textoValido(a.nome);
      const motivo = textoValido(a.motivo, { opcional: true });
      if (nome == null || motivo == null || !TIPOS_PEDIDO.includes(a.tipo)) return INVALIDO;
      if (!dentroDoLimite('avisar_morador')) return { erro: 'limite' };
      const r = await api.iaPedido(idChamada, { nome, motivo, tipo: a.tipo });
      if (r?.ok === true) return { ok: true, estado: ESTADOS_PEDIDO.has(r.estado) ? r.estado : 'pendente' };
      return MOTIVOS_PEDIDO.has(r?.motivo) ? { ok: false, motivo: r.motivo } : { ok: false };
    },

    async situacao_do_pedido() {
      if (!dentroDoLimite('situacao_do_pedido')) return { erro: 'limite' };
      const r = await api.iaSituacao(idChamada);
      return {
        estado: ESTADOS_PEDIDO.has(r?.estado) ? r.estado : 'nenhum',
        mensagem: typeof r?.mensagem === 'string' && r.mensagem.trim() ? cortar(r.mensagem, 300) : null,
        portao_aberto: r?.portao_aberto === true,
      };
    },

    async chamar_morador() {
      if (!dentroDoLimite('chamar_morador')) return { erro: 'limite' };
      const r = await api.iaChamar(idChamada);
      const toque = Number(r?.toque_s);
      if (r?.ok === true && Number.isFinite(toque) && toque > 0) {
        try {
          aoChamarMorador?.(toque);
        } catch (e) {
          log.warn(`${tag} aviso de morador chamado falhou: ${e.message}`);
        }
        return { ok: true, toque_s: toque };
      }
      return MOTIVOS_CHAMAR.has(r?.motivo) ? { ok: false, motivo: r.motivo } : { ok: false };
    },

    async esperados_hoje(a) {
      const nome = textoValido(a.nome_visitante);
      if (nome == null) return INVALIDO;
      if (!dentroDoLimite('esperados_hoje')) return { erro: 'limite' };
      const r = await api.iaEsperado(idChamada, nome);
      return { esperado: ESPERADOS.has(r?.esperado) ? r.esperado : 'nao' };
    },

    async perguntar_condominio(a) {
      const pergunta = textoValido(a.pergunta);
      if (pergunta == null) return INVALIDO;
      if (!dentroDoLimite('perguntar_condominio')) return { erro: 'limite' };
      const r = await api.iaPergunta(idChamada, pergunta);
      return { resposta: cortar(r?.resposta, 600) || SEM_RESPOSTA };
    },

    async alertar_sindico(a) {
      const motivo = textoValido(a.motivo);
      if (motivo == null || typeof a.urgente !== 'boolean') return INVALIDO;
      if (!dentroDoLimite('alertar_sindico')) return { erro: 'limite' };
      await api.iaAlerta(idChamada, { motivo, urgente: a.urgente });
      return { ok: true };
    },

    async encerrar(a) {
      const resumo = typeof a.resumo === 'string' ? a.resumo.trim().slice(0, MAX_TEXTO) : null;
      if (resumo == null || !CLASSIFICACOES.includes(a.classificacao)) return INVALIDO;
      if (!encerrou) {
        encerrou = true;
        try {
          aoEncerrar?.({ resumo, classificacao: a.classificacao });
        } catch (e) {
          log.warn(`${tag} encerrar falhou: ${e.message}`);
        }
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
    const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    try {
      const r = await fn(a);
      log.info(`${tag} ferramenta ${nome}: ${r?.erro ?? 'ok'}`);
      return r;
    } catch (e) {
      // Sem argumentos no log: podem ter nome de visitante.
      log.warn(`${tag} ferramenta ${nome} indisponível: ${e.message}`);
      return { erro: 'indisponivel' };
    }
  };
}
