import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import {
  AtualizarEntregadorDto,
  AtualizarStatusDeliveryDto,
  CriarDeliveryDto,
  CriarEntregadorDto,
} from './delivery.dto';

describe('DTOs de Delivery — ValidationPipe', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: false,
    transform: true,
    transformOptions: { enableImplicitConversion: true },
  });

  async function transformar(metatype: any, body: Record<string, unknown>) {
    return pipe.transform(body, { type: 'body', metatype, data: '' });
  }

  it.each([
    [CriarDeliveryDto, { id_condominio: 1, id_apartamento: 101, modo_entrega: 'UNIDADE', nome_entregador: 'Motoboy', telefone_entregador: '11999999999' }, ['id_condominio', 'id_apartamento', 'modo_entrega', 'nome_entregador', 'telefone_entregador']],
    [AtualizarStatusDeliveryDto, { status: 'CHEGOU', id_entregador: 7 }, ['status', 'id_entregador']],
    [CriarEntregadorDto, { id_condominio: 1, nome: 'Motoboy', veiculo: { placa: 'abc-1234' } }, ['id_condominio', 'nome', 'veiculo']],
    [AtualizarEntregadorDto, { status: 'BLOQUEADO', motivo_bloqueio: 'Ocorrência registrada', veiculo: { placa: 'xyz-9a87', cor: 'Preta' } }, ['status', 'motivo_bloqueio', 'veiculo']],
  ])('mantém campos permitidos de %p depois do whitelist', async (metatype, body, campos) => {
    const resultado = await transformar(metatype, { ...body, campo_externo: 'remover' });

    expect(resultado).toMatchObject(body);
    expect(resultado).not.toHaveProperty('campo_externo');
    expect(Object.keys(resultado)).toEqual(expect.arrayContaining(campos));
  });

  it('PATCH aceita retirado_por e relacao_retirada válida; recusa relação desconhecida', async () => {
    const ok: any = await transformar(AtualizarStatusDeliveryDto, { status: 'CONCLUIDA', retirado_por: 'Maria', relacao_retirada: 'Familiar' });
    expect(ok.retirado_por).toBe('Maria');
    expect(ok.relacao_retirada).toBe('Familiar');
    await expect(transformar(AtualizarStatusDeliveryDto, { status: 'CONCLUIDA', relacao_retirada: 'Vizinho' })).rejects.toBeDefined();
  });

  it('PATCH limita retirado_por a 120 caracteres', async () => {
    await expect(transformar(AtualizarStatusDeliveryDto, { status: 'CONCLUIDA', retirado_por: 'a'.repeat(121) })).rejects.toBeDefined();
    const ok: any = await transformar(AtualizarStatusDeliveryDto, { status: 'CONCLUIDA', retirado_por: 'a'.repeat(120) });
    expect(ok.retirado_por).toHaveLength(120);
  });
});

describe('Documento do entregador (CPF ou RG, 15/12)', () => {
  const pipe = new ValidationPipe({ whitelist: true, transform: true, transformOptions: { enableImplicitConversion: true } });
  const transformar = (metatype: any, body: Record<string, unknown>) => pipe.transform(body, { type: 'body', metatype, data: '' });

  it.each(['529.982.247-25', '52998224725', '12.345.678-X', 'MG-12.345.678', '', '12/345 678', '***.***.*47-25'])('aceita "%s"', async (documento) => {
    await expect(transformar(CriarEntregadorDto, { id_condominio: 1, nome: 'X', documento })).resolves.toMatchObject({ documento });
    await expect(transformar(AtualizarEntregadorDto, { documento })).resolves.toMatchObject({ documento });
  });

  it.each(['<script>', '123;DROP', 'a'.repeat(51), '123_456'])('recusa "%s"', async (documento) => {
    await expect(transformar(CriarEntregadorDto, { id_condominio: 1, nome: 'X', documento })).rejects.toBeDefined();
    await expect(transformar(AtualizarEntregadorDto, { documento })).rejects.toBeDefined();
  });
});
