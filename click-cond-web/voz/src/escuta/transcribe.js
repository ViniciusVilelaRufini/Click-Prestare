// Transcritor da escuta: Amazon Transcribe Streaming (sa-east-1, pt-BR, PCM 16 kHz).
// Só trechos FINAIS chegam a aoFinal. Nenhum texto transcrito vai ao log nem ao motivo de aoFim.
import { TranscribeStreamingClient, StartStreamTranscriptionCommand } from '@aws-sdk/client-transcribe-streaming';

export const BLOCO_BYTES = 3200; // 100 ms de PCM 16 kHz mono 16 bits
export const FILA_MAX_BLOCOS = 50; // ~5 s; acima disso o bloco mais antigo é descartado
const ESPERA_FECHAR_MS = 2_000;

export function criarClienteTranscribe(regiao) {
  return new TranscribeStreamingClient({ region: regiao });
}

export function criarTranscritor({
  cliente, log = console,
  comando = (input) => new StartStreamTranscriptionCommand(input),
}) {
  function abrir({ aoFinal, aoFim }) {
    const fila = [];
    let resto = Buffer.alloc(0);
    let fechado = false;
    let terminou = false;
    let acordar = null;
    const acordarGerador = () => { const a = acordar; acordar = null; a?.(); };

    // aoFim sem `erro` = fim normal; com `erro` = falha. O motivo nunca carrega texto transcrito.
    function terminar(info) {
      if (terminou) return;
      terminou = true;
      fechado = true;
      fila.length = 0;
      acordarGerador();
      try { aoFim?.(info); } catch (e) { log.warn?.(`[transcribe] aoFim lançou: ${e?.name ?? 'erro'}`); }
    }

    async function* audio() {
      while (true) {
        if (fila.length) { yield { AudioEvent: { AudioChunk: fila.shift() } }; continue; }
        if (fechado) {
          if (resto.length && !terminou) { const r = resto; resto = Buffer.alloc(0); yield { AudioEvent: { AudioChunk: r } }; }
          return;
        }
        await new Promise((r) => { acordar = r; });
      }
    }

    async function ler() {
      try {
        const resp = await cliente.send(comando({
          LanguageCode: 'pt-BR', MediaEncoding: 'pcm', MediaSampleRateHertz: 16000, AudioStream: audio(),
        }));
        for await (const ev of resp.TranscriptResultStream) {
          if (terminou) break;
          for (const r of ev?.TranscriptEvent?.Transcript?.Results ?? []) {
            if (r.IsPartial) continue;
            const texto = r.Alternatives?.[0]?.Transcript;
            if (!texto) continue;
            try { aoFinal?.(texto); } catch (e) { log.warn?.(`[transcribe] aoFinal lançou: ${e?.name ?? 'erro'}`); }
          }
        }
        terminar({ motivo: 'normal' });
      } catch (erro) {
        if (!terminou) log.warn?.(`[transcribe] stream falhou: ${erro?.name ?? 'erro'}`);
        terminar({ motivo: 'erro', erro });
      }
    }
    const leitura = ler();

    return {
      enviar(pcm) {
        if (fechado || terminou) return;
        resto = resto.length ? Buffer.concat([resto, pcm]) : Buffer.from(pcm);
        while (resto.length >= BLOCO_BYTES) {
          fila.push(resto.subarray(0, BLOCO_BYTES));
          resto = resto.subarray(BLOCO_BYTES);
          if (fila.length > FILA_MAX_BLOCOS) fila.shift();
        }
        acordarGerador();
      },
      async fechar() {
        fechado = true;
        acordarGerador();
        let h;
        await Promise.race([leitura, new Promise((r) => { h = setTimeout(r, ESPERA_FECHAR_MS); h.unref?.(); })]);
        clearTimeout(h);
        terminar({ motivo: 'normal' });
      },
    };
  }
  return { abrir };
}
