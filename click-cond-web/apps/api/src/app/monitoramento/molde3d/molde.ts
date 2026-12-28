import { BadRequestException } from '@nestjs/common';

/** O que o console precisa para montar o local: medidas em metros, móveis e a posição de cada câmera. */
export interface CenaDoMolde {
  nome: string;
  sala: { min: number[]; max: number[] };
  caixas: { nome: string; min: number[]; max: number[] }[];
  cameras: Record<'facial' | 'webcam', { foco: number; distorcao: number; posicao: number[]; giro: number; inclinacao: number; rolagem: number }>;
}
export interface MoldeLido {
  cena: CenaDoMolde;
  malha: Buffer;
  textura: Buffer;
}

const MAX_VERTICES = 400_000;
const MAX_PORTAS = 40;
const MAX_PARTES_DA_PORTA = 5_000;
export const MAX_IMAGEM = 12 * 1024 * 1024;

const numero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lista = (v: unknown): v is number[] => Array.isArray(v) && v.every(numero);
const ponto = (v: unknown): v is number[] => lista(v) && v.length === 3;
const texto = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, 80) : '');
const recusar = (oque: string): never => {
  throw new BadRequestException(`Este arquivo não é um molde válido: ${oque}.`);
};

function lerCena(v: any): CenaDoMolde {
  const caixa = (c: any) => ponto(c?.min) && ponto(c?.max) && c.min.every((m: number, i: number) => m <= c.max[i]);
  if (!texto(v?.nome)) recusar('falta o nome do local');
  if (!caixa(v.sala)) recusar('as medidas do local estão erradas');
  if (!Array.isArray(v.caixas) || v.caixas.length > 500 || !v.caixas.every(caixa)) recusar('os móveis estão errados');
  const camera = (id: 'facial' | 'webcam') => {
    const c = v.cameras?.[id];
    if (!c || !(c.foco > 0) || !ponto(c.posicao) || ![c.foco, c.distorcao, c.giro, c.inclinacao, c.rolagem].every(numero)) recusar(`falta a posição da câmera ${id}`);
    return { foco: c.foco, distorcao: c.distorcao, posicao: c.posicao, giro: c.giro, inclinacao: c.inclinacao, rolagem: c.rolagem };
  };
  return {
    nome: texto(v.nome),
    sala: { min: v.sala.min, max: v.sala.max },
    caixas: v.caixas.map((c: any) => ({ nome: texto(c.nome), min: c.min, max: c.max })),
    cameras: { facial: camera('facial'), webcam: camera('webcam') },
  };
}

/** Peças que giram (`abre`) ou correm (`corre`, quantos metros a folha anda): cada triângulo é de uma porta só, e nenhum é da cadeira (que começa no triângulo `ate`). */
function lerPortas(v: any, ate: number) {
  const usados = new Set<number>();
  const livre = (t: unknown) => Number.isInteger(t) && (t as number) >= 0 && (t as number) < ate && !usados.has(t as number) && !!usados.add(t as number);
  const corre = (v: any) => lista(v) && v.length === 2 && Math.hypot(v[0], v[1]) >= 0.1 && Math.hypot(v[0], v[1]) <= 12;
  const certa = (p: any) =>
    !!texto(p?.nome) && Array.isArray(p.partes) && p.partes.length > 0 && p.partes.length <= MAX_PARTES_DA_PORTA && p.partes.every(livre) &&
    lista(p.dobradica) && p.dobradica.length === 2 && numero(p.abre) && (p.corre === undefined ? p.abre !== 0 && Math.abs(p.abre) <= Math.PI : p.abre === 0 && corre(p.corre));
  if (!Array.isArray(v) || v.length > MAX_PORTAS || !v.every(certa)) recusar('as portas estão erradas');
  return v.map((p: any) => ({ nome: texto(p.nome), partes: p.partes, dobradica: p.dobradica, abre: p.abre, ...(p.corre && { corre: p.corre }) }));
}

function lerMalha(m: any): Buffer {
  if (![m?.pos, m?.nor, m?.uv, m?.dono, m?.idx].every(lista)) recusar('a malha está incompleta');
  const n = m.pos.length / 3;
  if (!n || n > MAX_VERTICES || m.idx.length > MAX_VERTICES * 6) recusar('a malha está vazia ou é grande demais');
  if (!Number.isInteger(n) || m.nor.length !== n * 3 || m.uv.length !== n * 2 || m.dono.length !== n * 4 || m.idx.length % 3) recusar('a malha está incompleta');
  if (!m.idx.every((i: number) => Number.isInteger(i) && i >= 0 && i < n)) recusar('a malha aponta para pontos que não existem');
  const { pos, nor, uv, dono, idx } = m;
  const limpa: Record<string, unknown> = { pos, nor, uv, dono, idx };
  if (m.tela !== undefined) {
    if (!Array.isArray(m.tela) || m.tela.length !== 3 || !m.tela.every(ponto)) recusar('a tela do monitor está errada');
    limpa['tela'] = m.tela;
  }
  if (m.cadeira !== undefined) {
    const c = m.cadeira;
    if (!Number.isInteger(c?.de) || c.de < 0 || c.de > idx.length || !lista(c.centro) || c.centro.length !== 2 || !numero(c.giro)) recusar('a cadeira está errada');
    limpa['cadeira'] = { de: c.de, centro: c.centro, giro: c.giro };
  }
  if (m.portas !== undefined) limpa['portas'] = lerPortas(m.portas, Math.min(idx.length, m.cadeira?.de ?? idx.length) / 3);
  return Buffer.from(JSON.stringify(limpa));
}

/** Bytes de um JPEG em data URL; null se não for um. */
export function lerJpeg(v: unknown): Buffer | null {
  const m = typeof v === 'string' ? /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(v) : null;
  const b = m ? Buffer.from(m[1], 'base64') : null;
  return b && b.length >= 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? b : null;
}

function lerTextura(v: unknown): Buffer {
  const b = lerJpeg(v);
  if (!b) return recusar('a imagem precisa ser JPEG');
  if (b.length > MAX_IMAGEM) recusar('a imagem passa de 12 MB');
  return b;
}

/** Confere o molde enviado pelo CRM. Só o que foi conferido é guardado. */
export function lerMolde(corpo: any): MoldeLido {
  return { cena: lerCena(corpo?.cena), malha: lerMalha(corpo?.malha), textura: lerTextura(corpo?.textura) };
}
