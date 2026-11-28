// Motor de voz falso (interface MotorVoz de src/ia/motor-nova-sonic.js) para os
// testes do agente: grava o que recebeu e deixa o teste fazer o "modelo" falar,
// chamar ferramenta, ser interrompido ou cair. Nada vai à AWS.
//
//   roteiro.falharInicio   Error: iniciar rejeita (Bedrock recusou)
//   roteiro.travarInicio   true: iniciar nunca resolve sozinho (teste libera com m.liberarInicio())
//   roteiro.travarEncerrar true: encerrar nunca resolve (motor travado)

const BYTES_POR_MS = 32; // PCM 16 kHz, 16 bits, mono

export function criarMotorFalso(roteiro = {}) {
  let seqFerramenta = 0;
  let liberar = null;
  const m = {
    opcoes: null,
    iniciado: false,
    fim: false,
    textos: [], // enviarTexto
    audios: [], // enviarAudio
    encerrado: 0,

    async iniciar(op) {
      if (m.opcoes) throw new Error('motor já iniciado');
      m.opcoes = op;
      if (roteiro.travarInicio) await new Promise((r) => { liberar = r; });
      if (roteiro.falharInicio) throw roteiro.falharInicio;
      m.iniciado = true;
    },
    enviarAudio(pcm) {
      if (m.iniciado && !m.fim) m.audios.push(pcm);
    },
    enviarTexto(texto) {
      if (m.iniciado && !m.fim) m.textos.push(texto);
    },
    encerrar() {
      m.encerrado += 1;
      if (roteiro.travarEncerrar) return new Promise(() => {});
      if (m.iniciado && !m.fim) {
        m.fim = true;
        m.opcoes?.aoFim?.({ motivo: 'normal' }); // como o motor real ao fechar
      }
      m.fim = true;
      return Promise.resolve();
    },

    // ---- controles do teste
    liberarInicio() { liberar?.(); },
    falarUsuario(texto, final = true) {
      m.opcoes.aoTexto({ papel: 'USER', texto, final });
    },
    /** A IA fala `texto` com `ms` de áudio (chega de uma vez, mais rápido que o tempo real). */
    falarIa(texto, ms = 1000) {
      m.opcoes.aoAudio(Buffer.alloc(Math.round(ms * BYTES_POR_MS)));
      if (texto != null) m.opcoes.aoTexto({ papel: 'ASSISTANT', texto, final: true });
    },
    falarIaParcial(texto) {
      m.opcoes.aoTexto({ papel: 'ASSISTANT', texto, final: false });
    },
    chamarFerramenta(nome, args = {}) {
      seqFerramenta += 1;
      return m.opcoes.aoFerramenta({ nome, id: `tu-${seqFerramenta}`, args });
    },
    interromper() { m.opcoes.aoInterrompido(); },
    usar(uso) { m.opcoes.aoUso(uso); },
    falhar(erro = new Error('stream caiu')) {
      if (m.fim) return;
      m.fim = true;
      m.opcoes.aoFim({ motivo: 'erro', erro });
    },
  };
  return m;
}
