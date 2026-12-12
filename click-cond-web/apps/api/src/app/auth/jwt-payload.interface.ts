export interface JwtPayload {
  sub: number;
  nome: string;
  email?: string;
  id_condominio?: number;
  turno?: string | null;
  typeAccess?: string;
  /** Marca tokens administrativos do CRM ('crm_admin'). Ausente em tokens de porteiro/app. */
  role?: string;
  /**
   * Namespace do `sub` quando ele NÃO é Users.id. Só o login do console por Funcionarios_Portaria
   * carimba 'funcionario_portaria'; nenhum cliente escolhe (vem assinado). Quem precisa saber de
   * que tabela é o `sub` lê isto, nunca a forma do token.
   */
  tipo_sub?: 'funcionario_portaria';
  /**
   * Token do porteiro do console: carimbo da credencial (login + senha) com que ele entrou
   * (credencial-portaria.util). O JwtStrategy recusa o token quando a credencial da linha mudou.
   */
  cred?: string;
  /**
   * Sessão do console (uma por login): o "Sair" revoga este id até o token vencer (SessoesRevogadasService) e a
   * JwtStrategy recusa o token em qualquer aba ou PC. Token sem `sid` (emitido antes de existir) vale até vencer.
   */
  sid?: string;
  /** F8: versão da sessão do app (Users.sessao_versao) no momento da emissão. */
  sv?: number;
  /** Operador da central de portaria (sem condomínio fixo): conecta só na sala `central`. */
  papel?: 'operador_central';
  /** Operador da central que ainda precisa trocar a senha temporária: só a rota central/auth/senha aceita. */
  trocar_senha?: boolean;
  user?: any;
}