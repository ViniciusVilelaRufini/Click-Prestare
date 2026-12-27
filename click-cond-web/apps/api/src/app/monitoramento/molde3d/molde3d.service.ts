import { BadRequestException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { AuditoriaService } from '../../auditoria/auditoria.service';
import type { autorDoToken } from '../../auth/usuario-do-token.util';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { CenaDoMolde, lerMolde } from './molde';

const PASTA = 'moldes-3d/';
const pastaDo = (idCondominio: number) => `${PASTA}${idCondominio}/`;
const VERSAO = /^[0-9a-f]{16}$/;
const MAX_ARQUIVO = 32 * 1024 * 1024;

export const ARQUIVOS = { malha: { nome: 'malha.json', tipo: 'application/json' }, textura: { nome: 'textura.jpg', tipo: 'image/jpeg' } } as const;
export type ArquivoDoMolde = keyof typeof ARQUIVOS;
export type AtorMolde = { nome: string } & Partial<ReturnType<typeof autorDoToken>>;
interface Atual {
  versao: string;
  cena: CenaDoMolde;
}

/**
 * Molde 3D do Monitoramento, um por condomínio, no bucket privado. Só sai pelas rotas da API: nunca vira link.
 *
 * Cada envio vai para uma pasta nova; `atual.json`, gravado por último, diz qual vale. Envio que falha no meio não mexe no
 * que está no ar.
 */
@Injectable()
export class Molde3dService {
  private readonly logger = new Logger(Molde3dService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly auditoria: AuditoriaService,
  ) {}

  async contratado(idCondominio: number): Promise<boolean> {
    const c = await this.prisma.condominios.findUnique({ where: { id: idCondominio }, select: { monitoramento_3d: true } });
    return c?.monitoramento_3d === 1;
  }

  /** Para o console. Sem o módulo, nem diz se existe molde. */
  async abrir(idCondominio: number): Promise<{ contratado: boolean; versao: string | null; cena: CenaDoMolde | null }> {
    if (!(await this.contratado(idCondominio))) return { contratado: false, versao: null, cena: null };
    const a = await this.atual(idCondominio);
    return { contratado: true, versao: a?.versao ?? null, cena: a?.cena ?? null };
  }

  async arquivo(idCondominio: number, versao: string, qual: ArquivoDoMolde): Promise<Buffer> {
    if (!VERSAO.test(versao) || !(await this.contratado(idCondominio))) throw new NotFoundException('Molde não encontrado.');
    const b = await this.storage.lerArquivoBytes(`${pastaDo(idCondominio)}${versao}/${ARQUIVOS[qual].nome}`, MAX_ARQUIVO);
    if (!b) throw new NotFoundException('Molde não encontrado.');
    return b;
  }

  // ───────────── CRM

  async clientes(): Promise<{ id: number; nome: string; contratado: boolean; molde: string | null }[]> {
    const l = await this.prisma.condominios.findMany({ select: { id: true, nome: true, monitoramento_3d: true }, orderBy: { nome: 'asc' } });
    const comMolde = new Set<number>();
    let pagina: string | undefined;
    do {
      const r = await this.storage.listarObjetos(PASTA, pagina);
      for (const o of r.objetos) {
        const m = /^moldes-3d\/(\d+)\/atual\.json$/.exec(o.chave);
        if (m) comMolde.add(Number(m[1]));
      }
      pagina = r.proximo;
    } while (pagina);
    return Promise.all(
      l.map(async (c) => ({ id: c.id, nome: c.nome, contratado: c.monitoramento_3d === 1, molde: comMolde.has(c.id) ? ((await this.atual(c.id))?.cena.nome ?? null) : null })),
    );
  }

  async definirContratado(idCondominio: number, ligado: unknown, ator: AtorMolde): Promise<{ id: number; contratado: boolean }> {
    if (typeof ligado !== 'boolean') throw new BadRequestException('ligado deve ser true ou false.');
    await this.exigirCondominio(idCondominio);
    await this.prisma.condominios.update({ where: { id: idCondominio }, data: { monitoramento_3d: ligado ? 1 : 0 } });
    await this.auditar(idCondominio, ator, `Monitoramento 3D ${ligado ? 'CONTRATADO' : 'descontratado'} pelo CRM`);
    return { id: idCondominio, contratado: ligado };
  }

  async salvar(idCondominio: number, corpo: unknown, ator: AtorMolde): Promise<{ id: number; molde: string }> {
    const { cena, malha, textura } = lerMolde(corpo);
    await this.exigirCondominio(idCondominio);
    const versao = randomBytes(8).toString('hex');
    const pasta = `${pastaDo(idCondominio)}${versao}/`;
    try {
      await this.storage.gravarObjeto(pasta + ARQUIVOS.malha.nome, malha, ARQUIVOS.malha.tipo);
      await this.storage.gravarObjeto(pasta + ARQUIVOS.textura.nome, textura, ARQUIVOS.textura.tipo);
      await this.storage.gravarObjeto(`${pastaDo(idCondominio)}atual.json`, Buffer.from(JSON.stringify({ versao, cena })), 'application/json');
    } catch (e: any) {
      this.logger.error(`Molde do condomínio ${idCondominio} não gravado: ${e?.message ?? e}`);
      // A gravação do atual.json pode ter valido mesmo com erro na resposta: aí a pasta nova é a que está no ar.
      const noAr = await this.atual(idCondominio).catch(() => ({ versao }));
      if (noAr?.versao !== versao) await this.limpar(idCondominio, (k) => k.startsWith(pasta));
      throw new ServiceUnavailableException('Não foi possível guardar o molde agora. O anterior continua valendo.');
    }
    await this.limpar(idCondominio, (k) => !k.startsWith(pasta) && !k.endsWith('/atual.json'));
    await this.auditar(idCondominio, ator, `Molde 3D "${cena.nome}" enviado pelo CRM`);
    return { id: idCondominio, molde: cena.nome };
  }

  async remover(idCondominio: number, ator: AtorMolde): Promise<{ id: number; molde: null }> {
    await this.exigirCondominio(idCondominio);
    if (!(await this.apagarDoCondominio(idCondominio))) throw new ServiceUnavailableException('Não foi possível remover o molde inteiro. Tente de novo.');
    await this.auditar(idCondominio, ator, 'Molde 3D removido pelo CRM');
    return { id: idCondominio, molde: null };
  }

  /** Tudo do condomínio. Também na exclusão definitiva dele. Nunca lança; false = sobrou algo. */
  apagarDoCondominio(idCondominio: number): Promise<boolean> {
    return this.limpar(idCondominio, () => true);
  }

  // ───────────── apoio

  private async atual(idCondominio: number): Promise<Atual | null> {
    const t = await this.storage.lerObjetoTexto(`${pastaDo(idCondominio)}atual.json`);
    if (!t) return null;
    const a = JSON.parse(t) as Atual;
    return VERSAO.test(a?.versao) ? a : null;
  }

  private async limpar(idCondominio: number, qual: (chave: string) => boolean): Promise<boolean> {
    const pasta = pastaDo(idCondominio);
    try {
      const chaves: string[] = [];
      let pagina: string | undefined;
      do {
        const r = await this.storage.listarObjetos(pasta, pagina);
        chaves.push(...r.objetos.map((o) => o.chave).filter(qual));
        pagina = r.proximo;
      } while (pagina);
      const apagou = await Promise.all(chaves.map((k) => this.storage.apagarChave(k, [pasta])));
      return apagou.every(Boolean);
    } catch (e: any) {
      this.logger.warn(`Arquivos do molde do condomínio ${idCondominio} não apagados: ${e?.message ?? e}`);
      return false;
    }
  }

  private async exigirCondominio(id: number): Promise<void> {
    if (!(await this.prisma.condominios.findUnique({ where: { id }, select: { id: true } }))) throw new NotFoundException('Condomínio não encontrado.');
  }

  private async auditar(idCondominio: number, ator: AtorMolde, descricao: string): Promise<void> {
    await this.auditoria.registrar({ id_condominio: idCondominio, usuario_nome: ator.nome, autor_id: ator.autor_id, autor_tipo: ator.autor_tipo, acao: 'UPDATE', modulo: 'monitoramento', entidade_id: idCondominio, descricao });
  }
}
