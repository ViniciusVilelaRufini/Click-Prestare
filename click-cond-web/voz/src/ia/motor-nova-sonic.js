// Motor de voz sobre o Amazon Nova Sonic (Bedrock, InvokeModelWithBidirectionalStream).
// Interface "motor de voz" (a mesma do agente da Task 2):
//   iniciar({ sistema, voz, ferramentas, sensibilidade, aoAudio, aoTexto,
//             aoInterrompido, aoFerramenta, aoUso, aoFim })
//   enviarAudio(pcm16le)   PCM 16 kHz mono little-endian
//   enviarTexto(texto)     bloco de texto do "usuário" (avisos [sistema])
//   encerrar()             fecha a sessão (teto de 2 s)
// Entrada e saída são eventos JSON; o áudio vai e volta em base64.
//
// Cliente: o index.js cria um só (criarClienteBedrock) e o passa a todas as sessões; a credencial é
// resolvida no boot (aquecerCliente) e o cliente não é destruído no fim de uma sessão. O stream
// bidirecional é event stream: o NodeHttp2Handler abre uma sessão HTTP/2 isolada para cada um (não
// reaproveita a conexão entre chamadas), e o abort do stream fecha essa sessão.
import { randomUUID } from 'node:crypto';
import { BedrockRuntimeClient, InvokeModelWithBidirectionalStreamCommand } from '@aws-sdk/client-bedrock-runtime';
import { NodeHttp2Handler } from '@smithy/node-http-handler';

const TAXA_HZ = 16000;
const TETO_ENCERRAR_MS = 2000;
const TETO_FERRAMENTA_MS = 8000; // ferramenta que não responde vira { erro: 'tempo_esgotado' }
/**
 * C18 (auditoria 12/12): teto próprio de quem tem prazo HTTP maior que 8 s (api.js). Com o teto único, o
 * tirar_foto (até 12 s: snapshot pelo agente local + Rekognition + upload) voltava tempo_esgotado aos
 * 8 s, a IA seguia "sem rosto" com o sim válido do visitante e a foto aprovada chegava depois, sozinha.
 * Regra: teto do motor > prazo da API, para a resposta (ou o erro) vir da própria ferramenta. As demais
 * seguem em 8 s, para não alongar o silêncio de quem está no portão.
 * 12/12 (desencontros, tempo-turnos 6): o tirar_foto espera até 6 s o pedido de olhar para a câmera tocar
 * (ESPERA_FALA_ANTES_DA_FOTO_MS no agente) antes do snapshot: 14 s + 6 s.
 */
// Ciclos 14/12 (item 11): avisar_morador = prazo do pedido (PRAZO_AVISO_MS, 8 s) + a consulta da situação
// (5 s) quando o prazo estoura: 14 s.
export const TETO_POR_FERRAMENTA_MS = Object.freeze({ tirar_foto: 20_000, perguntar_condominio: 9_500, avisar_morador: 14_000 });
const INTERROMPIDO = /"interrupted"\s*:\s*true/;

/** Cliente Bedrock (HTTP/2) para todas as sessões do processo. */
export function criarClienteBedrock(regiao) {
  return criarClientePadrao(regiao);
}

/**
 * Resolve a credencial (papel da EC2 pelo IMDS) antes da primeira chamada; o SDK guarda e renova.
 * Nunca lança: `false` se não deu (a primeira sessão tenta de novo sozinha).
 */
export async function aquecerCliente(cliente, log = console) {
  const credencial = cliente?.config?.credentials;
  if (typeof credencial !== 'function') return false;
  const t0 = Date.now();
  try {
    await credencial();
    log.info?.(`[ia-motor] credencial do Bedrock pronta em ${Date.now() - t0} ms`);
    return true;
  } catch (e) {
    log.warn?.(`[ia-motor] credencial do Bedrock não resolvida: ${e.message}`);
    return false;
  }
}

function criarClientePadrao(regiao) {
  return new BedrockRuntimeClient({
    region: regiao,
    requestHandler: new NodeHttp2Handler({
      requestTimeout: 300_000,
      sessionTimeout: 300_000,
      disableConcurrentStreams: false,
      maxConcurrentStreams: 20,
    }),
  });
}

// Corpo da requisição: iterável assíncrono alimentado pelos envios.
function criarEntrada() {
  const itens = [];
  let acordar = null;
  let fechada = false;
  const despertar = () => { const f = acordar; acordar = null; f?.(); };
  return {
    empurrar(evento) {
      if (fechada) return false;
      itens.push(evento);
      despertar();
      return true;
    },
    fechar() { fechada = true; despertar(); },
    [Symbol.asyncIterator]() {
      return {
        async next() {
          while (!itens.length && !fechada) await new Promise((r) => { acordar = r; });
          if (itens.length) {
            const bytes = Buffer.from(JSON.stringify({ event: itens.shift() }), 'utf8');
            return { value: { chunk: { bytes } }, done: false };
          }
          return { value: undefined, done: true };
        },
        async return() { fechada = true; return { value: undefined, done: true }; },
      };
    },
  };
}

function estagioDe(campos) {
  if (!campos) return null;
  try {
    const obj = typeof campos === 'string' ? JSON.parse(campos) : campos;
    return obj?.generationStage ?? null;
  } catch {
    return null;
  }
}

export function criarMotorNovaSonic({
  regiao,
  modelo,
  cliente = null, // cliente do chamador (não é destruído aqui)
  fabricaCliente = criarClientePadrao, // sem `cliente`: cria um próprio, destruído no fim
  uuid = randomUUID,
  log = console,
  tetoFerramentaMs = TETO_FERRAMENTA_MS,
}) {
  let estado = 'novo'; // novo | aberto | fechando | fim
  let abrindo = null; // promessa do send enquanto a abertura está pendente
  let entrada = null;
  let op = null;
  let promptName = null;
  let audioNome = null;
  let saida = null; // promessa da leitura da saída
  let encerrando = null;
  let fimAvisado = false;
  let clienteProprio = null;
  // Abort do stream: com o cliente compartilhado é o que fecha a sessão HTTP/2 deste stream (abertura
  // pendente, ou o Bedrock que não fechou no teto do encerrar). Sem efeito depois que o stream acabou.
  const abortar = new AbortController();
  const estagioPorConteudo = new Map(); // contentId -> generationStage
  const ultimoEstagio = {}; // papel -> generationStage do último contentStart de texto
  // toolUse ainda sem o contentEnd TOOL: o resultado só vai depois dele (como nos exemplos da AWS).
  // Pareados pelo contentId; sem contentId, pela ordem de chegada.
  const ferramentasSemFim = []; // { contentId, toolUseId, resultado }

  const enviar = (evento) => entrada?.empurrar(evento);

  function chamar(nome, ...args) {
    try {
      return op?.[nome]?.(...args);
    } catch (e) {
      log.warn(`[ia-motor] ${nome} falhou: ${e.message}`);
      return undefined;
    }
  }

  function avisarFim(motivo, erro) {
    if (fimAvisado) return;
    fimAvisado = true;
    estado = 'fim';
    entrada?.fechar();
    destruirCliente();
    chamar('aoFim', erro ? { motivo, erro } : { motivo });
  }

  function destruirCliente() {
    abortar.abort();
    const c = clienteProprio;
    clienteProprio = null;
    if (c) {
      try { c.destroy(); } catch { /* sem conexão para fechar */ }
    }
  }

  // Roda a ferramenta já no toolUse, com teto de tempo; a promessa nunca rejeita (falha vira { erro }).
  async function executarFerramenta({ toolUseId, toolName, content }) {
    let args = {};
    try {
      args = content ? JSON.parse(content) : {};
    } catch {
      args = {};
    }
    let h;
    // O maior dos dois: um tetoFerramentaMs de teste (curto) não pode encurtar o da foto em produção,
    // e um maior (configurado) vale para todas.
    const tetoMs = Math.max(tetoFerramentaMs, TETO_POR_FERRAMENTA_MS[toolName] ?? 0);
    const teto = new Promise((r) => {
      h = setTimeout(() => {
        log.warn(`[ia-motor] ferramenta ${toolName} sem resposta em ${tetoMs} ms`);
        r({ erro: 'tempo_esgotado' });
      }, tetoMs);
      h.unref?.();
    });
    try {
      return await Promise.race([Promise.resolve().then(() => op.aoFerramenta({ nome: toolName, id: toolUseId, args })), teto]);
    } catch (e) {
      log.warn(`[ia-motor] ferramenta ${toolName} falhou: ${e.message}`);
      return { erro: 'a ferramenta falhou' };
    } finally {
      clearTimeout(h);
    }
  }

  // contentEnd TOOL: libera o toolUse do mesmo contentId (ou o mais antigo, se não vier
  // contentId ou não casar); o resultado sai assim que existir.
  function liberarFerramenta(contentId) {
    if (!ferramentasSemFim.length) return;
    let i = contentId ? ferramentasSemFim.findIndex((f) => f.contentId === contentId) : -1;
    if (i < 0) i = 0;
    const [f] = ferramentasSemFim.splice(i, 1);
    f.resultado.then((r) => enviarResultado(f.toolUseId, r));
  }

  function enviarResultado(toolUseId, resultado) {
    if (estado !== 'aberto') return;
    const contentName = uuid();
    enviar({
      contentStart: {
        promptName, contentName, interactive: false, type: 'TOOL', role: 'TOOL',
        toolResultInputConfiguration: { toolUseId, type: 'TEXT', textInputConfiguration: { mediaType: 'text/plain' } },
      },
    });
    enviar({ toolResult: { promptName, contentName, content: JSON.stringify(resultado ?? {}) } });
    enviar({ contentEnd: { promptName, contentName } });
  }

  function tratar(ev) {
    if (ev.contentStart) {
      const cs = ev.contentStart;
      if (cs.type === 'TEXT') {
        const estagio = estagioDe(cs.additionalModelFields);
        if (cs.contentId) estagioPorConteudo.set(cs.contentId, estagio);
        if (cs.role) ultimoEstagio[cs.role] = estagio;
      }
    } else if (ev.textOutput) {
      const t = ev.textOutput;
      const texto = String(t.content ?? '');
      if (INTERROMPIDO.test(texto)) {
        chamar('aoInterrompido');
        return;
      }
      const estagio = (t.contentId && estagioPorConteudo.get(t.contentId)) ?? ultimoEstagio[t.role] ?? 'FINAL';
      chamar('aoTexto', { papel: t.role, texto, final: estagio !== 'SPECULATIVE' });
    } else if (ev.audioOutput) {
      if (ev.audioOutput.content) chamar('aoAudio', Buffer.from(ev.audioOutput.content, 'base64'));
    } else if (ev.contentEnd) {
      if (ev.contentEnd.contentId) estagioPorConteudo.delete(ev.contentEnd.contentId);
      if (ev.contentEnd.stopReason === 'INTERRUPTED') chamar('aoInterrompido');
      if (ev.contentEnd.type === 'TOOL') liberarFerramenta(ev.contentEnd.contentId);
    } else if (ev.toolUse) {
      ferramentasSemFim.push({
        contentId: ev.toolUse.contentId ?? null,
        toolUseId: ev.toolUse.toolUseId,
        resultado: executarFerramenta(ev.toolUse),
      });
    } else if (ev.usageEvent) {
      const d = ev.usageEvent.details?.delta ?? {};
      chamar('aoUso', {
        falaEntrada: Number(d.input?.speechTokens) || 0,
        falaSaida: Number(d.output?.speechTokens) || 0,
        textoEntrada: Number(d.input?.textTokens) || 0,
        textoSaida: Number(d.output?.textTokens) || 0,
      });
    }
  }

  async function lerSaida(corpo) {
    try {
      for await (const parte of corpo) {
        if (parte?.chunk?.bytes) {
          let json;
          try {
            json = JSON.parse(Buffer.from(parte.chunk.bytes).toString('utf8'));
          } catch {
            log.warn('[ia-motor] evento de saída não é JSON; ignorado');
            continue;
          }
          if (json?.event) tratar(json.event);
        } else if (parte && typeof parte === 'object') {
          // Exceções do stream chegam como membro do evento (validationException, ...).
          const [nome] = Object.keys(parte);
          const err = new Error(`${nome}: ${parte[nome]?.message ?? 'sem mensagem'}`);
          err.name = nome;
          throw err;
        }
      }
      avisarFim('normal');
    } catch (e) {
      if (estado === 'fechando' || fimAvisado) {
        // Encerrando, ou o fim já foi dado e o abort fechou o stream: não é queda.
        log.info(`[ia-motor] stream terminou ao encerrar: ${e.message}`);
        avisarFim('normal');
      } else {
        log.warn(`[ia-motor] stream caiu: ${e.message}`);
        avisarFim('erro', e);
      }
    }
  }

  return {
    async iniciar(opcoes) {
      if (estado !== 'novo') throw new Error('motor já iniciado');
      op = opcoes;
      entrada = criarEntrada();
      promptName = uuid();
      const ferramentas = opcoes.ferramentas ?? [];

      enviar({
        sessionStart: {
          inferenceConfiguration: { maxTokens: 1024, topP: 0.9, temperature: 0.5 },
          turnDetectionConfiguration: { endpointingSensitivity: opcoes.sensibilidade ?? 'MEDIUM' },
        },
      });
      const promptStart = {
        promptName,
        textOutputConfiguration: { mediaType: 'text/plain' },
        audioOutputConfiguration: {
          mediaType: 'audio/lpcm', sampleRateHertz: TAXA_HZ, sampleSizeBits: 16, channelCount: 1,
          voiceId: opcoes.voz, encoding: 'base64', audioType: 'SPEECH',
        },
        toolUseOutputConfiguration: { mediaType: 'application/json' },
      };
      if (ferramentas.length) {
        promptStart.toolConfiguration = {
          tools: ferramentas.map((f) => ({
            toolSpec: { name: f.nome, description: f.descricao, inputSchema: { json: JSON.stringify(f.esquema ?? { type: 'object', properties: {} }) } },
          })),
        };
      }
      enviar({ promptStart });

      const sistemaNome = uuid();
      enviar({
        contentStart: {
          promptName, contentName: sistemaNome, type: 'TEXT', interactive: false, role: 'SYSTEM',
          textInputConfiguration: { mediaType: 'text/plain' },
        },
      });
      enviar({ textInput: { promptName, contentName: sistemaNome, content: opcoes.sistema } });
      enviar({ contentEnd: { promptName, contentName: sistemaNome } });

      audioNome = uuid();
      enviar({
        contentStart: {
          promptName, contentName: audioNome, type: 'AUDIO', interactive: true, role: 'USER',
          audioInputConfiguration: {
            mediaType: 'audio/lpcm', sampleRateHertz: TAXA_HZ, sampleSizeBits: 16, channelCount: 1,
            audioType: 'SPEECH', encoding: 'base64',
          },
        },
      });

      let resposta;
      try {
        let c = cliente;
        if (!c) {
          clienteProprio = fabricaCliente(regiao);
          c = clienteProprio;
        }
        abrindo = Promise.resolve(c.send(
          new InvokeModelWithBidirectionalStreamCommand({ modelId: modelo, body: entrada }),
          { abortSignal: abortar.signal },
        ));
        resposta = await abrindo;
      } catch (e) {
        // Falha na abertura: quem chamou trata pela rejeição (sem aoFim). Se foi o encerrar() que
        // abortou a abertura pendente, o aoFim('normal') é dele.
        if (estado !== 'fechando') {
          fimAvisado = true;
          estado = 'fim';
        }
        entrada.fechar();
        destruirCliente();
        throw e;
      } finally {
        abrindo = null;
      }
      saida = lerSaida(resposta.body);
      // encerrar() chegou com a abertura pendente: a entrada já foi fechada; só drena a saída.
      if (estado === 'fechando') return;
      estado = 'aberto';
    },

    enviarAudio(pcm16le) {
      if (estado !== 'aberto' || !pcm16le?.length) return;
      enviar({ audioInput: { promptName, contentName: audioNome, content: Buffer.from(pcm16le).toString('base64') } });
    },

    enviarTexto(texto) {
      if (estado !== 'aberto') return;
      const contentName = uuid();
      enviar({
        contentStart: {
          promptName, contentName, type: 'TEXT', interactive: true, role: 'USER',
          textInputConfiguration: { mediaType: 'text/plain' },
        },
      });
      enviar({ textInput: { promptName, contentName, content: texto } });
      enviar({ contentEnd: { promptName, contentName } });
    },

    encerrar() {
      if (encerrando) return encerrando;
      if (estado === 'novo' && abrindo) {
        // Abertura pendente: fecha a entrada e o HTTP/2 já, sem esperar o send.
        estado = 'fechando';
        entrada.fechar();
        destruirCliente();
        const pendente = abrindo;
        encerrando = (async () => {
          let h;
          const teto = new Promise((r) => { h = setTimeout(r, TETO_ENCERRAR_MS); h.unref?.(); });
          await Promise.race([pendente.then(() => saida, () => {}), teto]);
          clearTimeout(h);
          avisarFim('normal');
        })();
        return encerrando;
      }
      if (estado === 'novo') {
        estado = 'fim'; // nunca abriu: iniciar depois disso é recusado
        fimAvisado = true;
        return Promise.resolve();
      }
      if (estado !== 'aberto') return Promise.resolve();
      estado = 'fechando';
      enviar({ contentEnd: { promptName, contentName: audioNome } });
      enviar({ promptEnd: { promptName } });
      enviar({ sessionEnd: {} });
      entrada.fechar();
      encerrando = (async () => {
        let h;
        const teto = new Promise((r) => { h = setTimeout(r, TETO_ENCERRAR_MS); h.unref?.(); });
        await Promise.race([saida, teto]);
        clearTimeout(h);
        avisarFim('normal');
      })();
      return encerrando;
    },
  };
}
