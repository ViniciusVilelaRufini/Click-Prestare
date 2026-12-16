import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../common/storage/storage.service';
import { conferirFoto, DetectorRekognition, DetectorRostos, MotivoRosto, PRAZO_REKOGNITION_MS } from '../interfone/foto-rosto';

export type VereditoFoto =
  | { estado: 'boa' }
  | { estado: 'ruim'; motivo: MotivoRosto }
  | { estado: 'sem_foto' }
  | { estado: 'nao_verificado'; motivo: string };

/** O que a IA pode dizer sobre o motivo (nunca a imagem). */
export const TEXTO_MOTIVO_FOTO: Record<MotivoRosto, string> = {
  sem_rosto: 'não aparece um rosto na foto',
  mais_de_um: 'aparece mais de uma pessoa na foto',
  rosto_pequeno: 'o rosto está pequeno demais',
  fora_do_centro: 'o rosto está fora do centro ou cortado',
  de_lado: 'o rosto está de lado',
  escuro: 'a foto está escura',
  borrado: 'a foto está borrada',
};

const MAX_BYTES = 8 * 1024 * 1024;
const MOTIVOS = new Set<string>(Object.keys(TEXTO_MOTIVO_FOTO));

/** Avalia a foto do cadastro (Rekognition) com cache por hash dos bytes. Nunca lança. */
@Injectable()
export class FotoQualidadeService {
  private readonly logger = new Logger(FotoQualidadeService.name);
  /** Injetável (testes); padrão criado sob demanda. */
  detector: DetectorRostos | null = null;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly storage?: StorageService,
  ) {}

  private async bytesDe(valor: string): Promise<Buffer | null> {
    const m = /^data:[^;,]*(;base64)?,(.*)$/s.exec(valor);
    if (m) {
      const b = m[1] ? Buffer.from(m[2], 'base64') : Buffer.from(decodeURIComponent(m[2]), 'binary');
      return b.length <= MAX_BYTES ? b : null;
    }
    return (await this.storage?.lerArquivoBytes(valor, MAX_BYTES)) ?? null;
  }

  private async paraJpeg(b: Buffer): Promise<Buffer> {
    const jpeg = b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    if (jpeg) return b;
    const mod: any = await import('sharp');
    const sharp = mod.default ?? mod;
    return sharp(b).rotate().jpeg({ quality: 92 }).toBuffer();
  }

  async avaliar(urlOuDataUrl: string | null | undefined): Promise<VereditoFoto> {
    const valor = (urlOuDataUrl ?? '').trim();
    if (!valor) return { estado: 'sem_foto' };
    try {
      const bruto = await this.bytesDe(valor);
      if (!bruto || !bruto.length) return { estado: 'nao_verificado', motivo: 'não consegui abrir a foto' };
      const hash = createHash('sha256').update(bruto).digest('hex');

      const cache = await this.prisma.fotos_Avaliacao.findUnique({ where: { hash } }).catch(() => null);
      if (cache) {
        if (cache.ok === 1) return { estado: 'boa' };
        if (cache.motivo && MOTIVOS.has(cache.motivo)) return { estado: 'ruim', motivo: cache.motivo as MotivoRosto };
      }

      const jpeg = await this.paraJpeg(bruto);
      const detector = this.detector ?? (this.detector = new DetectorRekognition());
      let relogio: ReturnType<typeof setTimeout> | undefined;
      const prazo = new Promise<never>((_, rej) => {
        relogio = setTimeout(() => rej(new Error('prazo')), PRAZO_REKOGNITION_MS);
      });
      let r;
      try {
        r = await Promise.race([conferirFoto(jpeg, detector), prazo]);
      } finally {
        clearTimeout(relogio);
      }
      if (!r.ok && r.motivo === 'falhou') return { estado: 'nao_verificado', motivo: 'a conferência da foto falhou' };

      const motivo = r.ok ? null : r.motivo;
      await this.prisma.fotos_Avaliacao
        .upsert({
          where: { hash },
          create: { hash, ok: r.ok ? 1 : 0, motivo, avaliada_em: new Date() },
          update: { ok: r.ok ? 1 : 0, motivo, avaliada_em: new Date() },
        })
        .catch((e: unknown) => this.logger.warn(`cache da foto não gravado: ${(e as Error)?.message ?? e}`));
      return r.ok ? { estado: 'boa' } : { estado: 'ruim', motivo: r.motivo as MotivoRosto };
    } catch (e) {
      this.logger.warn(`avaliação da foto falhou: ${(e as Error)?.name ?? 'Error'}`);
      return { estado: 'nao_verificado', motivo: 'não consegui avaliar a foto agora' };
    }
  }
}
