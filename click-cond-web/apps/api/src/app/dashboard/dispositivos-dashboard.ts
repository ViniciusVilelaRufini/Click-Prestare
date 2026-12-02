import { iaAtende } from '../interfone/ia-portao';
import { lerEstadoCentralVoz, estadoCentralVoz, type CentralVoz } from '../interfone/batimento-voz';
import type { EstadoCompartilhado } from '../common/estado-compartilhado';
import { fotoDaChamada, fotoDoEvento } from './evento-facial.util';

/**
 * Cartão e painel "Dispositivos" do dashboard do console (01/12): faciais, antenas (todo aparelho de
 * acesso que não é facial: leitor de tag, QR, placa, catraca, botoeira, Guarita) e o interfone.
 *
 * De onde vem cada estado (nenhuma fonte nova):
 *  - online/offline do aparelho: o mesmo `device_online` da tela de Terminais — o Agente Local pinga
 *    o aparelho na LAN e reporta (AgentBridgeService.isDeviceOnline, janela de 60 s). Sem reporte
 *    recente = "sem sinal" (ex.: o agente caiu).
 *  - último sinal: `agente_dispositivos_estado` (aparelho_status_em quando online; offline_desde
 *    quando caiu).
 *  - último evento: o acesso mais recente gravado em `Acessos_Facial` para o aparelho.
 *  - interfone: `Facial_Devices.interfone_registrado(_em)`, informado pelo serviço de voz.
 *  - central de voz: o último batimento do serviço de voz (interfone/batimento-voz.ts, no
 *    EstadoCompartilhado): ok, sem sinal (> 2 min) ou desconhecido (nunca chegou).
 *  - foto do último acesso: o rosto aprovado da chamada que abriu; senão a foto da pessoa.
 *  - portaria virtual: `iaAtende` (lista IA_PORTAO_CONDOMINIOS + central contratada + chave do CRM).
 */

export type EstadoDispositivo = 'online' | 'offline' | 'sem_sinal' | 'desativado';

export interface DispositivoPainel {
  id: number;
  nome: string;
  tipo: string;
  tipoRotulo: string;
  fabricante: string | null;
  modelo: string | null;
  estado: EstadoDispositivo;
  /** Última vez que o aparelho foi visto respondendo (ISO); null = nunca reportado. */
  ultimoSinal: string | null;
  /** Desde quando está offline (ISO), só com o estado offline. */
  offlineDesde: string | null;
  /** O Agente Local está fazendo polling deste aparelho agora. */
  agenteConectado: boolean;
  ultimoEvento: { quando: string; evento: string; nome: string | null; foto: string | null } | null;
}

export interface DispositivosDashboard {
  geradoEm: string;
  /** Só os ativos: `total` é o denominador do "4/5 online" do cartão. */
  resumo: { total: number; online: number; offline: number; semSinal: number };
  agente: { conectado: boolean; ultimoSinal: string | null };
  faciais: DispositivoPainel[];
  antenas: DispositivoPainel[];
  interfone: {
    /** Interfone contratado e ligado pelo síndico. */
    moduloAtivo: boolean;
    faciais: { id: number; nome: string; conectado: boolean; conectadoEm: string | null }[];
    central: CentralVoz;
    portariaVirtual: { ativa: boolean };
  };
}

/** O que o painel lê do AgentBridgeService (o mesmo da tela de Terminais). */
export interface LeitorEstadoAgente {
  isOnline(deviceId: number): boolean;
  isDeviceOnline(deviceId: number): boolean | null;
  lastSeenAt(deviceId: number): number | null;
}

/** Mesmas janelas do AgentBridgeService (só para o caso de o serviço não estar disponível). */
const AGENTE_ONLINE_MS = Number(process.env['AGENT_ONLINE_TTL_MS'] ?? 45_000);
const STATUS_APARELHO_MS = Number(process.env['AGENT_DEVICE_STATUS_TTL_MS'] ?? 60_000);

const ROTULO_TIPO: Record<string, string> = {
  facial: 'Reconhecimento facial',
  botoeira: 'Botoeira',
  catraca: 'Catraca',
  tag_reader: 'Leitor de tag (RFID/UHF)',
  qrcode_reader: 'Leitor de QR Code',
  lpr: 'Leitura de placa',
  guarita: 'Módulo Guarita',
};

const ehFacial = (tipo: string | null | undefined) => !tipo || tipo === 'facial';

const iso = (d: Date | string | null | undefined): string | null => (d ? new Date(d).toISOString() : null);

const porNome = (a: { nome: string }, b: { nome: string }) => a.nome.localeCompare(b.nome, 'pt', { numeric: true });

type UltimoAcesso = {
  timestamp: Date;
  evento: string;
  nome_pessoa: string | null;
  morador?: { foto_pessoa: string | null } | null;
  visitante?: { foto_pessoa: string | null } | null;
  prestador?: { foto_pessoa: string | null } | null;
  chamada?: { foto: string | null } | null;
};

/** O rosto aprovado da chamada que abriu; senão a foto da pessoa (a mesma ordem do card do evento). */
function fotoDoUltimo(u: UltimoAcesso): string | null {
  const pessoa = [u.morador?.foto_pessoa, u.visitante?.foto_pessoa, u.prestador?.foto_pessoa]
    .map((f) => (typeof f === 'string' ? f.trim() : ''))
    .find(Boolean);
  return fotoDoEvento(fotoDaChamada(u.chamada?.foto), pessoa) ?? null;
}

function vazio(agora: Date): DispositivosDashboard {
  return {
    geradoEm: agora.toISOString(),
    resumo: { total: 0, online: 0, offline: 0, semSinal: 0 },
    agente: { conectado: false, ultimoSinal: null },
    faciais: [],
    antenas: [],
    interfone: { moduloAtivo: false, faciais: [], central: estadoCentralVoz(null, agora.getTime()), portariaVirtual: { ativa: false } },
  };
}

export async function consultarDispositivos(
  prisma: any,
  agente: LeitorEstadoAgente | undefined,
  idCondominio: number,
  agora: Date = new Date(),
  env: Record<string, string | undefined> = process.env,
  /** Onde o batimento da central de voz é gravado; sem ele a central fica "desconhecido". */
  estado?: Pick<EstadoCompartilhado, 'obter'>,
): Promise<DispositivosDashboard> {
  if (!prisma?.isConnected) return vazio(agora);
  const agoraMs = agora.getTime();

  const [devices, sip, condominio, central] = await Promise.all([
    prisma.facial_Devices.findMany({
      where: { id_condominio: idCondominio },
      // Nunca as credenciais do aparelho (api_password, webhook_token, senha SIP).
      select: { id: true, nome: true, tipo: true, fabricante: true, modelo: true, ativo: true },
    }) as Promise<{ id: number; nome: string; tipo: string | null; fabricante: string | null; modelo: string | null; ativo: number }[]>,
    // O mesmo filtro do painel do app (FACIAL_COM_SIP): ativo, interfone habilitado e com conta SIP.
    prisma.facial_Devices.findMany({
      where: {
        id_condominio: idCondominio,
        ativo: 1,
        interfone_habilitado: 1,
        interfone_senha: { not: null },
        OR: [{ tipo: 'facial' }, { tipo: '' }],
      },
      select: { id: true, nome: true, interfone_registrado: true, interfone_registrado_em: true },
    }) as Promise<{ id: number; nome: string; interfone_registrado: number; interfone_registrado_em: Date | null }[]>,
    prisma.condominios.findUnique({
      where: { id: idCondominio },
      select: { interfone_contratado: true, interfone_ativo: true, central_contratada: true, ia_portao_ativa: true },
    }) as Promise<{ interfone_contratado: number; interfone_ativo: number; central_contratada: number; ia_portao_ativa: number } | null>,
    lerEstadoCentralVoz(estado, agoraMs),
  ]);

  const ids = devices.map((d) => d.id);
  const [estados, ultimos] = await Promise.all([
    ids.length
      ? (prisma.agente_Dispositivos_Estado.findMany({ where: { id_device: { in: ids } } }) as Promise<any[]>)
      : Promise.resolve([] as any[]),
    // Um por aparelho, pelo índice de id_device (o id mais alto é o último gravado).
    Promise.all(
      ids.map((id) =>
        prisma.acessos_Facial.findFirst({
          where: { id_device: id, id_condominio: idCondominio },
          orderBy: { id: 'desc' },
          select: {
            timestamp: true,
            evento: true,
            nome_pessoa: true,
            // Só a foto: a miniatura do último acesso no painel.
            morador: { select: { foto_pessoa: true } },
            visitante: { select: { foto_pessoa: true } },
            prestador: { select: { foto_pessoa: true } },
            chamada: { select: { foto: true } },
          },
        }) as Promise<UltimoAcesso | null>,
      ),
    ),
  ]);
  const estadoPorId = new Map<number, any>(estados.map((e) => [e.id_device, e]));
  const ultimoPorId = new Map(ids.map((id, i) => [id, ultimos[i]]));

  const aparelhoOnline = (id: number, linha: any): boolean | null => {
    if (agente) return agente.isDeviceOnline(id);
    const em = linha?.aparelho_status_em ? new Date(linha.aparelho_status_em).getTime() : null;
    if (em == null || linha?.aparelho_online == null || agoraMs - em >= STATUS_APARELHO_MS) return null;
    return linha.aparelho_online === 1;
  };
  const agenteConectado = (id: number, linha: any): boolean => {
    if (agente) return agente.isOnline(id);
    const em = linha?.ultimo_poll_em ? new Date(linha.ultimo_poll_em).getTime() : null;
    return em != null && agoraMs - em < AGENTE_ONLINE_MS;
  };

  const lista: DispositivoPainel[] = devices.map((d) => {
    const linha = estadoPorId.get(d.id);
    const online = d.ativo === 1 ? aparelhoOnline(d.id, linha) : null;
    const estado: EstadoDispositivo =
      d.ativo !== 1 ? 'desativado' : online === true ? 'online' : online === false ? 'offline' : 'sem_sinal';
    const ultimoSinal =
      linha?.aparelho_online === 1 ? iso(linha.aparelho_status_em) : iso(linha?.offline_desde) ?? null;
    const ultimo = ultimoPorId.get(d.id);
    const tipo = d.tipo || 'facial';
    return {
      id: d.id,
      nome: d.nome,
      tipo,
      tipoRotulo: ROTULO_TIPO[tipo] ?? tipo,
      fabricante: d.fabricante ?? null,
      modelo: d.modelo ?? null,
      estado,
      ultimoSinal,
      offlineDesde: estado === 'offline' ? iso(linha?.offline_desde) : null,
      agenteConectado: d.ativo === 1 && agenteConectado(d.id, linha),
      ultimoEvento: ultimo
        ? { quando: iso(ultimo.timestamp) as string, evento: ultimo.evento, nome: ultimo.nome_pessoa ?? null, foto: fotoDoUltimo(ultimo) }
        : null,
    };
  });

  const ativos = lista.filter((d) => d.estado !== 'desativado');
  const polls = devices
    .filter((d) => d.ativo === 1)
    .map((d) => agente?.lastSeenAt(d.id) ?? (estadoPorId.get(d.id)?.ultimo_poll_em ? new Date(estadoPorId.get(d.id).ultimo_poll_em).getTime() : null))
    .filter((t): t is number => t != null);

  const c = condominio;
  return {
    geradoEm: agora.toISOString(),
    resumo: {
      total: ativos.length,
      online: ativos.filter((d) => d.estado === 'online').length,
      offline: ativos.filter((d) => d.estado === 'offline').length,
      semSinal: ativos.filter((d) => d.estado === 'sem_sinal').length,
    },
    agente: {
      conectado: ativos.some((d) => d.agenteConectado),
      ultimoSinal: polls.length ? new Date(Math.max(...polls)).toISOString() : null,
    },
    faciais: lista.filter((d) => ehFacial(d.tipo)).sort(porNome),
    antenas: lista.filter((d) => !ehFacial(d.tipo)).sort(porNome),
    interfone: {
      moduloAtivo: c?.interfone_contratado === 1 && c?.interfone_ativo === 1,
      faciais: sip
        .map((f) => ({ id: f.id, nome: f.nome, conectado: f.interfone_registrado === 1, conectadoEm: iso(f.interfone_registrado_em) }))
        .sort(porNome),
      central,
      portariaVirtual: { ativa: iaAtende({ id_condominio: idCondominio, condominio: c }, env) },
    },
  };
}
