import { mascararDocumentoRelatorio } from '../relatorios/mascara-relatorios.util';
import { Pipe, PipeTransform } from '@angular/core';

/**
 * Máscara de documento da tela — a MESMA da API (`mascararDocumento`, que as listas e fichas
 * já mandam): CPF "45346648852" → "***.***.*88-52". Uma fórmula diferente aqui (antes
 * "453.***.***-52") somada à da API expunha 7 dos 11 dígitos sem passar pela auditoria.
 * Valor que já veio mascarado fica como está.
 */
export function maskDocument(value: string | null | undefined): string {
  return mascararDocumentoRelatorio(value);
}

/**
 * Documento para o corpo de uma edição: o que veio mascarado da lista (com `*`) não é
 * digitado pelo operador e não vai — a API também o ignora, mas a tela não o manda.
 */
export function documentoParaEnvio(value: string | null | undefined): string | undefined {
  if (value == null) return undefined;
  return String(value).includes('*') ? undefined : value;
}

@Pipe({
  name: 'maskDoc',
  standalone: true,
})
export class MaskDocPipe implements PipeTransform {
  transform(value: string | null | undefined): string {
    return maskDocument(value);
  }
}
