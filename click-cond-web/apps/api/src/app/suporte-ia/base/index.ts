import { BASE_CONSOLE_TAREFAS } from './console-tarefas';
import { BASE_CONSOLE_PORTARIA } from './console-portaria';
import { BASE_CONSOLE_SERVICOS } from './console-servicos';
import { BASE_CONSOLE_GESTAO } from './console-gestao';
import { BASE_PROBLEMAS_COMUNS } from './problemas-comuns';
import { BASE_SUPORTE_PRESTARE } from './suporte-prestare';

export interface DocumentoBase {
  id: string;
  texto: string;
}

/** Base de conhecimento da IA de suporte (markdown em strings TS: entra no bundle, sem asset público). */
export const BASE_SUPORTE: readonly DocumentoBase[] = [
  { id: 'console-tarefas', texto: BASE_CONSOLE_TAREFAS },
  { id: 'console-portaria', texto: BASE_CONSOLE_PORTARIA },
  { id: 'console-servicos', texto: BASE_CONSOLE_SERVICOS },
  { id: 'console-gestao', texto: BASE_CONSOLE_GESTAO },
  { id: 'problemas-comuns', texto: BASE_PROBLEMAS_COMUNS },
  { id: 'suporte-prestare', texto: BASE_SUPORTE_PRESTARE },
];
