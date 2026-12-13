import type { OrigemAcesso } from '../common/origem-acesso.util';
import { ehFotoDeRosto } from '../interfone/foto-rosto';
import { rotuloDaCredencialFacial } from '../common/evento-acesso.util';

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
export function statusDoEvento(evento: string, dispLabel: string, origem: OrigemAcesso | null, tipoPessoa?: string | null): string {
  switch (evento) {
    case 'entrada': return `Entrada via ${dispLabel}`;
    case 'saida': return `Saída via ${dispLabel}`;
    case 'acionado_auto':
      if (origem?.tipo !== 'pedido_interfone' && origem?.tipo !== 'portaria_interfone' && origem?.tipo !== 'morador_interfone') {
        return 'Portão aberto';
      }
      return tipoPessoa === 'entregador' ? 'Entrega liberada' : 'Entrada liberada';
    case 'acionado_manual': return 'Acionado manualmente';
    // Revisão I1: o relé da abertura interna não respondeu (não é um acesso negado pela regra).
    case 'falha_acionamento': return origem ? 'Falha ao abrir o portão' : 'Acesso negado';
    default: return 'Acesso negado';
  }
}

/** Falha ao acionar ou negado: o portão não abriu (revisão I1). */
export function naoAbriu(evento: string): boolean {
  return evento === 'falha_acionamento' || evento === 'negado';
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
  /** Abertura pelo cadastro do porteiro ou do morador: quem atendeu a chamada. */
  porteiro?: string | null,
  /** Coluna `Acessos_Facial.origem`: PIN/QR digitado ou lido no terminal facial não foi rosto. */
  origemColuna?: string | null,
): string {
  const falhou = naoAbriu(evento);
  const credencialFacial = rotuloDaCredencialFacial(origemColuna);
  if (credencialFacial) return falhou ? `${credencialFacial} · recusado` : credencialFacial;
  switch (origem?.tipo) {
    case 'morador_interfone': {
      if (falhou) return 'Falha ao abrir pelo morador';
      const nome = (porteiro ?? '').trim();
      return nome ? `Liberado pelo morador ${nome}` : 'Liberado pelo morador';
    }
    case 'portaria_interfone': {
      if (falhou) return 'Falha ao abrir pela portaria';
      const nome = (porteiro ?? '').trim();
      return nome ? `Liberado pela portaria — ${nome}` : 'Liberado pela portaria';
    }
    case 'pedido_interfone': {
      const canal = pedido?.origem === 'central' ? 'central' : 'portaria virtual';
      return falhou ? `Falha ao abrir pela ${canal}` : `Liberado pela ${canal} · o morador autorizou`;
    }
    case 'interfone': return falhou ? 'Falha ao abrir pelo interfone' : 'Aberto pelo interfone';
    case 'credencial': return falhou ? 'QR Code / PIN · falha ao abrir' : 'QR Code / PIN';
    case 'delivery': return falhou ? 'Passe de entrega · falha ao abrir' : 'Passe de entrega';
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

/**
 * A foto da chamada do interfone que abriu o portão: o recorte aprovado do rosto (pasta
 * `interfone/rosto/`, que a caça do rosto grava por cima do snapshot) se alguma das candidatas for
 * um; senão a primeira foto que houver (o snapshot do facial). Null sem nenhuma.
 */
export function fotoDaChamada(...candidatas: Array<string | null | undefined>): string | null {
  const fotos = candidatas.map((f) => (typeof f === 'string' ? f.trim() : '')).filter(Boolean);
  return fotos.find((f) => ehFotoDeRosto(f)) ?? fotos[0] ?? null;
}

/**
 * A foto do card do evento. 30/11: a Pessoa nova sem consentimento de rosto não tem foto — a da chamada
 * preenche. 01/12 (bancada): o snapshot automático do começo da chamada sai sem critério (quadro vazio) e
 * cobria a foto boa do cadastro. 12/12 (dono): o recorte aprovado do rosto também sai pior que a foto do
 * cadastro e a cobria. Ordem: a foto da Pessoa; sem ela, a da chamada (o recorte aprovado, que
 * `fotoDaChamada` já escolhe, ou o snapshot).
 */
export function fotoDoEvento(fotoChamada: string | null | undefined, fotoPessoa: string | null | undefined): string | undefined {
  const chamada = typeof fotoChamada === 'string' ? fotoChamada.trim() : '';
  const pessoa = typeof fotoPessoa === 'string' ? fotoPessoa.trim() : '';
  return pessoa || chamada || undefined;
}

/** Folga antes do evento: DATETIME(0) trunca o segundo do evento e o da abertura. */
export const ABERTURA_DIRETA_ANTES_MS = 2_000;
/** Até quanto depois do evento a abertura da chamada é gravada (a falha do agente vem antes do DTMF). */
export const ABERTURA_DIRETA_DEPOIS_MS = 60_000;

type ChamadaAberta = { id: number; id_facial: number | null; porta_aberta_em: Date | null; foto?: string | null };

/**
 * Abertura direta pelo interfone (marca `interfone`, sem id): o porteiro ou a central abriu pela
 * chamada sem pedido. O evento é gravado no facial da chamada logo antes de `porta_aberta_em`; a
 * chamada é a do mesmo facial aberta de `ABERTURA_DIRETA_ANTES_MS` antes a `ABERTURA_DIRETA_DEPOIS_MS`
 * depois do evento, a mais próxima. Null se nenhuma.
 */
export function chamadaDaAberturaDireta<C extends ChamadaAberta>(
  evento: { id_device: number; timestamp: Date; id_chamada?: number | null },
  chamadas: C[],
): C | null {
  // Com `id_chamada` na coluna o vínculo é exato: a janela de tempo só serve às linhas antigas.
  if (evento.id_chamada != null) return null;
  const t = evento.timestamp.getTime();
  let melhor: C | null = null;
  let menor = Infinity;
  for (const c of chamadas) {
    if (c.id_facial !== evento.id_device || !c.porta_aberta_em) continue;
    const d = new Date(c.porta_aberta_em).getTime() - t;
    if (d < -ABERTURA_DIRETA_ANTES_MS || d > ABERTURA_DIRETA_DEPOIS_MS) continue;
    if (Math.abs(d) < menor) {
      menor = Math.abs(d);
      melhor = c;
    }
  }
  return melhor;
}
