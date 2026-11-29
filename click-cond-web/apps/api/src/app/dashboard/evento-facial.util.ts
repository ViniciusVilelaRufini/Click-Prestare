import type { OrigemAcesso } from '../common/origem-acesso.util';

/**
 * Textos do card "Acesso Facial" do dashboard conforme o evento e a origem (bancada 29/11: a
 * abertura pelo pedido do interfone saía como "Acesso negado", "Reconhecido pelo terminal facial" e
 * "Liberado por: <terminal>").
 */

/**
 * Rótulo legível (minúsculo, para frases) do tipo de dispositivo de acesso.
 * Ex.: "pelo {labelDispositivo}" → "pelo terminal facial".
 */
export function labelDispositivo(tipo?: string | null): string {
  switch (tipo) {
    case 'catraca': return 'catraca';
    case 'botoeira': return 'botoeira';
    case 'tag_reader': return 'leitor de tag RFID';
    case 'qrcode_reader': return 'leitor de QR Code';
    case 'lpr': return 'câmera LPR';
    case 'facial':
    default: return 'terminal facial';
  }
}

/** Rótulo "título" do dispositivo (para chips/labels). */
export function labelMetodoDispositivo(tipo?: string | null): string {
  switch (tipo) {
    case 'catraca': return 'Catraca Eletrônica';
    case 'botoeira': return 'Botoeira';
    case 'tag_reader': return 'Leitor de Tag RFID';
    case 'qrcode_reader': return 'Leitor de QR Code';
    case 'lpr': return 'Câmera LPR';
    case 'facial':
    default: return 'Terminal Facial';
  }
}

/** "pelo terminal facial" / "pela catraca". */
function peloDispositivo(tipo?: string | null): string {
  const feminino = tipo === 'catraca' || tipo === 'botoeira' || tipo === 'lpr';
  return `${feminino ? 'pela' : 'pelo'} ${labelDispositivo(tipo)}`;
}

/** Status do card: só negado e falha de acionamento são "Acesso negado". */
export function statusDoEvento(evento: string, dispLabel: string, origem: OrigemAcesso | null): string {
  switch (evento) {
    case 'entrada': return `Entrada via ${dispLabel}`;
    case 'saida': return `Saída via ${dispLabel}`;
    case 'acionado_auto': return origem?.tipo === 'pedido_interfone' ? 'Entrada liberada' : 'Portão aberto';
    case 'acionado_manual': return 'Acionado manualmente';
    default: return 'Acesso negado';
  }
}

/**
 * Subtítulo do card. "Reconhecido pelo terminal facial" só quando houve reconhecimento (entrada,
 * saída ou negado num facial, sem origem de abertura interna).
 */
export function reconhecimentoDoEvento(
  evento: string,
  tipoDispositivo: string | null | undefined,
  origem: OrigemAcesso | null,
  pedido: { origem?: string | null } | null,
): string {
  switch (origem?.tipo) {
    case 'pedido_interfone':
      return `Liberado pela ${pedido?.origem === 'central' ? 'central' : 'portaria virtual'} · o morador autorizou`;
    case 'interfone': return 'Aberto pelo interfone';
    case 'credencial': return 'QR Code / PIN';
    case 'delivery': return 'Passe de entrega';
  }
  if (evento === 'acionado_manual') return `Acionado manualmente ${peloDispositivo(tipoDispositivo)}`;
  if (evento === 'acionado_auto' || evento === 'falha_acionamento') return `Registrado ${peloDispositivo(tipoDispositivo)}`;
  const tipo = tipoDispositivo || 'facial';
  if (tipo === 'facial') return `Reconhecido pelo ${labelDispositivo(tipo)}`;
  if (tipo === 'tag_reader' || tipo === 'qrcode_reader') return `Lido pelo ${labelDispositivo(tipo)}`;
  return `Registrado ${peloDispositivo(tipo)}`;
}

/** "Liberado por" da abertura pelo pedido: o morador que autorizou, não o terminal. */
export function autorizadoPorDoPedido(p: { respondido_por_nome?: string | null; origem?: string | null }): string {
  const nome = (p.respondido_por_nome ?? '').trim();
  const canal = p.origem === 'central' ? 'pela central' : 'pela portaria virtual';
  return nome ? `${nome} (morador) ${canal}` : `Morador ${canal}`;
}
