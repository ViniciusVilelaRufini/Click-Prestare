import { BadRequestException, ForbiddenException, Logger } from '@nestjs/common';
import { SKIP_AUDIT_KEY } from '../common/interceptors/skip-audit.decorator';
import { FotoNaHoraController } from './foto-na-hora.controller';
import { DICA_FOTO_NA_HORA, FotoQualidadeService } from './foto-qualidade.service';
import { DiagnosticoModule } from './diagnostico.module';

const porteiro: any = { sub: 5, nome: 'Carlos', id_condominio: 3, tipo_sub: 'funcionario_portaria', typeAccess: 'Funcionario' };
const sindico: any = { sub: 9, nome: 'Marta', id_condominio: 3, typeAccess: 'Sindico', user: { id: 9, typeAccess: 'Sindico' } };
const morador: any = { sub: 11, nome: 'Zé', id_condominio: 3, typeAccess: 'Morador', user: { id: 11, typeAccess: 'Morador' } };
const funcionarioApp: any = { sub: 12, nome: 'Rita', id_condominio: 3, typeAccess: 'Funcionario', user: { id: 12, typeAccess: 'Funcionario' } };
const crm: any = { sub: 1, role: 'crm_admin', nome: 'Op' };

/** JPEG pequeno e válido o bastante para o formato (o detector é falso). */
const FOTO = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64');

function montar(veredito: any = { estado: 'ruim', motivo: 'de_lado', hash: 'h'.repeat(64), doCache: false }) {
  const fotos: any = { avaliar: jest.fn(async () => veredito) };
  return { fotos, ctrl: new FotoNaHoraController(fotos) };
}

describe('FotoNaHoraController (POST condominios/:id/diagnostico/foto/conferir)', () => {
  beforeAll(() => Logger.overrideLogger(false));

  it('porteiro do condomínio → veredito com texto, avaliado como na_hora do condomínio', async () => {
    const { ctrl, fotos } = montar();
    await expect(ctrl.conferir(3, { foto: FOTO, para: 'morador' }, porteiro)).resolves.toEqual({
      estado: 'ruim',
      motivo: 'de_lado',
      texto: DICA_FOTO_NA_HORA.de_lado,
    });
    expect(fotos.avaliar).toHaveBeenCalledWith(FOTO, { origem: 'na_hora', idCondominio: 3 });
  });

  it('síndico → ok', async () => {
    const { ctrl } = montar({ estado: 'boa', hash: 'x', doCache: true });
    await expect(ctrl.conferir(3, { foto: FOTO, para: 'visitante' }, sindico)).resolves.toEqual({
      estado: 'boa',
      texto: DICA_FOTO_NA_HORA.boa,
    });
  });

  it('nao_verificado → texto para salvar assim mesmo, sem motivo de rosto', async () => {
    const { ctrl } = montar({ estado: 'nao_verificado', motivo: 'a conferência da foto falhou' });
    await expect(ctrl.conferir(3, { foto: FOTO, para: 'prestador' }, porteiro)).resolves.toEqual({
      estado: 'nao_verificado',
      texto: DICA_FOTO_NA_HORA.nao_verificado,
    });
  });

  it('teto do dia estourado → nao_verificado com o aviso do limite', async () => {
    const { ctrl } = montar({ estado: 'nao_verificado', motivo: 'limite de conferências do dia atingido; tente amanhã' });
    const r = await ctrl.conferir(3, { foto: FOTO, para: 'liberacao' }, porteiro);
    expect(r.estado).toBe('nao_verificado');
    expect(r.texto).toMatch(/limite de conferências do dia/i);
    expect(r).not.toHaveProperty('motivo');
  });

  it.each([
    ['morador', morador],
    ['funcionário do app (sem console)', funcionarioApp],
    ['CRM', crm],
  ])('token de %s → 403 sem avaliar', async (_n, user) => {
    const { ctrl, fotos } = montar();
    await expect(ctrl.conferir(3, { foto: FOTO, para: 'morador' }, user)).rejects.toBeInstanceOf(ForbiddenException);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('outro condomínio → 403', async () => {
    const { ctrl, fotos } = montar();
    await expect(ctrl.conferir(4, { foto: FOTO, para: 'morador' }, porteiro)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(ctrl.conferir(4, { foto: FOTO, para: 'morador' }, sindico)).rejects.toBeInstanceOf(ForbiddenException);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it.each([
    ['sem foto', undefined],
    ['texto solto', 'oi'],
    ['URL http', 'https://x/foto.jpg'],
    ['data URL que não é imagem', 'data:text/plain;base64,aGVsbG8='],
    ['data URL de gif', 'data:image/gif;base64,R0lGODlh'],
    ['data URL sem base64', 'data:image/jpeg,abc'],
    ['base64 inválido', 'data:image/jpeg;base64,@@@'],
    ['não é texto', 123],
  ])('não é data URL de imagem (%s) → 400', async (_n, foto) => {
    const { ctrl, fotos } = montar();
    await expect(ctrl.conferir(3, { foto, para: 'morador' } as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('png e webp são aceitos', async () => {
    const { ctrl, fotos } = montar({ estado: 'boa' });
    await ctrl.conferir(3, { foto: 'data:image/png;base64,iVBORw0KGgo=', para: 'morador' }, porteiro);
    await ctrl.conferir(3, { foto: 'data:image/webp;base64,UklGRg==', para: 'morador' }, porteiro);
    expect(fotos.avaliar).toHaveBeenCalledTimes(2);
  });

  it('para fora da lista → 400', async () => {
    const { ctrl, fotos } = montar();
    await expect(ctrl.conferir(3, { foto: FOTO, para: 'sindico' } as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    await expect(ctrl.conferir(3, { foto: FOTO } as any, porteiro)).rejects.toBeInstanceOf(BadRequestException);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('foto grande (mais de 1,5 MB decodificado) → nao_verificado sem chamar avaliar', async () => {
    const { ctrl, fotos } = montar();
    const grande = 'data:image/jpeg;base64,' + Buffer.alloc(1.5 * 1024 * 1024 + 10, 7).toString('base64');
    const r = await ctrl.conferir(3, { foto: grande, para: 'morador' }, porteiro);
    expect(r.estado).toBe('nao_verificado');
    expect(r.texto).toMatch(/grande demais para conferir/i);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('foto de exatamente 1,5 MB ainda é conferida', async () => {
    const { ctrl, fotos } = montar({ estado: 'boa' });
    const limite = 'data:image/jpeg;base64,' + Buffer.alloc(1.5 * 1024 * 1024, 7).toString('base64');
    await ctrl.conferir(3, { foto: limite, para: 'morador' }, porteiro);
    expect(fotos.avaliar).toHaveBeenCalledTimes(1);
  });

  it('menor: true → 400 sem chamar avaliar (decisão do dono 1)', async () => {
    const { ctrl, fotos } = montar();
    const erro = await ctrl.conferir(3, { foto: FOTO, para: 'morador', menor: true }, porteiro).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(String(erro.message)).toMatch(/Menor de idade: sem conferência automática/);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it('menor: true é recusado mesmo com a foto inválida (sem olhar a foto)', async () => {
    const { ctrl, fotos } = montar();
    const erro = await ctrl.conferir(3, { foto: 'x', para: 'morador', menor: true } as any, porteiro).catch((e) => e);
    expect(String(erro.message)).toMatch(/Menor de idade/);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it.each(['true', 1, '1'])('menor: %p também é recusado (revisão)', async (menor) => {
    const { ctrl, fotos } = montar();
    const erro = await ctrl.conferir(3, { foto: FOTO, para: 'morador', menor } as any, porteiro).catch((e) => e);
    expect(erro).toBeInstanceOf(BadRequestException);
    expect(fotos.avaliar).not.toHaveBeenCalled();
  });

  it.each([false, 'false', 0, undefined])('menor: %p segue para a conferência', async (menor) => {
    const { ctrl, fotos } = montar();
    await ctrl.conferir(3, { foto: FOTO, para: 'morador', menor } as any, porteiro);
    expect(fotos.avaliar).toHaveBeenCalledTimes(1);
  });

  it('o registro por conferência é debug, não log (revisão)', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const debug = jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined);
    try {
      const { ctrl } = montar();
      await ctrl.conferir(3, { foto: FOTO, para: 'morador' }, porteiro);
      const grande = 'data:image/jpeg;base64,' + Buffer.alloc(1.6 * 1024 * 1024, 9).toString('base64');
      await ctrl.conferir(3, { foto: grande, para: 'morador' }, porteiro);
      expect(log).not.toHaveBeenCalled();
      expect(debug).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
      debug.mockRestore();
    }
  });

  it('rota tem SkipAudit (Reflect.getMetadata) e Throttle de 30/min', () => {
    expect(Reflect.getMetadata(SKIP_AUDIT_KEY, FotoNaHoraController)).toBe(true);
    const chaves = Reflect.getMetadataKeys(FotoNaHoraController.prototype.conferir);
    const limite = chaves.filter((k) => String(k).startsWith('THROTTLER:LIMIT')).map((k) => Reflect.getMetadata(k, FotoNaHoraController.prototype.conferir));
    const ttl = chaves.filter((k) => String(k).startsWith('THROTTLER:TTL')).map((k) => Reflect.getMetadata(k, FotoNaHoraController.prototype.conferir));
    expect(limite).toContain(30);
    expect(ttl).toContain(60_000);
  });

  it('o controller está registrado no DiagnosticoModule', () => {
    expect(Reflect.getMetadata('controllers', DiagnosticoModule)).toContain(FotoNaHoraController);
  });

  describe('nenhum logger recebe a foto', () => {
    const metodos = ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const;
    let espioes: jest.SpyInstance[] = [];
    beforeEach(() => {
      espioes = [];
      for (const m of metodos) {
        if (typeof (Logger.prototype as any)[m] === 'function') {
          espioes.push(jest.spyOn(Logger.prototype as any, m).mockImplementation(() => undefined));
        }
        if (typeof (Logger as any)[m] === 'function') {
          espioes.push(jest.spyOn(Logger as any, m).mockImplementation(() => undefined));
        }
      }
    });
    afterEach(() => espioes.forEach((e) => e.mockRestore()));

    const trecho = (foto: string) => foto.slice('data:image/jpeg;base64,'.length, 'data:image/jpeg;base64,'.length + 12);
    const nenhumLogCom = (pedaco: string) => {
      for (const e of espioes) {
        for (const chamada of e.mock.calls) {
          expect(JSON.stringify(chamada)).not.toContain(pedaco);
        }
      }
    };

    it('nem no caminho feliz, nem no erro, nem na foto grande, nem com o serviço real falhando', async () => {
      const { ctrl } = montar();
      await ctrl.conferir(3, { foto: FOTO, para: 'morador' }, porteiro);
      await ctrl.conferir(3, { foto: FOTO + '@@', para: 'morador' }, porteiro).catch(() => undefined);
      await ctrl.conferir(3, { foto: FOTO, para: 'xx' } as any, porteiro).catch(() => undefined);
      await ctrl.conferir(4, { foto: FOTO, para: 'morador' }, porteiro).catch(() => undefined);
      const grande = 'data:image/jpeg;base64,' + Buffer.alloc(1.6 * 1024 * 1024, 9).toString('base64');
      await ctrl.conferir(3, { foto: grande, para: 'morador' }, porteiro);

      // Serviço de verdade com o detector lançando: os avisos internos também não levam a foto.
      const prisma: any = { fotos_Avaliacao: { findUnique: jest.fn(async () => null), upsert: jest.fn() } };
      const real = new FotoQualidadeService(prisma);
      real.detector = { detectar: jest.fn(async () => { throw new Error(`falhou com ${FOTO}`); }) };
      const ctrlReal = new FotoNaHoraController(real);
      const r = await ctrlReal.conferir(3, { foto: FOTO, para: 'morador' }, porteiro);
      expect(r.estado).toBe('nao_verificado');

      nenhumLogCom(trecho(FOTO));
      nenhumLogCom(trecho(grande));
    });
  });
});
