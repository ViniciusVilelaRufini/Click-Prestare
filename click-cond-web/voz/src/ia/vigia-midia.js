// Vigia de mídia da portaria virtual. Depois que o facial entra na ponte, o Asterisk tem de estar
// mandando áudio a ele. A falha da bancada de 28/11 (ponte de 2: 0 pacote RTP ao facial, com a IA
// "conversando" e a chamada fechando como atendida) deixava o visitante até 3 min em silêncio; aqui
// ela vira erro do agente (som de indisponível) em cerca de 5 s.
//
// Regra, conservadora: a cada janela de 5 s compara os pacotes RTP que o Asterisk mandou ao facial
// (txcount do canal) com os de quando ele entrou na ponte. Cresceu: tudo certo, a vigia para. Não
// cresceu e a IA mandou pelo menos 0,5 s de fala ao Asterisk no período: falha. Não cresceu e a IA
// ainda não falou: sem conclusão, vigia mais uma janela (até 6). Sem estatística (ARI sem a rota, canal
// que sumiu): a vigia se desliga sem derrubar nada.
//
// Não pega a falha em que o facial recebe pacotes mas sem a voz da IA (o Asterisk descartando o que
// volta, como no slin16): isso só se vê ouvindo.

export const JANELA_VIGIA_MS = 5_000;
export const MIN_QUADROS_IA = 25; // 25 quadros de 20 ms = 0,5 s de fala da IA enviados ao Asterisk
export const MAX_JANELAS = 6;

export function vigiarMidia({
  ari,
  canal, // canal do facial
  midia, // mídia do canal da IA (quadrosEnviados)
  agendar, // (fn, ms): timer do dono (cancelado no fim da conversa)
  ativo = () => true,
  aoFalhar, // (motivo) => void
  log = console,
  tag = '[ia]',
  janelaMs = JANELA_VIGIA_MS,
  minQuadros = MIN_QUADROS_IA,
  maxJanelas = MAX_JANELAS,
}) {
  if (typeof ari?.estatisticasRtp !== 'function' || typeof midia?.quadrosEnviados !== 'function') return;
  const segundos = (n) => Math.round((n * janelaMs) / 100) / 10;
  const ler = () => Promise.resolve().then(() => ari.estatisticasRtp(canal)).catch(() => null);

  (async () => {
    let base = await ler();
    if (!ativo()) return;
    if (!base) {
      log.info?.(`${tag} vigia de mídia desligada: sem estatística RTP do facial`);
      return;
    }
    let quadros0 = midia.quadrosEnviados();
    let janelas = 0;
    const conferir = async () => {
      if (!ativo()) return;
      janelas += 1;
      const agora = await ler();
      if (!ativo()) return;
      if (!agora) {
        log.info?.(`${tag} vigia de mídia desligada: a estatística RTP do facial sumiu`);
        return;
      }
      const recebidos = agora.txcount - base.txcount;
      if (recebidos < 0) {
        // O contador caiu (instância RTP do facial refeita, ex.: renegociação): nova base, conta de novo.
        log.info?.(`${tag} vigia de mídia: contador RTP do facial recomeçou (${base.txcount} → ${agora.txcount}); nova base`);
        base = agora;
        quadros0 = midia.quadrosEnviados();
        proxima();
        return;
      }
      if (recebidos > 0) {
        log.info?.(`${tag} vigia de mídia: ${recebidos} pacotes de áudio ao facial em ${segundos(janelas)} s`);
        return;
      }
      const enviados = midia.quadrosEnviados() - quadros0;
      if (enviados >= minQuadros) {
        aoFalhar(`nenhum pacote de áudio saiu para o facial em ${segundos(janelas)} s, com ${enviados} quadros da IA enviados ao Asterisk`);
        return;
      }
      if (janelas >= maxJanelas) {
        log.info?.(`${tag} vigia de mídia sem conclusão: a IA não falou em ${segundos(janelas)} s`);
        return;
      }
      proxima();
    };
    const proxima = () => agendar(() => {
      conferir().catch((e) => log.warn?.(`${tag} vigia de mídia falhou: ${e.message}`));
    }, janelaMs);
    proxima();
  })().catch((e) => log.warn?.(`${tag} vigia de mídia falhou: ${e.message}`));
}
