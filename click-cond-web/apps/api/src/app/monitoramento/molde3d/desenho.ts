import { BadRequestException } from '@nestjs/common';

/** O condomínio desenhado pelo implementador. Medidas em metros; x para a direita e z para baixo na planta. */
export interface Desenho {
  /** Sobe a cada gravação: quem salvou por cima de uma versão que não viu é avisado. */
  revisao: number;
  andares: { nome: string; planta: { id: string; larg: number; alto: number } | null }[];
  areas: { id: string; nome: string; andar: number; x: number; z: number; larg: number; fundo: number }[];
  /** Por câmera: o id do cadastro, ou 'facial' / 'webcam'. */
  encaixes: Record<string, EncaixeGuardado>;
}
export interface EncaixeGuardado {
  andar: number;
  pontos: { naImagem: number[]; noChao: number[] }[];
  camera: { foco: number; distorcao: number; posicao: number[]; giro: number; inclinacao: number; rolagem: number; alto: number };
}

export const ID_PLANTA = /^[0-9a-f]{16}$/;
const ID_AREA = /^[a-z0-9]{1,16}$/;
const CHAVE_CAMERA = /^(facial|webcam|[1-9]\d{0,9})$/;
const LONGE = 5000;

const recusar = (m: string): never => {
  throw new BadRequestException(m);
};
const num = (v: unknown, min = -LONGE, max = LONGE): number => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : recusar('O desenho tem uma medida inválida.'));
const nome = (v: unknown, oque: string): string => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t && t.length <= 60 ? t : recusar(`Dê um nome de até 60 letras para ${oque}.`);
};
const lista = (v: unknown, max: number, oque: string): any[] => (Array.isArray(v) && v.length <= max ? v : recusar(`O desenho aceita até ${max} ${oque}.`));

/** Confere e copia só o que é conhecido. */
export function lerDesenho(c: any): Desenho {
  const andares = lista(c?.andares, 40, 'andares').map((a) => ({
    nome: nome(a?.nome, 'o andar'),
    planta: a.planta ? { id: ID_PLANTA.test(a.planta.id) ? (a.planta.id as string) : recusar('Planta inválida.'), larg: num(a.planta.larg, 0.5), alto: num(a.planta.alto, 0.5) } : null,
  }));
  if (!andares.length) recusar('O desenho precisa de um andar.');
  const andar = (v: unknown): number => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < andares.length ? (v as number) : recusar('Andar inválido.'));
  const areas = lista(c.areas, 300, 'áreas').map((a) => ({
    id: ID_AREA.test(a?.id) ? (a.id as string) : recusar('Área inválida.'),
    nome: nome(a.nome, 'a área'),
    andar: andar(a.andar),
    x: num(a.x),
    z: num(a.z),
    larg: num(a.larg, 0.3),
    fundo: num(a.fundo, 0.3),
  }));
  if (new Set(areas.map((a) => a.id)).size !== areas.length) recusar('Há duas áreas iguais no desenho.');
  if (!c.encaixes || typeof c.encaixes !== 'object' || Array.isArray(c.encaixes)) recusar('As câmeras do desenho são inválidas.');
  const pares = lista(Object.entries(c.encaixes), 66, 'câmeras') as [string, any][];
  const encaixes = Object.fromEntries(
    pares.map(([k, e]) => {
      if (!CHAVE_CAMERA.test(k)) recusar('Câmera inválida.');
      const pontos = lista(e?.pontos, 12, 'pontos por câmera').map((p) => ({ naImagem: [0, 1].map((i) => num(p?.naImagem?.[i], 0, 1)), noChao: [0, 1].map((i) => num(p?.noChao?.[i])) }));
      if (pontos.length < 4) recusar('Cada câmera precisa de 4 pontos.');
      const q = e.camera ?? {};
      const camera = {
        foco: num(q.foco, 100, 20000),
        distorcao: num(q.distorcao, -1, 1),
        posicao: [num(q.posicao?.[0]), num(q.posicao?.[1], 0, 100), num(q.posicao?.[2])],
        giro: num(q.giro, -10, 10),
        inclinacao: num(q.inclinacao, -2, 2),
        rolagem: num(q.rolagem, -10, 10),
        alto: num(q.alto, 200, 3000),
      };
      return [k, { andar: andar(e.andar), pontos, camera }];
    }),
  );
  return { revisao: num(c.revisao, 0, 1e9), andares, areas, encaixes };
}
