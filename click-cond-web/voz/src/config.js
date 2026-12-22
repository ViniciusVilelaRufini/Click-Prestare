// Configuração do serviço, toda vinda do ambiente (/etc/prestare-voz.env na EC2).
// Sem os segredos o serviço não sobe: falha fechado.
import { IA_FIM_S } from './chamada.js';

const OBRIGATORIOS = ['VOZ_INTERNAL_TOKEN', 'VOZ_TOKEN_SECRET', 'VOZ_ARI_SENHA'];
const SENSIBILIDADES = new Set(['HIGH', 'MEDIUM', 'LOW']);
const texto = (v) => String(v ?? '').trim();
const inteiroPositivo = (v) => (/^\d{1,4}$/.test(texto(v)) && Number(texto(v)) > 0 ? Number(texto(v)) : null);

export function lerConfig(env) {
  const faltando = OBRIGATORIOS.filter((k) => !env[k] || !String(env[k]).trim());
  if (faltando.length) throw new Error(`Configuração incompleta: faltam ${faltando.join(', ')}`);
  return {
    apiBase: env.VOZ_API_BASE || 'https://api.prestarecondominios.com.br/api',
    vozToken: env.VOZ_INTERNAL_TOKEN,
    tokenSecret: env.VOZ_TOKEN_SECRET,
    ariUrl: env.VOZ_ARI_URL || 'http://127.0.0.1:8088',
    ariUser: env.VOZ_ARI_USUARIO || 'prestare',
    ariPass: env.VOZ_ARI_SENHA,
    pjsipArquivo: env.VOZ_PJSIP_ARQUIVO || '/etc/asterisk/pjsip_prestare.conf',
    controlePorta: Number(env.VOZ_CONTROLE_PORTA || 443),
    certDir: env.VOZ_CERT_DIR || '/etc/prestare-voz/tls',
    // 12/12 (C20): guarda do handshake do WSS (nginx auth_request; guarda-ws.js), só no loopback.
    // Sem VOZ_WS_TOKEN_OBRIGATORIO=1 o handshake sem token ainda passa (transição até a API nova
    // mandar o wss com ?t=<token> a todos); token presente e inválido é recusado sempre.
    wsGuardaPorta: Number(env.VOZ_WS_GUARDA_PORTA || 8090),
    wsTokenObrigatorio: ['1', 'true'].includes(texto(env.VOZ_WS_TOKEN_OBRIGATORIO).toLowerCase()),
    // Drenagem no SIGTERM (deploy/reinício): espera as chamadas em curso até isto (segundos).
    // 12/12 (C19): eram 180 s, de quando a IA cortava aos 180; ela passou a 300 s (IA_FIM_S = 305) e a
    // conversa em curso caía muda no deploy. Agora a conversa inteira da IA cabe, com folga para a fila
    // de fala do encerramento. O TimeoutStopSec do prestare-voz.service precisa ser maior (hoje 360 s).
    drenarMaxS: inteiroPositivo(env.VOZ_DRENAR_MAX_S) ?? IA_FIM_S + 30,
    // Portaria virtual (todas opcionais; sem VOZ_IA_PROVA_* a prova fica desligada).
    ia: {
      // Trava do voz: só "1" (ou "true") liga o atendimento pela IA nas chamadas reais.
      ativa: ['1', 'true'].includes(texto(env.VOZ_IA_ATIVA).toLowerCase()),
      maxSessoes: inteiroPositivo(env.VOZ_IA_MAX_SESSOES) ?? 10,
      // 12/12 (C27): teto de sessões normais por condomínio; null = metade do pool, no mínimo 2 (servico.js).
      maxPorCondominio: inteiroPositivo(env.VOZ_IA_MAX_POR_CONDOMINIO),
      regiao: texto(env.VOZ_IA_REGIAO) || 'us-east-1',
      modelo: texto(env.VOZ_IA_MODELO) || 'amazon.nova-2-5-sonic',
      voz: texto(env.VOZ_IA_VOZ) || 'carolina',
      sensibilidade: SENSIBILIDADES.has(texto(env.VOZ_IA_SENSIBILIDADE).toUpperCase())
        ? texto(env.VOZ_IA_SENSIBILIDADE).toUpperCase()
        : 'MEDIUM',
      // Vigia de mídia (ia/vigia-midia.js): 'encerrar' (padrão), 'log' (só registra) ou 'desligado'.
      vigia: ['log', 'desligado'].includes(texto(env.VOZ_IA_VIGIA).toLowerCase()) ? texto(env.VOZ_IA_VIGIA).toLowerCase() : 'encerrar',
      // Meio-duplex contra eco (ia/midia-externa.js): ms de microfone zerado depois do último quadro da
      // IA enviado. 700 desde a bancada de 28/11; a análise de 10/12 mostrou que corta o começo de quem
      // responde rápido. Ajustável sem deploy para medir (A/B); 50–2000, fora disso fica 700.
      ecoMs: (() => {
        const v = inteiroPositivo(env.VOZ_IA_ECO_MS);
        return v != null && v >= 50 && v <= 2000 ? v : 700;
      })(),
      // Resgate da fala na cauda do meio-duplex (ia/midia-externa.js, 12/12): 'ligado' (padrão desde 22/12: a fala
      // resgatada vai ao motor; nas chamadas reais o eco do terminal ficou em 0 e no A/B sintético os nomes certos
      // foram de 6 para 11 em 15), 'medir' (só calcula e conta na telemetria, não envia) ou 'desligado'. A guarda (ms depois do último quadro da IA em que energia ainda é eco) é ajustável sem
      // deploy: 100–2000; fora disso fica 400. Se um terminal novo mostrar eco_alem_guarda > 0, voltar a 'medir' (SSM) ou subir a guarda.
      ecoResgate: ['medir', 'desligado'].includes(texto(env.VOZ_IA_ECO_RESGATE).toLowerCase()) ? texto(env.VOZ_IA_ECO_RESGATE).toLowerCase() : 'ligado',
      ecoGuardaMs: (() => {
        const v = inteiroPositivo(env.VOZ_IA_ECO_GUARDA_MS);
        return v != null && v >= 100 && v <= 2000 ? v : 400;
      })(),
      // Conferência do nome pelo dicionário IBGE+TSE (ia/nome-suspeito.js): 'log' (padrão: só registra
      // quando dispararia), 'ligado' (a IA pede para repetir/soletrar uma vez), 'primeiro' (N1, 12/12:
      // como o 'ligado', mas só pela suspeita no primeiro nome; sobrenome raro só vai ao log) ou 'desligado'.
      conferirNome: ['ligado', 'primeiro', 'desligado'].includes(texto(env.VOZ_IA_CONFERIR_NOME).toLowerCase())
        ? texto(env.VOZ_IA_CONFERIR_NOME).toLowerCase()
        : 'log',
      // Leitura da soletração pelo agente (ia/soletracao.js, N7): 'log' (padrão: só registra o que
      // trocaria e a forma da janela, sem o nome), 'ligado' (troca a palavra soletrada no nome do
      // visitante) ou 'desligado'.
      soletracao: ['ligado', 'desligado'].includes(texto(env.VOZ_IA_SOLETRACAO).toLowerCase())
        ? texto(env.VOZ_IA_SOLETRACAO).toLowerCase()
        : 'log',
      // C09 (12/12): só "1" (ou "true") toca o aviso de gravação como som fixo (sound:prestare/aviso-ia,
      // deploy/gerar-sons.sh) antes de o áudio do facial ir ao motor; desligado, a própria IA diz o aviso
      // (uma voz só, decisão de 28/11). Ligar só com o som instalado na EC2 (sem ele, a IA diz o aviso).
      avisoSom: ['1', 'true'].includes(texto(env.VOZ_IA_AVISO_SOM).toLowerCase()),
      provaNumeros: texto(env.VOZ_IA_PROVA_NUMEROS),
      provaContas: texto(env.VOZ_IA_PROVA_CONTAS),
      precos: texto(env.VOZ_IA_PRECOS),
    },
    // Escuta do porteiro (Amazon Transcribe): só "1" (ou "true") em VOZ_ESCUTA_ATIVA liga.
    escuta: {
      ativa: ['1', 'true'].includes(texto(env.VOZ_ESCUTA_ATIVA).toLowerCase()),
      max: inteiroPositivo(env.VOZ_ESCUTA_MAX) ?? 5, // escutas ao mesmo tempo
      tetoS: inteiroPositivo(env.VOZ_ESCUTA_MAX_S) ?? 300, // duração máxima de cada escuta
      regiao: texto(env.VOZ_ESCUTA_REGIAO) || 'sa-east-1',
      // Taxa do PCM ao Transcribe: 16000 (μ-law interpolado, o de sempre) ou 8000 (μ-law decodificado,
      // sem reamostrar). Fica 16000 até a bancada de voz (test/bancada-escuta) provar que 8000 é melhor.
      taxa: texto(env.VOZ_ESCUTA_TAXA) === '8000' ? 8000 : 16000,
      // Vocabulário personalizado do Transcribe (deploy/criar-vocabulario-escuta.sh); vazio = sem.
      vocabulario: /^[0-9A-Za-z._-]{1,200}$/.test(texto(env.VOZ_ESCUTA_VOCABULARIO)) ? texto(env.VOZ_ESCUTA_VOCABULARIO) : null,
    },
  };
}
