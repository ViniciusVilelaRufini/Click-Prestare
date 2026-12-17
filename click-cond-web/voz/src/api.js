// Cliente das rotas internas da API (/api/interno/interfone/*), autenticado pelo
// cabeçalho x-voz-token. Toda chamada tem prazo; erro HTTP vira exceção.
// As rotas ia/* são as ferramentas da portaria virtual (contrato na Task 6).

// C18 (12/12): exportados para o motor (motor-nova-sonic.js) manter o teto de cada ferramenta acima
// deles — o erro tem de sair do fetch, não do teto do motor (que cortava a foto aos 8 s).
export const PRAZO_PERGUNTA_MS = 8000; // perguntar_condominio passa pelo RAG
export const PRAZO_FOTO_MS = 12000; // tirar_foto: snapshot pelo agente local (poll de 2 s) + Rekognition + upload
// Ciclos 14/12 (item 11): o aviso cria o pedido e notifica o morador (push + card ao vivo); com 5 s o prazo
// estourava com o aviso já entregue e a IA dizia que não conseguiu.
export const PRAZO_AVISO_MS = 8000;

export function criarApi({ apiBase, vozToken, fetch = globalThis.fetch, timeoutMs = 5000 }) {
  const base = String(apiBase).replace(/\/+$/, '');

  async function pedir(metodo, caminho, corpo, prazoMs = timeoutMs) {
    const op = {
      method: metodo,
      headers: { 'x-voz-token': vozToken, accept: 'application/json' },
      signal: AbortSignal.timeout(prazoMs),
    };
    if (corpo !== undefined) {
      op.headers['content-type'] = 'application/json';
      op.body = JSON.stringify(corpo);
    }
    const r = await fetch(`${base}${caminho}`, op);
    if (!r.ok) {
      throw Object.assign(new Error(`API ${metodo} ${caminho} respondeu ${r.status}`), { status: r.status });
    }
    return r.json();
  }

  // Rotas da IA: id inteiro positivo, senão rejeita sem ir à rede.
  function porId(id, grupo, metodo, rota, corpo, prazoMs) {
    const n = Number(id);
    if (!Number.isSafeInteger(n) || n <= 0) return Promise.reject(new Error(`id de chamada inválido: ${id}`));
    return pedir(metodo, `/interno/interfone/chamadas/${n}/${grupo}/${rota}`, corpo, prazoMs);
  }
  const ia = (id, metodo, rota, corpo, prazoMs) => porId(id, 'ia', metodo, rota, corpo, prazoMs);
  /** Nome e documento ditos (C01): só os que vieram; o tipo só com o documento. */
  const dito = ({ nome, documento, documento_tipo }) => ({
    ...(nome ? { nome } : {}),
    ...(documento ? { documento } : {}),
    ...(documento && documento_tipo ? { documento_tipo } : {}),
  });

  return {
    contas: () => pedir('GET', '/interno/interfone/contas'),
    novaChamada: (conta, numero) => pedir('POST', '/interno/interfone/chamadas', { conta, numero }),
    chamada: (id) => pedir('GET', `/interno/interfone/chamadas/${Number(id)}`),
    evento: (id, ev) => pedir('POST', `/interno/interfone/chamadas/${Number(id)}/evento`, ev),
    // C23 (12/12): `trocas` = contas que passaram a registrar de outro IP (só vai quando houver).
    registros: (contas, trocas = []) =>
      pedir('POST', '/interno/interfone/registros', trocas.length ? { contas, trocas } : { contas }),
    // Batimento por minuto (src/batimento.js): a API publica como métricas EMF.
    batimento: (dados) => pedir('POST', '/interno/interfone/voz/batimento', dados),

    iaContexto: (id) => ia(id, 'GET', 'contexto'),
    // Tokens de nome do condomínio (minúsculos, sem vínculo com unidade): só para o detector de língua
    // (lingua-estrangeira.js) não contar nome como evidência; nunca vão à IA.
    iaNomes: (id) => ia(id, 'GET', 'nomes'),
    // nome_morador (bancada 29/11): quem não sabe a unidade diz o nome do morador; sem texto, só ele.
    iaUnidade: (id, texto, nomeMorador) =>
      ia(id, 'POST', 'unidade', {
        ...(texto != null ? { texto } : {}),
        ...(nomeMorador ? { nome_morador: nomeMorador } : {}),
      }),
    // documento / documento_tipo (cpf | rg | outro): só quando a pessoa disse; a API confere por dentro.
    // tipo (visita|entrega|servico|outro): opcional; com entrega, a entrega esperada hoje basta.
    iaEsperado: (id, nome, { documento, documento_tipo, tipo } = {}) =>
      ia(id, 'POST', 'esperado', {
        nome,
        ...(documento ? { documento } : {}),
        ...(documento && documento_tipo ? { documento_tipo } : {}),
        ...(tipo ? { tipo } : {}),
      }),
    // documento e empresa são opcionais: só vão quando a pessoa disse (a API guarda no pedido).
    // consentimento_rosto / maior_idade: a resposta do próprio visitante (só em visita/serviço).
    // prova_consentimento (C06, 12/12): as falas mascaradas + versão das perguntas que o executor anexou;
    // a lista fixa daqui a cortava em silêncio e a declaração ficava sem prova (teste de contrato em ia-api).
    // 14/12 (revisão, crítico 1): o PIN do convite (spec 2026-12-14-ia-convite-pin) — a lista fixa o cortava.
    iaPedido: (id, { nome, motivo, tipo, documento, documento_tipo, empresa, consentimento_rosto, maior_idade, prova_consentimento, pin_convite }) =>
      ia(id, 'POST', 'pedido', {
        nome,
        motivo,
        tipo,
        ...(documento ? { documento } : {}),
        ...(documento && documento_tipo ? { documento_tipo } : {}),
        ...(empresa ? { empresa } : {}),
        ...(typeof consentimento_rosto === 'boolean' ? { consentimento_rosto } : {}),
        ...(typeof maior_idade === 'boolean' ? { maior_idade } : {}),
        ...(prova_consentimento && typeof prova_consentimento === 'object' ? { prova_consentimento } : {}),
        ...(typeof pin_convite === 'string' && pin_convite ? { pin_convite } : {}),
      }, PRAZO_AVISO_MS),
    iaSituacao: (id) => ia(id, 'GET', 'pedido'),
    // C01 (revisão 12/12): o nome confirmado (e o documento, se disse) para a API conferir o bloqueio.
    iaChamar: (id, { nome, documento, documento_tipo } = {}) => ia(id, 'POST', 'chamar', dito({ nome, documento, documento_tipo })),
    iaPergunta: (id, pergunta) => ia(id, 'POST', 'pergunta', { pergunta }, PRAZO_PERGUNTA_MS),
    iaResponsavel: (id, { motivo, resumo, nome, documento, documento_tipo }) =>
      ia(id, 'POST', 'responsavel', { motivo, resumo, ...dito({ nome, documento, documento_tipo }) }),
    iaAlerta: (id, { motivo, urgente }) => ia(id, 'POST', 'alerta', { motivo, urgente }),
    // Foto do rosto conferida pela API; volta só { ok } ou { ok: false, motivo }.
    iaFoto: (id) => ia(id, 'POST', 'foto', {}, PRAZO_FOTO_MS),
    iaFim: (id, relatorio) => ia(id, 'POST', 'fim', relatorio),

    // Escuta do porteiro: o texto vai só no corpo (nunca no caminho nem em log).
    escutaInicio: (id) => porId(id, 'escuta', 'POST', 'inicio', {}),
    // `fala` = { id, ts }: o número da fala na escuta (1, 2...) e quando ela ficou final (ms). Opcionais
    // para a API (corpo sem DTO de classe: o ValidationPipe não corta campo a mais).
    escutaTrecho: (id, texto, fala) => porId(id, 'escuta', 'POST', 'trecho', {
      texto,
      ...(Number.isSafeInteger(fala?.id) ? { id: fala.id } : {}),
      ...(Number.isFinite(fala?.ts) ? { ts: fala.ts } : {}),
    }),
    escutaFim: (id, motivo) => porId(id, 'escuta', 'POST', 'fim', { motivo }),
  };
}
