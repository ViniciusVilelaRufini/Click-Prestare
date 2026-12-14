// Máquina de estados de uma chamada do interfone. Pura: não fala com o
// Asterisk nem com a API — cada método devolve a lista de AÇÕES que o serviço
// (servico.js) executa em ordem. Uma transição por vez; depois de `encerrada`
// nada mais acontece (quem tentar entrar é recusado).
//
// Estados: chamando → portaria → ia → atendida | encerrada.
// Tipos: facial_unidade (visitante no facial), portaria_unidade (console liga
// para a unidade), unidade_portaria (morador liga para a portaria),
// portaria_facial (console liga para o facial do portão).
//
// `ia` (portaria virtual, só nos tipos do facial): o agente (src/ia/agente.js)
// conversa com o visitante. Nada abre portão a partir daqui: o estado não tem
// ação de DTMF nem de portão própria. Só o morador chamado pela IA
// (chamarMoradorIa) entra, e aí a chamada vira `atendida` como de costume.

// facial_portaria: visitante no facial chamando direto a portaria/central
// (sem tocar morador): nasce em `portaria`, com vídeo como o facial_unidade.
// portaria_facial: o console liga PARA o facial (o porteiro fala com quem está no portão). A origem é
// o console (WebRTC); o facial é chamado por nós (ligar_facial) e entra por facialAtendeu. Sem IA e
// sem transferência: tocou sem resposta = não atendida. Escuta (01/12): sim, como na facial_portaria
// atendida pelo porteiro (cadastro rápido no console), no canal do facial (canalFacial), não na origem.
// unidade_facial (30/11): o mesmo, com a origem no app do MORADOR (ele liga para o facial do
// condomínio, "Ver portão"). Para a API quem atende é o próprio morador (abrir segue a regra do morador).
// Escuta (01/12): sim, como na portaria_facial — no canal do facial (canalFacial), nunca no app (a origem).
const TIPOS = new Set(['facial_unidade', 'facial_portaria', 'portaria_unidade', 'unidade_portaria', 'portaria_facial', 'unidade_facial']);

const RESULTADO_POR_PAPEL = {
  // portaria_facial: quem conversa é o porteiro que ligou.
  facial: 'atendida_portaria',
  morador: 'atendida_morador',
  monitor: 'atendida_morador',
  portaria: 'atendida_portaria',
  central: 'atendida_central',
};

export const IA_FIM_S = 305; // o agente corta aos 300 s (no máximo, mesmo adiando pelo toque); isto é a rede de segurança
const AVISO_TOQUE_MORADOR_IA = 'O morador não atendeu.';
export const AVISO_TOQUE_RESPONSAVEL_IA = 'O responsável não atendeu.';
// Morador chamado pela IA: a janela fica aberta 5 s além do toque. Quem toca em Atender no fim do toque
// chega 1 a 3 s depois (ICE do WebRTC); o aviso à IA e o ia_toque_esgotado saem só no fim da folga.
const FOLGA_TOQUE_MORADOR_IA_S = 5;
/**
 * Observador da portaria virtual (14/12, spec 2026-12-14-assumir-pedido-ia-ao-vivo): o morador entra MUDO na
 * ponte da IA (depois do som de LGPD, que o serviço toca uma vez por chamada) e pode assumir a conversa.
 */
export const MAX_OBSERVADORES = 2;
export const SOM_ASSUMIU = 'vou-passar-para-o-morador';

export function criarChamada({
  id,
  tipo,
  toqueS,
  toquePortariaS,
  maxConversaS = 180,
  avisoAntesS = 30,
  canalOrigem,
  monitores = [],
  contaFacial = null, // portaria_facial/unidade_facial: conta SIP do facial chamado (fac<id>)
  uidOrigem = null, // portaria_facial/unidade_facial: o porteiro ou o morador que ligou (vai no `atendida`)
  relogio = Date.now,
}) {
  if (!TIPOS.has(tipo)) throw new Error(`Tipo de chamada desconhecido: ${tipo}`);
  const toquePortaria = toquePortariaS ?? toqueS;

  const nasceNaPortaria = tipo === 'unidade_portaria' || tipo === 'facial_portaria';
  const facialNoTerminal = tipo === 'facial_unidade' || tipo === 'facial_portaria';
  const ligaParaFacial = tipo === 'portaria_facial' || tipo === 'unidade_facial';
  // Quem conversa com o facial: o porteiro (portaria_facial) ou o morador (unidade_facial).
  const papelDeQuemLigou = tipo === 'unidade_facial' ? 'morador' : 'portaria';
  let estado = nasceNaPortaria ? 'portaria' : 'chamando';
  let iniciada = false;
  let aguardandoResposta = false; // toque_esgotado enviado, esperando a API
  let aguardandoPortaria = false; // portaria_esgotada enviado, esperando a API
  let moradorChamado = false; // a IA chamou o morador e o toque não esgotou
  let avisoToqueIa = AVISO_TOQUE_MORADOR_IA; // texto do aviso se esse toque esgotar (morador ou responsável)
  let iaDesde = null; // quando a chamada entrou em `ia` (duração do resultado atendida_ia)
  // R-emerg (30/11): a IA estava lotada (ia_lotada enviado, esperando a API) e, se a API mandou para a
  // portaria, o toque que esgotar lá encerra sem voltar a perguntar pela IA.
  let aguardandoLotada = false;
  let semIaNaPortaria = false;
  let atendida = null; // { papel, uid, canal, em }
  const observadores = new Map(); // uid -> canal (mudos na ponte da IA)
  let avisoObservadorTocou = false; // o som de LGPD toca uma vez por chamada

  /** Tira os observadores (todos, ou os de `canais`) e devolve a ação para o serviço desligá-los. */
  function sairObservadores(motivo, manter = null) {
    const canais = [];
    for (const [uid, canal] of [...observadores]) {
      if (canal === manter) continue;
      observadores.delete(uid);
      canais.push(canal);
    }
    return canais.length ? [{ acao: 'desligar_observadores', canais, motivo }] : [];
  }

  const duracao = () => {
    const em = atendida?.em ?? iaDesde;
    return em == null ? 0 : Math.max(0, Math.round((relogio() - em) / 1000));
  };

  // mensagem: false (nada), true (ninguem-atendeu) ou o nome do som.
  function fechar(resultado, { mensagem = false } = {}) {
    const d = duracao();
    estado = 'encerrada';
    aguardandoResposta = false;
    aguardandoPortaria = false;
    moradorChamado = false;
    // Observadores saem antes de tudo: o facial nunca fica numa ponte com canal só de áudio sobrando.
    const acoes = sairObservadores('fim');
    if (mensagem) acoes.push({ acao: 'tocar_mensagem', som: mensagem === true ? 'ninguem-atendeu' : mensagem });
    acoes.push({ acao: 'desligar_tudo' });
    acoes.push({ acao: 'evento', evento: 'encerrada', resultado, duracao_s: d });
    return acoes;
  }

  // Ninguém atendeu: só o visitante no facial ouve a mensagem; console e app
  // mostram o próprio aviso quando a chamada cai sem ter sido atendida.
  const naoAtendida = () => fechar('nao_atendida', { mensagem: facialNoTerminal });
  const fecharAtendida = () =>
    fechar(atendida.papel === 'facial' ? RESULTADO_POR_PAPEL[papelDeQuemLigou] : (RESULTADO_POR_PAPEL[atendida.papel] ?? 'atendida_morador'));
  // Saída do estado ia por fora do agente: o agente fecha primeiro (ia/fim leva o motivo).
  const fecharIa = (motivo, resultado) => [{ acao: 'ia_encerrar', motivo }, ...fechar(resultado)];

  function irParaPortaria() {
    estado = 'portaria';
    aguardandoResposta = false;
    return [{ acao: 'agendar', nome: 'toque_portaria', s: toquePortaria }];
  }

  function irParaIa() {
    estado = 'ia';
    aguardandoResposta = false;
    aguardandoPortaria = false;
    moradorChamado = false;
    iaDesde = relogio();
    return [
      { acao: 'cancelar_toques' },
      { acao: 'desligar_monitores' },
      { acao: 'atender_origem' },
      { acao: 'iniciar_ia' },
      { acao: 'agendar', nome: 'ia_fim', s: IA_FIM_S },
    ];
  }

  // Papel × estado: o morador só atende enquanto toca no apartamento; o
  // porteiro só depois que a chamada foi para a portaria (unidade_portaria já
  // nasce lá). Token válido pego antes da transferência não vale depois dela.
  const PODE_ENTRAR = { morador: 'chamando', portaria: 'portaria', central: 'portaria' };

  // Em `ia` só entra o morador (app ou monitor) que a IA chamou, dentro do toque.
  function entrouNaIa({ papel, uid, canal }) {
    if (!moradorChamado || (papel !== 'morador' && papel !== 'monitor')) return [{ acao: 'recusar_canal', canal }];
    atendida = { papel, uid, canal, em: relogio() };
    estado = 'atendida';
    moradorChamado = false;
    // Quem estava assistindo sai antes de a conversa passar ao morador/responsável chamado.
    const acoes = sairObservadores('responsavel');
    // Canal do monitor foi originado por nós e já chega atendido.
    if (papel !== 'monitor') acoes.push({ acao: 'atender_canal', canal });
    acoes.push(
      // O facial já está na ponte com a IA: o morador entra nela e ouve a apresentação.
      { acao: 'ponte_adicionar', canais: [canal] },
      { acao: 'cancelar_toques' },
      { acao: 'ia_morador_atendeu', uid },
      { acao: 'evento', evento: 'atendida', papel, uid },
    );
    // O morador que a IA chamou também tem a tela com o nome/CPF ouvidos. O serviço adia o início até
    // a IA sair da ponte (a escuta é só do visitante e não pode tocar o aviso por cima da apresentação).
    if (papel === 'morador') acoes.push({ acao: 'iniciar_escuta' });
    acoes.push(
      { acao: 'agendar', nome: 'aviso', s: maxConversaS - avisoAntesS },
      { acao: 'agendar', nome: 'fim', s: maxConversaS },
    );
    return acoes;
  }

  /** portaria_facial/unidade_facial: o facial que nós chamamos atendeu (o canal originado já chega atendido). */
  function facialAtendeu(canal) {
    if (!ligaParaFacial || estado !== 'chamando') return [{ acao: 'recusar_canal', canal }];
    atendida = { papel: 'facial', uid: uidOrigem, canal, em: relogio() };
    estado = 'atendida';
    const acoes = [
      { acao: 'atender_origem' },
      // O FACIAL entra primeiro na ponte (bancada 30/11): com o app/console primeiro, o Asterisk espelha no facial a
      // topologia de quem entrou antes (vídeo recvonly) e o VTO Dahua corta o vídeo. Com o facial primeiro é o
      // mesmo arranjo da chamada que o facial faz (facial_unidade), em que o vídeo funciona.
      { acao: 'ponte', canais: [canal, canalOrigem] },
      { acao: 'cancelar_toques' },
      // Para a API quem atendeu é quem ligou (porteiro ou morador): abrir o portão segue a regra de quem atendeu.
      { acao: 'evento', evento: 'atendida', papel: papelDeQuemLigou, uid: uidOrigem },
    ];
    // Pedido do dono (01/12): quem ligou (o porteiro no console ou o morador no app, "Ver portão") também tem o
    // cadastro rápido com o nome/CPF ouvidos. A escuta ouve o canal do facial (canalFacial), nunca a origem; a API
    // decide se vale (condomínio da portaria virtual, quem ligou).
    acoes.push({ acao: 'iniciar_escuta' });
    acoes.push(
      { acao: 'agendar', nome: 'aviso', s: maxConversaS - avisoAntesS },
      { acao: 'agendar', nome: 'fim', s: maxConversaS },
    );
    return acoes;
  }

  /** Morador assistindo a portaria virtual: atendido, mudo, e na ponte só depois do aviso (serviço). */
  function observadorEntrou({ papel, uid, canal }) {
    if (estado !== 'ia' || papel !== 'morador') return [{ acao: 'recusar_canal', canal }];
    const acoes = [];
    const anterior = observadores.get(uid);
    if (anterior !== undefined) {
      observadores.delete(uid);
      acoes.push({ acao: 'desligar_observadores', canais: [anterior], motivo: 'reentrou' });
    } else if (observadores.size >= MAX_OBSERVADORES) {
      return [{ acao: 'recusar_canal', canal }];
    }
    observadores.set(uid, canal);
    const aviso = !avisoObservadorTocou;
    avisoObservadorTocou = true;
    acoes.push(
      { acao: 'atender_canal', canal },
      { acao: 'mutar_canal', canal },
      { acao: 'observador_entrar', canal, uid, aviso },
      { acao: 'evento', evento: 'observando', uid },
    );
    return acoes;
  }

  function entrou({ papel, uid, canal, modo }) {
    if (estado === 'encerrada' || estado === 'atendida') return [{ acao: 'recusar_canal', canal }];
    if (modo === 'observar') return observadorEntrou({ papel, uid, canal });
    // Ligação para o facial: só o facial chamado entra (facialAtendeu); token de app/console não.
    if (ligaParaFacial) return [{ acao: 'recusar_canal', canal }];
    if (estado === 'ia') return entrouNaIa({ papel, uid, canal });
    if (Object.hasOwn(PODE_ENTRAR, papel) && PODE_ENTRAR[papel] !== estado) return [{ acao: 'recusar_canal', canal }];
    atendida = { papel, uid, canal, em: relogio() };
    estado = 'atendida';
    aguardandoResposta = false;
    aguardandoPortaria = false;
    const acoes = [{ acao: 'atender_origem' }];
    // Canal do monitor foi originado por nós e já chega atendido.
    if (papel !== 'monitor') acoes.push({ acao: 'atender_canal', canal });
    acoes.push(
      { acao: 'ponte', canais: [canalOrigem, canal] },
      { acao: 'cancelar_toques' },
      { acao: 'desligar_monitores' },
      { acao: 'evento', evento: 'atendida', papel, uid },
    );
    // Escuta (a IA transcreve a voz do visitante): o porteiro num facial e o morador que atende no app
    // um facial_unidade (a tela da chamada dele mostra o nome/CPF ouvidos). Nunca com a central, o
    // monitor ou a IA na ponte. O morador chamado pela IA entra por entrouNaIa, que também pede a escuta.
    if ((papel === 'portaria' && facialNoTerminal) || (papel === 'morador' && tipo === 'facial_unidade')) {
      acoes.push({ acao: 'iniciar_escuta' });
    }
    acoes.push(
      { acao: 'agendar', nome: 'aviso', s: maxConversaS - avisoAntesS },
      { acao: 'agendar', nome: 'fim', s: maxConversaS },
    );
    return acoes;
  }

  return {
    id,
    tipo,
    canalOrigem,
    toqueS,
    get estado() { return estado; },
    get canalAtendido() { return atendida?.canal ?? null; },
    get papelAtendido() { return atendida?.papel ?? null; },
    /** Observadores mudos na ponte da IA (uid -> canal). */
    get observadores() { return observadores; },
    /** Canal do facial na chamada (vídeo e DTMF): a origem nos tipos do facial; o atendido na portaria_facial. */
    get canalFacial() {
      if (facialNoTerminal) return canalOrigem;
      return ligaParaFacial && atendida ? atendida.canal : null;
    },

    iniciar() {
      if (iniciada || estado === 'encerrada') return [];
      iniciada = true;
      if (nasceNaPortaria) {
        return [{ acao: 'tocar_origem' }, { acao: 'agendar', nome: 'toque_portaria', s: toquePortaria }];
      }
      if (ligaParaFacial) {
        if (!contaFacial) return fechar('falha');
        return [
          { acao: 'tocar_origem' },
          { acao: 'agendar', nome: 'toque', s: toqueS },
          { acao: 'ligar_facial', conta: contaFacial },
        ];
      }
      return [
        { acao: 'tocar_origem' },
        { acao: 'agendar', nome: 'toque', s: toqueS },
        ...monitores.map((conta) => ({ acao: 'ligar_monitor', conta })),
      ];
    },

    entrou,

    facialAtendeu,

    /** portaria_facial: o canal do facial caiu antes de atender (recusou, ocupado) ou nem saiu (`falha`). */
    facialNaoAtendeu({ falha = false } = {}) {
      if (!ligaParaFacial || estado !== 'chamando') return [];
      return falha ? fechar('falha') : naoAtendida();
    },

    monitorAtendeu(conta, canal) {
      return entrou({ papel: 'monitor', uid: Number(String(conta).replace(/^mon-?/, '')), canal });
    },

    expirou(nome) {
      if (nome === 'toque') {
        if (estado !== 'chamando' || aguardandoResposta) return [];
        // Portaria ligando para a unidade não transfere: só avisa que ninguém atendeu.
        // facial_portaria nunca fica em 'chamando' (nasce em 'portaria'), então não chega aqui.
        if (tipo !== 'facial_unidade') return naoAtendida();
        aguardandoResposta = true;
        return [{ acao: 'evento', evento: 'toque_esgotado' }];
      }
      if (nome === 'toque_portaria') {
        if (estado !== 'portaria' || aguardandoPortaria) return [];
        // Facial: a API decide se a portaria virtual atende (respostaPortaria).
        if (!facialNoTerminal || semIaNaPortaria) return naoAtendida();
        aguardandoPortaria = true;
        return [{ acao: 'evento', evento: 'portaria_esgotada' }];
      }
      if (nome === 'toque_morador_ia') {
        if (estado !== 'ia' || !moradorChamado) return [];
        moradorChamado = false;
        return [{ acao: 'ia_aviso', texto: avisoToqueIa }, { acao: 'evento', evento: 'ia_toque_esgotado' }];
      }
      if (nome === 'ia_fim') return estado === 'ia' ? fecharIa('tempo', 'atendida_ia') : [];
      if (nome === 'aviso') return estado === 'atendida' ? [{ acao: 'tocar_mensagem_ponte', som: 'beep' }] : [];
      if (nome === 'fim') return estado === 'atendida' ? fecharAtendida() : [];
      return [];
    },

    /** Resposta da API ao toque_esgotado: 'portaria' | 'ia' | 'encerrar'. */
    resposta(proximo) {
      if (estado !== 'chamando' || !aguardandoResposta) return [];
      if (proximo === 'portaria') return irParaPortaria();
      if (proximo === 'ia') return irParaIa();
      return naoAtendida();
    },

    /** Resposta da API à portaria_esgotada: 'ia' | 'encerrar'. */
    respostaPortaria(proximo) {
      if (estado !== 'portaria' || !aguardandoPortaria) return [];
      return proximo === 'ia' ? irParaIa() : naoAtendida();
    },

    forcarPortaria() {
      return estado === 'chamando' && !ligaParaFacial ? irParaPortaria() : [];
    },

    /** Controle (API → voz) ou API na criação: a portaria virtual atende agora. */
    forcarIa() {
      if (!facialNoTerminal || (estado !== 'chamando' && estado !== 'portaria')) return [];
      return irParaIa();
    },

    /** Fim do agente (aoTerminar, ou iniciar sem ok). Fora de `ia` é ignorado. */
    iaTerminou({ resultado } = {}) {
      if (estado !== 'ia') return [];
      const r = resultado === 'nao_atendida' ? 'nao_atendida' : 'atendida_ia';
      return fechar(r, { mensagem: r === 'nao_atendida' ? 'portaria-virtual-indisponivel' : false });
    },

    /**
     * R-emerg (30/11): a portaria virtual está lotada (ou só sobrou a vaga reservada à emergência). A
     * API decide (ia_lotada): porteiro online → a chamada vai para a portaria; senão o serviço tenta a
     * vaga reservada no modo emergência (respostaIaLotada('emergencia')) ou encerra.
     */
    iaLotada() {
      if (estado !== 'ia' || aguardandoLotada) return [];
      aguardandoLotada = true;
      return [{ acao: 'evento', evento: 'ia_lotada' }];
    },

    /** Resposta ao ia_lotada: 'portaria' | 'emergencia' (decidido pelo serviço) | 'encerrar'. */
    respostaIaLotada(proximo) {
      if (estado !== 'ia' || !aguardandoLotada) return [];
      aguardandoLotada = false;
      if (proximo === 'portaria') {
        semIaNaPortaria = true;
        iaDesde = null;
        return irParaPortaria();
      }
      if (proximo === 'emergencia') return [{ acao: 'iniciar_ia', modo: 'emergencia' }];
      return fechar('nao_atendida', { mensagem: 'portaria-virtual-indisponivel' });
    },

    /** A IA chamou o morador (ferramenta chamar_morador): abre a janela do toque. */
    chamarMoradorIa(s, aviso = AVISO_TOQUE_MORADOR_IA) {
      if (estado !== 'ia') return [];
      moradorChamado = true;
      avisoToqueIa = aviso;
      const toque = Number.isFinite(Number(s)) && Number(s) > 0 ? Number(s) : toqueS;
      return [{ acao: 'agendar', nome: 'toque_morador_ia', s: toque + FOLGA_TOQUE_MORADOR_IA_S }];
    },

    /**
     * O observador `uid` toma a conversa (controle `assumir`, vindo da API): os outros saem, toca o aviso
     * ao visitante, o microfone abre e a IA se despede como quando atende o morador que ela chamou.
     */
    assumir(uid) {
      const canal = observadores.get(uid);
      if (estado !== 'ia' || canal === undefined) return [];
      const acoes = sairObservadores('assumiu', canal);
      observadores.delete(uid);
      atendida = { papel: 'morador', uid, canal, em: relogio() };
      estado = 'atendida';
      moradorChamado = false;
      acoes.push(
        { acao: 'cancelar_toques' },
        { acao: 'tocar_ponte', som: SOM_ASSUMIU },
        { acao: 'desmutar_canal', canal },
        { acao: 'ia_morador_atendeu', uid },
        { acao: 'evento', evento: 'atendida', papel: 'morador', uid },
        { acao: 'iniciar_escuta' },
        { acao: 'agendar', nome: 'aviso', s: maxConversaS - avisoAntesS },
        { acao: 'agendar', nome: 'fim', s: maxConversaS },
      );
      return acoes;
    },

    /** O aviso de LGPD não tocou: o próximo observador toca de novo (ninguém entra sem o aviso). */
    avisoObservadorFalhou() {
      avisoObservadorTocou = false;
    },

    /** O canal de um observador caiu (app fechado, rede). */
    observadorSaiu(canal) {
      for (const [uid, c] of observadores) {
        if (c !== canal) continue;
        observadores.delete(uid);
        return [{ acao: 'evento', evento: 'observador_saiu', uid }];
      }
      return [];
    },

    origemDesligou() {
      if (estado === 'encerrada') return [];
      if (estado === 'atendida') return fecharAtendida();
      if (estado === 'ia') return fecharIa('origem', 'atendida_ia');
      return fechar('cancelada');
    },

    participanteDesligou(canal) {
      if (estado !== 'atendida' || canal !== atendida.canal) return [];
      return fecharAtendida();
    },

    encerrar() {
      if (estado === 'encerrada') return [];
      if (estado === 'atendida') return fecharAtendida();
      if (estado === 'ia') return fecharIa('controle', 'atendida_ia');
      // Facial encerrado pela portaria sem atender = não atendida; ligação
      // originada pelo console/app encerrada antes de atender = cancelada.
      return fechar(facialNoTerminal ? 'nao_atendida' : 'cancelada');
    },

    falhou() {
      if (estado === 'encerrada') return [];
      if (estado === 'ia') return fecharIa('erro', 'falha');
      return fechar('falha');
    },
  };
}
