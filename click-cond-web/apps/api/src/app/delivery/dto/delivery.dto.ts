import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * CPF ou RG do entregador: letras, números, ponto, hífen, barra e espaço (a API grava sem a pontuação).
 * `*` passa só para o mascarado que a tela reenvia (o service o ignora).
 */
const DOCUMENTO_ENTREGADOR = /^[0-9A-Za-z.\-/ *]*$/;
const MSG_DOCUMENTO = 'Documento: use só letras, números, ponto, hífen ou barra.';

const STATUS_DELIVERY = [
  'AGENDADA',
  'CHEGOU',
  'AGUARDANDO_AUTORIZACAO',
  'AUTORIZADA',
  'RETIRADA_NA_PORTARIA',
  'CONCLUIDA',
  'CANCELADA',
  'RECUSADA',
] as const;

export class VeiculoDeliveryDto {
  @IsOptional()
  @IsString()
  tipo?: string;

  @IsOptional()
  @IsString()
  placa?: string;

  @IsOptional()
  @IsString()
  modelo?: string;

  @IsOptional()
  @IsString()
  cor?: string;
}

export class CriarDeliveryDto {
  @Type(() => Number)
  @IsInt()
  id_condominio!: number;

  @Type(() => Number)
  @IsInt()
  id_apartamento!: number;

  @IsOptional()
  @IsString()
  estabelecimento?: string;

  @IsOptional()
  @IsString()
  previsao_em?: string;

  @IsOptional()
  @IsString()
  observacao_morador?: string;

  @IsOptional()
  @IsString()
  nome_entregador?: string;

  @IsOptional()
  @IsString()
  telefone_entregador?: string;

  @IsOptional()
  @IsIn(['UNIDADE', 'PORTARIA'])
  modo_entrega?: 'UNIDADE' | 'PORTARIA';
}

export class AtualizarStatusDeliveryDto {
  @IsIn(STATUS_DELIVERY)
  status!: string;

  @IsOptional()
  @IsString()
  motivo?: string;

  @IsOptional()
  @IsString()
  observacao?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_entregador?: number;

  /** Retirada na portaria concluída pela portaria: nome de quem retirou. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  retirado_por?: string;

  /** Morador | Familiar | Autorizado | Funcionario | Outro (códigos das Encomendas). */
  @IsOptional()
  @IsIn(['Morador', 'Familiar', 'Autorizado', 'Funcionario', 'Outro'])
  relacao_retirada?: string;
}

export class CriarEntregadorDto {
  @Type(() => Number)
  @IsInt()
  id_condominio!: number;

  @IsString()
  @IsNotEmpty()
  nome!: string;

  @IsOptional()
  @IsString()
  telefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(DOCUMENTO_ENTREGADOR, { message: MSG_DOCUMENTO })
  documento?: string;

  @IsOptional()
  @IsString()
  plataforma?: string;

  @IsOptional()
  @IsString()
  foto?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => VeiculoDeliveryDto)
  veiculo?: VeiculoDeliveryDto;
}

export class AtualizarEntregadorDto {
  @IsOptional()
  @IsString()
  nome?: string;

  @IsOptional()
  @IsString()
  telefone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  @Matches(DOCUMENTO_ENTREGADOR, { message: MSG_DOCUMENTO })
  documento?: string;

  @IsOptional()
  @IsString()
  plataforma?: string;

  @IsOptional()
  @IsString()
  foto?: string;

  @IsOptional()
  @IsIn(['ATIVO', 'BLOQUEADO'])
  status?: 'ATIVO' | 'BLOQUEADO';

  @IsOptional()
  @IsString()
  motivo_bloqueio?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => VeiculoDeliveryDto)
  veiculo?: VeiculoDeliveryDto | null;
}

/** Entrega sem aviso do morador, registrada pela portaria (nasce CHEGOU). */
export class RegistrarEntregaPortariaDto {
  @Type(() => Number)
  @IsInt()
  id_condominio!: number;

  @Type(() => Number)
  @IsInt()
  id_apartamento!: number;

  @Type(() => Number)
  @IsInt()
  id_entregador!: number;

  /** iFood, Rappi... (vazio: a do cadastro do entregador). */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  plataforma?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observacao?: string;

  @IsOptional()
  @IsIn(['UNIDADE', 'PORTARIA'])
  modo_entrega?: 'UNIDADE' | 'PORTARIA';

  /** Chamada do facial em que o porteiro está (interfone): liga a entrega a ela (foto e portão na lista). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  id_chamada_interfone?: number;
}
