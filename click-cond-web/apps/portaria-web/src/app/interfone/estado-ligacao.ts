/** O que o cabeçalho da ligação hospedada lê do InterfoneStore (o painel Liberar e o "Entregador chegou"). */
export interface FonteEstadoLigacao {
  discando(): boolean;
  chamadaHospedada(): unknown;
  cadastroHospedado(): unknown;
  estado(): string | null;
  inicioConversa(): number | null;
}

/**
 * Linha de estado da ligação hospedada: ligando, chamando, em conversa (com o tempo) ou encerrada. Só a ligação
 * hospedada (e o cadastro dela) conta; o cadastro de outra chamada não. Quem mostra relê a cada 1 s.
 */
export function textoEstadoLigacao(i: FonteEstadoLigacao, agoraMs: number = Date.now()): string {
  if (i.discando()) return 'Ligando…';
  if (!i.chamadaHospedada()) return i.cadastroHospedado() ? 'Ligação encerrada' : '';
  if (i.estado() !== 'em_chamada') return 'Chamando o facial…';
  const inicio = i.inicioConversa();
  const d = inicio ? Math.max(0, Math.floor((agoraMs - inicio) / 1000)) : 0;
  return `Em conversa · ${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`;
}
