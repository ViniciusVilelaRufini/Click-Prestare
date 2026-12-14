import 'dart:convert';

import 'package:click/utils/api_client.dart';
import 'package:click/utils/api_config.dart';
import 'package:click/utils/log.dart';

/// Um servidor ICE (STUN/TURN) como a API manda: `urls` pode vir em lista ou
/// texto solto (as duas formas valem no WebRTC).
class ServidorIce {
  final List<String> urls;
  final String? username;
  final String? credential;

  const ServidorIce({required this.urls, this.username, this.credential});

  factory ServidorIce.fromJson(Map<String, dynamic> j) {
    final bruto = j['urls'];
    final urls = bruto is List
        ? bruto.map((u) => '$u').where((u) => u.isNotEmpty).toList()
        : (bruto == null || '$bruto'.isEmpty ? <String>[] : ['$bruto']);
    return ServidorIce(
      urls: urls,
      username: j['username']?.toString(),
      credential: j['credential']?.toString(),
    );
  }
}

/// Resposta de todo "atender"/"ligar": com ela o app entra na chamada pela
/// central de voz (SIP sobre WSS), sem ficar registrado.
class DadosEntrada {
  final int id;
  final String token;
  final String wss;
  final String sipUri;
  final List<ServidorIce> ice;

  /// A oferta WebRTC sai com o vídeo em sendrecv (não recvonly), na ordem
  /// áudio, vídeo. Só na ligação do morador para o facial (`unidade_facial`):
  /// o VTO Dahua só manda vídeo assim (bancada de 30/11).
  final bool videoSendrecv;

  const DadosEntrada({
    required this.id,
    required this.token,
    required this.wss,
    required this.sipUri,
    required this.ice,
    this.videoSendrecv = false,
  });

  DadosEntrada comVideoSendrecv() =>
      DadosEntrada(id: id, token: token, wss: wss, sipUri: sipUri, ice: ice, videoSendrecv: true);

  factory DadosEntrada.fromJson(Map<String, dynamic> j) => DadosEntrada(
        id: _int(j['id']) ?? 0,
        token: '${j['token'] ?? ''}',
        wss: '${j['wss'] ?? ''}',
        sipUri: '${j['sip_uri'] ?? ''}',
        ice: (j['ice'] is List ? j['ice'] as List : const [])
            .whereType<Map>()
            .map((m) => ServidorIce.fromJson(Map<String, dynamic>.from(m)))
            .toList(),
      );
}

/// Estado de uma chamada visto pelo morador.
class EstadoChamada {
  final int id;

  /// `facial_unidade`, `portaria_unidade` ou `unidade_portaria`.
  final String tipo;

  /// `chamando`, `portaria`, `atendida` ou `encerrada`.
  final String estado;
  final String? resultado;
  final String unidade;
  final String portao;
  final String? fotoUrl;
  final bool atendidaPorMim;

  /// Nome do condomínio da chamada (texto do "Enviar PIN"). Null: a API não
  /// mandou (versão antiga) — a tela usa o condomínio selecionado no app.
  final String? condominio;

  /// Quem está no portão e por quê (portaria virtual). A API ainda não manda
  /// (`visitante_nome`/`visitante_motivo`): a tela só mostra a faixa quando vier.
  final String? visitanteNome;
  final String? visitanteMotivo;

  /// Escuta da IA na chamada que o morador atendeu: `ouvindo`,
  /// `indisponivel` ou `encerrada`. Null: sem escuta (ou não é quem atendeu).
  final String? escuta;

  /// O que a IA ouviu do visitante (só para o morador que atendeu).
  final SugestaoVisitante? sugestao;

  const EstadoChamada({
    required this.id,
    required this.tipo,
    required this.estado,
    this.resultado,
    required this.unidade,
    required this.portao,
    this.fotoUrl,
    this.atendidaPorMim = false,
    this.condominio,
    this.visitanteNome,
    this.visitanteMotivo,
    this.escuta,
    this.sugestao,
  });

  /// Chamada que veio do facial do portão: só nela existe "Abrir portão".
  bool get ehDoFacial => tipo == 'facial_unidade';

  factory EstadoChamada.fromJson(Map<String, dynamic> j) => EstadoChamada(
        id: _int(j['id']) ?? 0,
        tipo: '${j['tipo'] ?? ''}',
        estado: '${j['estado'] ?? ''}',
        resultado: j['resultado']?.toString(),
        unidade: '${j['unidade'] ?? ''}',
        portao: '${j['portao'] ?? ''}',
        fotoUrl: _textoOuNull(j['foto_url']),
        atendidaPorMim: j['atendida_por_mim'] == true,
        condominio: _textoOuNull(j['condominio']),
        visitanteNome: _textoOuNull(j['visitante_nome']),
        visitanteMotivo: _textoOuNull(j['visitante_motivo']),
        escuta: _escutaOuNull(j['escuta']),
        sugestao: j['sugestao'] is Map ? SugestaoVisitante.fromJson(Map<String, dynamic>.from(j['sugestao'] as Map)) : null,
      );
}

String? _escutaOuNull(Object? v) {
  final t = _textoOuNull(v);
  return const {'ouvindo', 'indisponivel', 'encerrada'}.contains(t) ? t : null;
}

/// Versão do interfone que este app registra e manda no "atender" (R-versao,
/// 30/11): 4 = a tela da chamada mostra a escuta do jeito novo (cadastro achado
/// só com o nome batendo, foto ao vivo, "Esperava uma entrega?"). A API só liga
/// a escuta para o morador quando o aparelho que atendeu tem a 4.
const int kInterfoneVersaoApp = 4;

/// Visitante que a IA ouviu na chamada (nome e CPF falados). O CPF nunca vem
/// completo: só mascarado, e [temCpf] diz se a API guardou um para cadastrar.
class SugestaoVisitante {
  final String? nome;
  final String? cpfMascarado;
  final bool temCpf;

  /// Pessoa do condomínio achada pelo CPF ouvido. Null: sem CPF ou sem busca.
  final CadastroOuvido? cadastro;

  /// Por que veio ("entregar um documento"), se a fala disse.
  final String? motivo;

  /// `visita` ou `entrega` (null: a fala não deixou claro).
  final String? tipo;

  /// Empresa da entrega ("iFood"), só quando [tipo] é `entrega`.
  final String? empresa;

  /// Pedido do módulo Delivery esperado hoje na unidade ("iFood"), só com a
  /// entrega ouvida (R-entrega). Null: nenhum.
  final String? entregaEsperada;

  /// Foto que iria ao facial (URL assinada): o rosto aprovado da chamada ou a
  /// do cadastro achado — nunca o snapshot cru (API de 30/11). Null: sem foto.
  final String? fotoRostoUrl;

  /// Rosto do visitante: `procurando` (a API está tentando a foto do rosto),
  /// `encontrado` ou `sem_rosto` (desistiu). Null: API antiga, sem o campo.
  final String? rostoStatus;

  const SugestaoVisitante({
    this.nome,
    this.cpfMascarado,
    this.temCpf = false,
    this.cadastro,
    this.motivo,
    this.tipo,
    this.empresa,
    this.entregaEsperada,
    this.fotoRostoUrl,
    this.rostoStatus,
  });

  bool get ehEntrega => tipo == 'entrega';

  /// A caixa "Visitante autorizou o rosto" só vale com o rosto em mãos (a
  /// foto aprovada ou a do cadastro). API antiga (sem [rostoStatus]): como antes.
  bool get podeConsentirRosto => rostoStatus == null || fotoRostoUrl != null;

  /// Nome que vai para o campo: o do cadastro achado pelo CPF (o ouvido pode
  /// ter vindo com erro de transcrição) ou, sem cadastro, o ouvido.
  String? get nomeSugerido {
    final c = cadastro;
    if (c != null && c.encontrado && c.nome != null) return c.nome;
    return nome;
  }

  factory SugestaoVisitante.fromJson(Map<String, dynamic> j) {
    final tipo = _textoOuNull(j['tipo']);
    return SugestaoVisitante(
      nome: _textoOuNull(j['nome']),
      cpfMascarado: _textoOuNull(j['cpf_mascarado']),
      temCpf: j['tem_cpf'] == true,
      cadastro: j['cadastro'] is Map ? CadastroOuvido.fromJson(Map<String, dynamic>.from(j['cadastro'] as Map)) : null,
      motivo: _textoOuNull(j['motivo']),
      tipo: const {'visita', 'entrega'}.contains(tipo) ? tipo : null,
      empresa: _textoOuNull(j['empresa']),
      entregaEsperada: j['entrega_esperada'] is Map ? _textoOuNull((j['entrega_esperada'] as Map)['estabelecimento']) : null,
      fotoRostoUrl: _textoOuNull(j['foto_rosto_url']),
      rostoStatus: _rostoStatusOuNull(j['rosto_status']),
    );
  }
}

String? _rostoStatusOuNull(Object? v) {
  final t = _textoOuNull(v);
  return const {'procurando', 'encontrado', 'sem_rosto'}.contains(t) ? t : null;
}

/// Resposta do "Tirar foto agora": [ok] com o rosto aprovado; senão o [motivo]
/// da API (`sem_rosto`, `de_lado`, `aguarde`...) ou `sem conexão`.
class ResultadoTirarFoto {
  final bool ok;
  final String? motivo;

  const ResultadoTirarFoto({required this.ok, this.motivo});
}

/// Cadastro do visitante no condomínio, achado pelo CPF ouvido.
class CadastroOuvido {
  final bool encontrado;
  final String? nome;
  final String? fotoUrl;
  final bool bloqueado;

  /// Já tem rosto no facial: nada de rosto é enviado de novo.
  final bool temRosto;

  /// Visita dele nesta unidade que já vale para entrar agora (a API a
  /// reaproveita no deslizar). Null: nenhuma.
  final VisitaVigente? visitaVigente;

  const CadastroOuvido({
    required this.encontrado,
    this.nome,
    this.fotoUrl,
    this.bloqueado = false,
    this.temRosto = false,
    this.visitaVigente,
  });

  factory CadastroOuvido.fromJson(Map<String, dynamic> j) => CadastroOuvido(
        encontrado: j['encontrado'] == true,
        nome: _textoOuNull(j['nome']),
        fotoUrl: _textoOuNull(j['foto_url']),
        bloqueado: j['bloqueado'] == true,
        temRosto: j['tem_rosto'] == true,
        visitaVigente: j['visita_vigente'] is Map
            ? VisitaVigente(ate: DateTime.tryParse('${(j['visita_vigente'] as Map)['ate'] ?? ''}'))
            : null,
      );
}

/// Visita que já vale para o cadastro achado: até [ate] (null: sem data).
class VisitaVigente {
  final DateTime? ate;

  const VisitaVigente({this.ate});
}

/// Resposta do "abrir e cadastrar": [ok] diz se cadastrou, [aberto] se o
/// portão abriu; [motivo] é a recusa do cadastro e [motivoAbrir] a do portão.
class ResultadoCadastroEAbrir {
  final bool ok;
  final bool aberto;
  final String? motivo;
  final String? motivoAbrir;
  final int? idVisita;
  final String? pin;

  /// Pediu o CPF ouvido, mas ele expirou ou não era mais o mostrado: cadastrado só com o nome.
  final bool cpfDescartado;

  /// `enviado` (rosto autorizado e enviado neste cadastro), `cadastrado` (a
  /// pessoa já tinha rosto no facial), `sem_foto` (autorizou, mas a foto não
  /// pôde ser tirada) ou null.
  final String? rosto;

  /// A visita já existia (a vigente ou a do PIN mantido): nada novo foi criado.
  final bool reaproveitada;

  /// Autorizou o rosto, mas a foto do rosto não pôde ser tirada: cadastrado sem rosto.
  bool get rostoSemFoto => rosto == 'sem_foto';

  /// Saiu com rosto no facial (enviado agora ou já cadastrado): não precisa de PIN.
  bool get temRosto => rosto == 'enviado' || rosto == 'cadastrado';

  /// Até quando o PIN vale (fim da validade escolhida).
  final DateTime? validadeAte;

  /// A API mandou `validade_ate: null` (visita reaproveitada sem fim): mostra
  /// a validade escolhida sem data. Ausente (API antiga) não conta.
  final bool validadeSemFim;

  /// Como o visitante usa o PIN nos terminais do condomínio (API antiga: null).
  final String? instrucaoPin;

  const ResultadoCadastroEAbrir({
    required this.ok,
    required this.aberto,
    this.motivo,
    this.motivoAbrir,
    this.idVisita,
    this.pin,
    this.cpfDescartado = false,
    this.rosto,
    this.reaproveitada = false,
    this.validadeAte,
    this.validadeSemFim = false,
    this.instrucaoPin,
  });

  factory ResultadoCadastroEAbrir.fromJson(Map<String, dynamic> j) => ResultadoCadastroEAbrir(
        ok: j['ok'] == true,
        aberto: j['aberto'] == true,
        motivo: _textoOuNull(j['motivo']),
        motivoAbrir: _textoOuNull(j['motivo_abrir']),
        idVisita: _int(j['id_visita']),
        pin: _textoOuNull(j['pin']),
        cpfDescartado: j['cpf_descartado'] == true,
        rosto: const {'enviado', 'cadastrado', 'sem_foto'}.contains(j['rosto']) ? j['rosto'] as String : null,
        reaproveitada: j['reaproveitada'] == true,
        validadeAte: DateTime.tryParse('${j['validade_ate'] ?? ''}'),
        validadeSemFim: j.containsKey('validade_ate') && j['validade_ate'] == null,
        instrucaoPin: _textoOuNull(j['instrucao_pin']),
      );
}

/// Uma linha do histórico do interfone da unidade.
class ItemHistoricoInterfone {
  final int id;
  final String tipo;
  final DateTime? inicio;
  final String? resultado;
  final String? atendidaPorNome;
  final String? fotoUrl;
  final bool portaAberta;

  // Campos de 30/11 (todos opcionais: API antiga não manda).

  /// Nome do visitante quando identificado; senão o rótulo do tipo.
  final String? titulo;

  /// `facial`, `portaria_virtual`, `portaria`, `voce_portaria`,
  /// `voce_portao` ou `entrega`.
  final String? origem;

  /// Frase pronta do estado ("Você abriu", "Não atendida"...).
  final String? estadoRotulo;

  /// `ok`, `alerta` ou `neutro`.
  final String? estadoTom;
  final bool naoAtendida;
  final DateTime? portaAbertaEm;
  final String? motivo;
  final String? empresa;

  /// Cadastro da visita (só da unidade) para "Ver cadastro".
  final int? idVisita;

  /// Tem nome/foto, mas não tem cadastro: oferece "Cadastrar visitante".
  final bool podeCadastrar;
  final int? duracaoS;

  // Só no detalhe (GET /interfone/chamadas/:id/detalhe).
  final String? portaAbertaPorNome;
  final String? facialNome;

  const ItemHistoricoInterfone({
    required this.id,
    required this.tipo,
    this.inicio,
    this.resultado,
    this.atendidaPorNome,
    this.fotoUrl,
    this.portaAberta = false,
    this.titulo,
    this.origem,
    this.estadoRotulo,
    this.estadoTom,
    this.naoAtendida = false,
    this.portaAbertaEm,
    this.motivo,
    this.empresa,
    this.idVisita,
    this.podeCadastrar = false,
    this.duracaoS,
    this.portaAbertaPorNome,
    this.facialNome,
  });

  static const Set<String> origens = {'facial', 'portaria_virtual', 'portaria', 'voce_portaria', 'voce_portao', 'entrega'};

  factory ItemHistoricoInterfone.fromJson(Map<String, dynamic> j) {
    final origem = _textoOuNull(j['origem']);
    final tom = _textoOuNull(j['estado_tom']);
    final idVisita = _int(j['id_visita']);
    return ItemHistoricoInterfone(
      id: _int(j['id']) ?? 0,
      tipo: '${j['tipo'] ?? ''}',
      inicio: DateTime.tryParse('${j['inicio'] ?? ''}'),
      resultado: j['resultado']?.toString(),
      atendidaPorNome: _textoOuNull(j['atendida_por_nome']),
      fotoUrl: _textoOuNull(j['foto_url']),
      portaAberta: j['porta_aberta'] == true,
      titulo: _textoOuNull(j['titulo']),
      origem: origens.contains(origem) ? origem : null,
      estadoRotulo: _textoOuNull(j['estado_rotulo']),
      estadoTom: const {'ok', 'alerta', 'neutro'}.contains(tom) ? tom : null,
      naoAtendida: j['nao_atendida'] == true,
      portaAbertaEm: DateTime.tryParse('${j['porta_aberta_em'] ?? ''}'),
      motivo: _textoOuNull(j['motivo']),
      empresa: _textoOuNull(j['empresa']),
      idVisita: idVisita != null && idVisita > 0 ? idVisita : null,
      podeCadastrar: j['pode_cadastrar'] == true,
      duracaoS: _int(j['duracao_s']),
      portaAbertaPorNome: _textoOuNull(j['porta_aberta_por_nome']),
      facialNome: _textoOuNull(j['facial_nome']),
    );
  }
}

/// Facial do condomínio com interfone, no topo ao vivo.
class FacialPainel {
  final int id;
  final String nome;
  final bool conectado;

  const FacialPainel({required this.id, required this.nome, this.conectado = false});

  factory FacialPainel.fromJson(Map<String, dynamic> j) => FacialPainel(
        id: _int(j['id']) ?? 0,
        nome: _textoOuNull(j['nome']) ?? 'Facial',
        conectado: j['conectado'] == true,
      );
}

/// Pedido pendente da unidade (o mesmo que o app autoriza/nega).
class PendentePainel {
  final int idPedido;
  final int? idChamada;
  final String? nome;
  final String? fotoUrl;
  final String? tipo;
  final String? empresa;
  final DateTime? criadoEm;

  const PendentePainel({
    required this.idPedido,
    this.idChamada,
    this.nome,
    this.fotoUrl,
    this.tipo,
    this.empresa,
    this.criadoEm,
  });

  factory PendentePainel.fromJson(Map<String, dynamic> j) => PendentePainel(
        idPedido: _int(j['id_pedido']) ?? 0,
        idChamada: _int(j['id_chamada']),
        nome: _textoOuNull(j['nome']),
        fotoUrl: _textoOuNull(j['foto_url']),
        tipo: _textoOuNull(j['tipo']),
        empresa: _textoOuNull(j['empresa']),
        criadoEm: DateTime.tryParse('${j['criado_em'] ?? ''}'),
      );

  /// Para a tela do pedido existente.
  PedidoPortao comoPedido() =>
      PedidoPortao(id: idPedido, nome: nome, tipo: tipo, empresa: empresa, fotoUrl: fotoUrl);
}

/// Topo ao vivo do interfone (GET /interfone/painel).
class PainelInterfone {
  final List<FacialPainel> faciais;
  final bool portariaOnline;
  final List<PendentePainel> pendentes;
  final int naoAtendidasNovas;

  const PainelInterfone({
    this.faciais = const [],
    this.portariaOnline = true,
    this.pendentes = const [],
    this.naoAtendidasNovas = 0,
  });

  factory PainelInterfone.fromJson(Map<String, dynamic> j) {
    List<Map<String, dynamic>> mapas(Object? v) =>
        (v is List ? v : const []).whereType<Map>().map((m) => Map<String, dynamic>.from(m)).toList();
    return PainelInterfone(
      faciais: mapas(j['faciais']).map(FacialPainel.fromJson).where((f) => f.id > 0).toList(),
      portariaOnline: j['portaria_online'] != false,
      pendentes: mapas(j['pendentes']).map(PendentePainel.fromJson).where((p) => p.idPedido > 0).toList(),
      naoAtendidasNovas: _int(j['nao_atendidas_novas']) ?? 0,
    );
  }
}

/// Pedido de abertura do portão da portaria autônoma, como o morador o vê.
class PedidoPortao {
  final int id;

  /// `pendente`, `autorizado`, `negado` ou `expirado`.
  final String estado;
  final String? nome;
  final String? motivo;

  /// `visita`, `entrega`, `servico` ou `outro`.
  final String? tipo;
  final String? mensagem;
  final String? respondidoPorNome;
  final DateTime? respondidoEm;
  final bool portaoAberto;

  // Só vêm no push (a API do pedido não repete).
  final String? unidade;
  final String? condominio;
  final String? portao;
  final String? fotoUrl;

  /// Pedido da portaria virtual que cadastra o visitante ao autorizar (até o
  /// fim do dia). Null: a API (ou o push) não mandou o campo, como antes.
  final bool? cadastrar;

  /// Documento e empresa que o visitante informou (só quando vierem).
  final String? documento;
  final String? empresa;

  /// O visitante autorizou, por voz, o rosto no reconhecimento facial (true).
  /// False ou null: o cadastro ao autorizar sai só com o PIN.
  final bool? consentimentoRosto;

  /// Resposta do Autorizar quando o portão abriu mas o visitante não foi
  /// cadastrado (`pessoa_bloqueada`: está bloqueado no condomínio). Null: cadastrou
  /// ou não se aplica.
  final String? cadastroRecusado;

  const PedidoPortao({
    required this.id,
    this.estado = 'pendente',
    this.nome,
    this.motivo,
    this.tipo,
    this.mensagem,
    this.respondidoPorNome,
    this.respondidoEm,
    this.portaoAberto = false,
    this.unidade,
    this.condominio,
    this.portao,
    this.fotoUrl,
    this.cadastrar,
    this.documento,
    this.empresa,
    this.consentimentoRosto,
    this.cadastroRecusado,
  });

  bool get pendente => estado == 'pendente';

  /// Autorizar libera a entrada e cadastra o visitante (senão, abre uma vez).
  bool get cadastraVisitante => cadastrar == true;

  /// Dados do push `interfone_pedido`.
  factory PedidoPortao.doPush(Map<String, dynamic> d) => PedidoPortao(
        id: _int(d['id']) ?? 0,
        nome: _textoOuNull(d['nome']),
        motivo: _textoOuNull(d['motivo']),
        tipo: _textoOuNull(d['tipo']),
        unidade: _textoOuNull(d['unidade']),
        condominio: _textoOuNull(d['condominio']),
        portao: _textoOuNull(d['portao']),
        fotoUrl: _textoOuNull(d['foto_url']),
        cadastrar: _boolOuNull(d['cadastrar']),
        documento: _textoOuNull(d['documento']),
        empresa: _textoOuNull(d['empresa']),
        consentimentoRosto: _boolOuNull(d['consentimento_rosto']),
      );

  factory PedidoPortao.fromJson(Map<String, dynamic> j) => PedidoPortao(
        id: _int(j['id']) ?? 0,
        estado: '${j['estado'] ?? 'pendente'}',
        nome: _textoOuNull(j['nome_falado']),
        motivo: _textoOuNull(j['motivo']),
        tipo: _textoOuNull(j['tipo']),
        mensagem: _textoOuNull(j['mensagem']),
        respondidoPorNome: _textoOuNull(j['respondido_por_nome']),
        respondidoEm: DateTime.tryParse('${j['respondido_em'] ?? ''}'),
        portaoAberto: j['portao_aberto'] == true,
        cadastrar: _boolOuNull(j['cadastrar']),
        documento: _textoOuNull(j['documento']),
        empresa: _textoOuNull(j['empresa']),
        consentimentoRosto: _boolOuNull(j['consentimento_rosto']),
        cadastroRecusado: _textoOuNull(j['cadastro_recusado']),
      );

  /// Estado novo da API sobre o que o push já trouxe (foto, portão...).
  PedidoPortao mesclar(PedidoPortao novo) => PedidoPortao(
        id: id,
        estado: novo.estado,
        nome: novo.nome ?? nome,
        motivo: novo.motivo ?? motivo,
        tipo: novo.tipo ?? tipo,
        mensagem: novo.mensagem,
        respondidoPorNome: novo.respondidoPorNome,
        respondidoEm: novo.respondidoEm,
        portaoAberto: novo.portaoAberto,
        unidade: unidade,
        condominio: condominio,
        portao: portao,
        fotoUrl: fotoUrl,
        cadastrar: novo.cadastrar ?? cadastrar,
        documento: novo.documento ?? documento,
        empresa: novo.empresa ?? empresa,
        consentimentoRosto: novo.consentimentoRosto ?? consentimentoRosto,
        cadastroRecusado: novo.cadastroRecusado ?? cadastroRecusado,
      );
}

/// Recusa da API ao responder o pedido: `motivo` é `pedido_respondido`,
/// `pedido_expirado` ou null (403, sem rede, erro).
/// Resposta do `observar`: com [aoVivo] e [entrada], a tela entra mudo na ligação da IA.
class ObservacaoPedido {
  final bool aoVivo;
  final DadosEntrada? entrada;
  final PedidoPortao pedido;

  const ObservacaoPedido({required this.aoVivo, required this.entrada, required this.pedido});

  factory ObservacaoPedido.fromJson(Map<String, dynamic> j) {
    final e = j['entrada'];
    final entrada = e is Map ? DadosEntrada.fromJson(Map<String, dynamic>.from(e)) : null;
    // Sem token ou sem servidor, não há como entrar: abre sem vídeo.
    final valida = entrada != null && entrada.token.isNotEmpty && entrada.wss.isNotEmpty;
    return ObservacaoPedido(
      aoVivo: j['ao_vivo'] == true && valida,
      entrada: valida ? entrada : null,
      pedido: PedidoPortao.fromJson(Map<String, dynamic>.from(j['pedido'] as Map)),
    );
  }
}

class PedidoPortaoErro implements Exception {
  final int? status;
  final String? motivo;
  const PedidoPortaoErro({this.status, this.motivo});

  @override
  String toString() => 'PedidoPortaoErro($status, $motivo)';
}

/// Resultado de "atender"/"ligar": os dados de entrada ou, na recusa (409),
/// o motivo da API (`ja_atendida`, `encerrada`, `portaria_indisponivel`).
typedef ResultadoEntrada = ({DadosEntrada? dados, String? motivo});

/// Rotas do interfone pelo app (morador). Nunca lança: sem rede ou com erro,
/// devolve null/false e quem chama mostra a mensagem dele.
class InterfoneApi {
  InterfoneApi._();

  /// O módulo está ligado para este morador (condomínio contratou e ativou).
  static Future<bool> disponivel() async {
    final j = await _getJson('/interfone/disponivel');
    return j is Map && j['ativo'] == true;
  }

  /// O mesmo GET com as unidades do usuário (API de 30/11; antes, lista vazia).
  static Future<({bool ativo, List<UnidadeInterfone> unidades})> disponivelComUnidades() async {
    final j = await _getJson('/interfone/disponivel');
    if (j is! Map) return (ativo: false, unidades: const <UnidadeInterfone>[]);
    final lista = j['unidades'] is List ? j['unidades'] as List : const [];
    final unidades = <UnidadeInterfone>[
      for (final u in lista)
        if (u is Map && _int(u['id_apartamento']) != null)
          UnidadeInterfone(
            idApartamento: _int(u['id_apartamento'])!,
            idCondominio: _int(u['id_condominio']) ?? 0,
            bloco: '${u['bloco'] ?? ''}',
            apto: '${u['apto'] ?? ''}',
          ),
    ];
    return (ativo: j['ativo'] == true, unidades: unidades);
  }

  static Future<EstadoChamada?> estado(int id) async {
    final j = await _getJson('/interfone/chamadas/$id');
    if (j is! Map) return null;
    return EstadoChamada.fromJson(Map<String, dynamic>.from(j));
  }

  /// Pede para entrar na chamada. Null quando outro aparelho já atendeu, a
  /// chamada acabou ou deu erro.
  static Future<DadosEntrada?> atender(int id) async => (await atenderComMotivo(id)).dados;

  static Future<ResultadoEntrada> atenderComMotivo(int id) =>
      _entrada('/interfone/chamadas/$id/atender', {'interfone_versao': kInterfoneVersaoApp});

  /// Estado atual do pedido do portão. Lança [PedidoPortaoErro] se falhar.
  static Future<PedidoPortao> pedido(int id) async {
    try {
      final r = await ApiClient.get(ApiConfig.buildUri('/interfone/pedidos/$id'));
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        return PedidoPortao.fromJson(Map<String, dynamic>.from(j));
      }
      throw PedidoPortaoErro(status: r.statusCode, motivo: _motivo(j));
    } on PedidoPortaoErro {
      rethrow;
    } catch (e) {
      logDebug('[Interfone] pedido: ${e.runtimeType}');
      throw const PedidoPortaoErro();
    }
  }

  /// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): abre a tela ao vivo do pedido. Com a IA na linha
  /// vem a entrada de observador (o app entra mudo); sem ela, só o pedido. Lança [PedidoPortaoErro].
  static Future<ObservacaoPedido> observarPedido(int id) async {
    try {
      final r = await ApiClient.post(ApiConfig.buildUri('/interfone/pedidos/$id/observar'));
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map && j['pedido'] is Map) {
        return ObservacaoPedido.fromJson(Map<String, dynamic>.from(j));
      }
      throw PedidoPortaoErro(status: r.statusCode, motivo: _motivo(j));
    } on PedidoPortaoErro {
      rethrow;
    } catch (e) {
      logDebug('[Interfone] observar pedido: ${e.runtimeType}');
      throw const PedidoPortaoErro();
    }
  }

  /// 14/12: o morador que assiste toma a conversa (a IA sai). 409 `pedido_assumido`, `ia_saiu` ou
  /// `nao_observando`.
  static Future<PedidoPortao> assumirPedido(int id) async {
    try {
      final r = await ApiClient.post(ApiConfig.buildUri('/interfone/pedidos/$id/assumir'));
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        return PedidoPortao.fromJson(Map<String, dynamic>.from(j));
      }
      throw PedidoPortaoErro(status: r.statusCode, motivo: _motivo(j));
    } on PedidoPortaoErro {
      rethrow;
    } catch (e) {
      logDebug('[Interfone] assumir pedido: ${e.runtimeType}');
      throw const PedidoPortaoErro();
    }
  }

  /// Responde o pedido: [decisao] `autorizar` ou `negar`; [mensagem] (até 120)
  /// vai ao visitante. Lança [PedidoPortaoErro] (409 traz o motivo).
  static Future<PedidoPortao> responderPedido(int id, String decisao, {String? mensagem}) async {
    try {
      final texto = mensagem?.trim();
      final r = await ApiClient.post(
        ApiConfig.buildUri('/interfone/pedidos/$id/responder'),
        body: jsonEncode({
          'decisao': decisao,
          if (texto != null && texto.isNotEmpty) 'mensagem': texto,
        }),
      );
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        return PedidoPortao.fromJson(Map<String, dynamic>.from(j));
      }
      throw PedidoPortaoErro(status: r.statusCode, motivo: _motivo(j));
    } on PedidoPortaoErro {
      rethrow;
    } catch (e) {
      logDebug('[Interfone] responder pedido: ${e.runtimeType}');
      throw const PedidoPortaoErro();
    }
  }

  static Future<bool> recusar(int id) async {
    try {
      final r = await ApiClient.post(ApiConfig.buildUri('/interfone/chamadas/$id/recusar'));
      return r.statusCode >= 200 && r.statusCode < 300;
    } catch (e) {
      logDebug('[Interfone] recusar: ${e.runtimeType}');
      return false;
    }
  }

  static Future<({bool ok, String? motivo})> abrir(int id) async {
    try {
      final r = await ApiClient.post(ApiConfig.buildUri('/interfone/chamadas/$id/abrir'));
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        final ok = j['ok'] == true;
        return (ok: ok, motivo: ok ? null : _textoOuNull(j['motivo']));
      }
      return (ok: false, motivo: _motivo(j) ?? mensagemCurtaDaApi(r.body));
    } catch (e) {
      logDebug('[Interfone] abrir: ${e.runtimeType}');
      return (ok: false, motivo: 'sem conexão');
    }
  }

  /// Cadastra o visitante que a IA ouviu (com o [nome] conferido pelo
  /// morador) e abre o portão. Nunca lança.
  ///
  /// [validade]: `hoje`, `semana` ou `sempre`. [tipo] `entrega`: só abre o
  /// portão, sem cadastrar ninguém (o nome pode ir vazio). [usarVisitaVigente]:
  /// o cadastro achado já tem visita valendo — a API a reaproveita (nem visita
  /// nem PIN novos).
  static Future<ResultadoCadastroEAbrir> cadastrarEAbrir(
    int id, {
    required String nome,
    required bool usarCpfOuvido,
    required bool consentimentoRosto,
    String? cpfMascarado,
    String? validade,
    String? tipo,
    String? motivo,
    bool usarVisitaVigente = false,
  }) async {
    try {
      final r = await ApiClient.post(
        ApiConfig.buildUri('/interfone/app/chamadas/$id/cadastrar-e-abrir'),
        body: jsonEncode({
          'nome': nome.trim(),
          'usar_cpf_ouvido': usarCpfOuvido,
          'consentimento_rosto': consentimentoRosto,
          // O CPF que o morador viu: a API só usa o ouvido se ainda for ele.
          if (cpfMascarado != null) 'cpf_mascarado': cpfMascarado,
          if (validade != null) 'validade': validade,
          if (tipo != null) 'tipo': tipo,
          if (motivo != null) 'motivo': motivo,
          if (usarVisitaVigente) 'usar_visita_vigente': true,
        }),
      );
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        return ResultadoCadastroEAbrir.fromJson(Map<String, dynamic>.from(j));
      }
      return ResultadoCadastroEAbrir(ok: false, aberto: false, motivo: _motivo(j) ?? mensagemCurtaDaApi(r.body));
    } catch (e) {
      logDebug('[Interfone] cadastrar e abrir: ${e.runtimeType}');
      return const ResultadoCadastroEAbrir(ok: false, aberto: false, motivo: 'sem conexão');
    }
  }

  /// "Tirar foto agora": a API tira a foto do rosto do visitante já (só o
  /// morador que atendeu). Nunca lança.
  static Future<ResultadoTirarFoto> tirarFoto(int id) async {
    try {
      final r = await ApiClient.post(ApiConfig.buildUri('/interfone/app/chamadas/$id/tirar-foto'));
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        final ok = j['ok'] == true;
        return ResultadoTirarFoto(ok: ok, motivo: ok ? null : _textoOuNull(j['motivo']));
      }
      return ResultadoTirarFoto(ok: false, motivo: _motivo(j));
    } catch (e) {
      logDebug('[Interfone] tirar foto: ${e.runtimeType}');
      return const ResultadoTirarFoto(ok: false, motivo: 'sem conexão');
    }
  }

  static Future<DadosEntrada?> ligarPortaria(int idApartamento) async =>
      (await ligarPortariaComMotivo(idApartamento)).dados;

  static Future<ResultadoEntrada> ligarPortariaComMotivo(int idApartamento) =>
      _entrada('/interfone/ligar-portaria', {'id_apartamento': idApartamento});

  /// Últimas chamadas da unidade (30 dias, 50 itens). Null em erro.
  static Future<List<ItemHistoricoInterfone>?> historico(int idApartamento) async {
    final j = await _getJson('/interfone/historico', {'id_apartamento': '$idApartamento'});
    if (j is! List) return null;
    return j
        .whereType<Map>()
        .map((m) => ItemHistoricoInterfone.fromJson(Map<String, dynamic>.from(m)))
        .toList();
  }

  /// Detalhe de uma chamada da unidade. Null em erro (404 fora da unidade,
  /// API antiga sem a rota).
  static Future<ItemHistoricoInterfone?> detalhe(int idChamada, int idApartamento) async {
    final j = await _getJson('/interfone/chamadas/$idChamada/detalhe', {'id_apartamento': '$idApartamento'});
    if (j is! Map) return null;
    return ItemHistoricoInterfone.fromJson(Map<String, dynamic>.from(j));
  }

  /// Topo ao vivo (faciais, portaria, pendentes, não atendidas). Null em erro
  /// ou com a API antiga: a tela esconde o topo.
  static Future<PainelInterfone?> painel(int idApartamento) async {
    final j = await _getJson('/interfone/painel', {'id_apartamento': '$idApartamento'});
    if (j is! Map) return null;
    return PainelInterfone.fromJson(Map<String, dynamic>.from(j));
  }

  /// Zera o selo de não atendidas. Nunca lança.
  static Future<bool> marcarVisto(int idApartamento) async {
    try {
      final r = await ApiClient.post(
        ApiConfig.buildUri('/interfone/historico/visto', {'id_apartamento': '$idApartamento'}),
      );
      return r.statusCode >= 200 && r.statusCode < 300;
    } catch (e) {
      logDebug('[Interfone] visto: ${e.runtimeType}');
      return false;
    }
  }

  /// Morador liga para o facial do condomínio (`unidade_facial`). 409 traz o
  /// motivo (`facial_offline`, `em_andamento`...).
  static Future<ResultadoEntrada> ligarPortaoComMotivo(int idApartamento, int idFacial) =>
      // R-versao (01/12): a versão do interfone do aparelho — no "Ver portão" quem atende é quem liga (não há
      // "atender"), e a API só liga a escuta da IA para o app que a mostra.
      _entrada('/interfone/ligar-portao', {'id_apartamento': idApartamento, 'id_facial': idFacial, 'interfone_versao': kInterfoneVersaoApp});

  /// "Receber chamadas do portão". Null quando não deu para ler.
  static Future<bool?> preferencia() async {
    final j = await _getJson('/interfone/preferencia');
    if (j is! Map || j['receber'] is! bool) return null;
    return j['receber'] as bool;
  }

  static Future<bool> definirPreferencia(bool receber) async {
    try {
      final r = await ApiClient.put(
        ApiConfig.buildUri('/interfone/preferencia'),
        body: jsonEncode({'receber': receber}),
      );
      return r.statusCode >= 200 && r.statusCode < 300;
    } catch (e) {
      logDebug('[Interfone] preferencia: ${e.runtimeType}');
      return false;
    }
  }

  static Future<ResultadoEntrada> _entrada(String caminho, Map<String, dynamic>? corpo) async {
    try {
      final r = await ApiClient.post(
        ApiConfig.buildUri(caminho),
        body: corpo == null ? null : jsonEncode(corpo),
      );
      final j = _decodificar(r.body);
      if (r.statusCode >= 200 && r.statusCode < 300 && j is Map) {
        return (dados: DadosEntrada.fromJson(Map<String, dynamic>.from(j)), motivo: null);
      }
      return (dados: null, motivo: _motivo(j) ?? (r.statusCode == 409 ? 'ja_atendida' : null));
    } catch (e) {
      logDebug('[Interfone] $caminho: ${e.runtimeType}');
      return (dados: null, motivo: null);
    }
  }

  static Future<Object?> _getJson(String caminho, [Map<String, String>? params]) async {
    try {
      final r = await ApiClient.get(ApiConfig.buildUri(caminho, params));
      if (r.statusCode < 200 || r.statusCode >= 300) return null;
      return _decodificar(r.body);
    } catch (e) {
      logDebug('[Interfone] $caminho: ${e.runtimeType}');
      return null;
    }
  }
}

Object? _decodificar(String body) {
  try {
    return jsonDecode(body);
  } catch (_) {
    return null;
  }
}

/// `motivo` no corpo do 409. O Nest põe o objeto da exceção em `message`
/// quando ela é lançada com objeto; aceita as duas formas.
String? _motivo(Object? j) {
  if (j is! Map) return null;
  final direto = _textoOuNull(j['motivo']);
  if (direto != null) return direto;
  final m = j['message'];
  if (m is Map) return _textoOuNull(m['motivo']);
  return null;
}

int? _int(Object? v) => v is int ? v : int.tryParse('${v ?? ''}');

/// `true`/`1`/`"true"`/`"1"` e `false`/`0`/`"false"`/`"0"` (o push manda
/// texto); qualquer outra coisa é null (campo ausente).
bool? _boolOuNull(Object? v) {
  if (v is bool) return v;
  switch ('${v ?? ''}'.trim().toLowerCase()) {
    case 'true':
    case '1':
      return true;
    case 'false':
    case '0':
      return false;
    default:
      return null;
  }
}

String? _textoOuNull(Object? v) {
  if (v == null) return null;
  final t = '$v'.trim();
  return t.isEmpty ? null : t;
}

/// Unidade do usuário com o interfone ligado (GET /interfone/disponivel).
class UnidadeInterfone {
  final int idApartamento;
  final int idCondominio;
  final String bloco;
  final String apto;

  const UnidadeInterfone({required this.idApartamento, required this.idCondominio, required this.bloco, required this.apto});
}
