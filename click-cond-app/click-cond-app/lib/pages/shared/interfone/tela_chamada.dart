import 'dart:async';
import 'dart:math' as math;

import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/services/interfone/interfone_chamadas.dart';
import 'package:click/services/interfone/sip_voz.dart';
import 'package:click/pages/shared/interfone/controles_chamada.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_theme.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/log.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_callkit_incoming/entities/entities.dart';
import 'package:flutter_callkit_incoming/flutter_callkit_incoming.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';
import 'package:share_plus/share_plus.dart';

/// Texto da recusa do "atender"/"ligar" (409) para a tela.
String mensagemDaRecusa(String? motivo) {
  switch (motivo) {
    case 'ja_atendida':
      return 'Já atendida em outro aparelho';
    case 'encerrada':
      return 'A chamada já terminou';
    case 'portaria_indisponivel':
      return 'Portaria indisponível agora';
    case 'em_andamento':
      return 'Você já tem uma ligação em andamento.';
    case 'indisponivel':
      return 'Interfone indisponível no momento.';
    case 'modulo_desligado':
      return 'O interfone não está ligado neste condomínio.';
    case 'facial_offline':
      return 'O portão está desconectado agora.';
    default:
      return 'Não foi possível entrar na chamada';
  }
}

/// Texto da recusa do "abrir portão" (`{ok: false, motivo}` da API ou erro
/// HTTP). Motivo desconhecido nunca aparece cru: vira a mensagem genérica.
String mensagemDoAbrir(String? motivo) {
  switch (motivo) {
    case 'chamada_nao_encontrada':
    case 'chamada_expirada':
      return 'A chamada já terminou.';
    case 'chamada_nao_atendida':
      return 'A chamada não está mais em conversa.';
    case 'atendida_por_outro':
      return 'Outra pessoa atendeu esta chamada.';
    case 'sem_portao':
      return 'Esta chamada não tem portão para abrir.';
    case 'indisponivel':
      return 'Abertura do portão indisponível agora.';
    case 'aguarde':
      return 'Aguarde alguns segundos para abrir de novo.';
    case 'modulo_desligado':
      return 'O interfone não está ligado neste condomínio.';
    case 'sem conexão':
      return 'Sem conexão. Tente de novo.';
    default:
      return 'Não foi possível abrir o portão.';
  }
}

/// Texto da recusa do "abrir e cadastrar" (visitante ouvido pela IA). Os
/// motivos da chamada são os mesmos do abrir; desconhecido vira genérico.
String mensagemDoCadastro(String? motivo) {
  switch (motivo) {
    // R-cpf3 (30/11): nunca diz "bloqueado" ao morador.
    case 'pessoa_bloqueada':
    case 'nao_permitido':
      return 'Não é possível liberar esta pessoa pelo app.';
    case 'nome_obrigatorio':
      return 'Informe o nome do visitante.';
    case 'cadastro_em_andamento':
      return 'Cadastro em andamento. Aguarde alguns segundos.';
    case 'cadastro_indisponivel':
      return 'Cadastro indisponível agora. Deslize de novo para só abrir o portão.';
    case 'chamada_nao_encontrada':
    case 'chamada_expirada':
    case 'chamada_nao_atendida':
    case 'atendida_por_outro':
    case 'sem_portao':
    case 'aguarde':
    case 'modulo_desligado':
    case 'sem conexão':
      return mensagemDoAbrir(motivo);
    default:
      return 'Não foi possível cadastrar o visitante.';
  }
}

Future<bool> _pedirMicrofonePadrao() async {
  try {
    return (await Permission.microphone.request()).isGranted;
  } catch (e) {
    logDebug('[Interfone] permissão do microfone: ${e.runtimeType}');
    return false;
  }
}

Future<void> _sincronizarMudoPadrao(String uuid, bool mudo) => FlutterCallkitIncoming.muteCall(uuid, isMuted: mudo);

Future<RTCVideoRenderer?> _criarVideoPadrao() async {
  final r = RTCVideoRenderer();
  await r.initialize();
  return r;
}

Future<SessaoVoz> _conectarPadrao(DadosEntrada d, RTCVideoRenderer? video) => SipVoz.entrar(d, video: video);

/// Compartilhamento do sistema (WhatsApp, SMS…) com o texto do PIN.
Future<void> _compartilharPadrao(String texto) async {
  await SharePlus.instance.share(ShareParams(text: texto));
}

/// Nome do facial para o morador. Cadastrado só com o modelo ou o IP do aparelho
/// ("INTELBRAS SS 3530 MF FACE W (.175)"), vira "Portão"; um nome de gente
/// ("Entrada social") fica como está.
String nomeDoPortao(String nome) {
  final n = nome.trim();
  final tecnico = RegExp(
    r'intelbras|hikvision|dahua|control ?id|\bmf face\b|\(\.?\d{1,3}\)|\b\d{1,3}(\.\d{1,3}){3}\b',
    caseSensitive: false,
  );
  return n.isEmpty || tecnico.hasMatch(n) ? 'Portão' : n;
}

String _nomeDoCondominioPadrao() => Singleton.instance.condominio_nome;

/// Tela da chamada do interfone (Prestare Dark): vídeo do facial na largura
/// toda (~60% da altura) com o selo AO VIVO + tempo, o ajuste do vídeo e o
/// portão/unidade por cima; embaixo, os botões redondos Mudo, Alto-falante e
/// Encerrar e, só na chamada do facial, o deslizar para abrir o portão.
///
/// Sem [jaConectado] (chamada que tocou no aparelho), pede para atender; com
/// ele (morador ligando para a portaria), entra direto.
class TelaChamada extends StatefulWidget {
  final int id;
  final DadosEntrada? jaConectado;

  /// Enquanto o estado não chega da API.
  final String? tipoInicial;
  final String? tituloInicial;
  final String? unidadeInicial;

  /// Quem está no portão e por quê (portaria virtual), se o push trouxer.
  final String? visitanteInicial;
  final String? motivoInicial;

  // Dependências trocadas no teste.
  final ConectorVoz conectar;
  final Future<bool> Function() pedirMicrofone;
  final Future<RTCVideoRenderer?> Function() criarVideo;
  final Future<void> Function(String uuid) encerrarTelaNativa;
  final Future<void> Function(String uuid) marcarConectada;

  /// Avisa a tela nativa (CallKit) do Mudo tocado no app.
  final Future<void> Function(String uuid, bool mudo) sincronizarMudo;

  /// Cache da sessão pronto (o app pode ter aberto agora, pela chamada).
  final Future<void> Function() prepararSessao;

  /// Quanto a tela espera com a mensagem final antes de fechar.
  final Duration esperaAoFechar;

  /// De quanto em quanto tempo a chamada do facial em conversa relê o estado
  /// (escuta da IA e visitante ouvido).
  final Duration intervaloEstado;

  /// Fecha a tela. Desenhada acima do Navigator ([PainelChamada]), é quem a
  /// tirou de lá; sem ele, a tela é uma rota e sai com `maybePop`.
  final VoidCallback? aoFechar;

  /// "Enviar PIN": abre o compartilhamento do sistema com o texto.
  final Future<void> Function(String texto) compartilhar;

  /// Nome do condomínio para a mensagem do PIN.
  final String Function() nomeDoCondominio;

  const TelaChamada({
    super.key,
    required this.id,
    this.jaConectado,
    this.tipoInicial,
    this.tituloInicial,
    this.unidadeInicial,
    this.visitanteInicial,
    this.motivoInicial,
    this.conectar = _conectarPadrao,
    this.pedirMicrofone = _pedirMicrofonePadrao,
    this.criarVideo = _criarVideoPadrao,
    this.encerrarTelaNativa = FlutterCallkitIncoming.endCall,
    this.marcarConectada = FlutterCallkitIncoming.setCallConnected,
    this.sincronizarMudo = _sincronizarMudoPadrao,
    this.prepararSessao = ensureStorageReady,
    this.esperaAoFechar = const Duration(seconds: 2),
    this.intervaloEstado = const Duration(seconds: 3),
    this.aoFechar,
    this.compartilhar = _compartilharPadrao,
    this.nomeDoCondominio = _nomeDoCondominioPadrao,
  });

  @override
  State<TelaChamada> createState() => TelaChamadaState();
}

@visibleForTesting
class TelaChamadaState extends State<TelaChamada> {
  EstadoChamada? _estado;
  SessaoVoz? _sessao;
  RTCVideoRenderer? _video;
  StreamSubscription<String>? _escuta;
  Timer? _relogio;
  DateTime? _conectadaEm;
  Duration _duracao = Duration.zero;

  /// `conectando`, `em_chamada` ou `encerrada`.
  String _fase = 'conectando';
  String? _mensagem;
  bool _mudo = false;
  bool _altoFalante = false;
  bool _abrindo = false;
  bool _portaoAberto = false;

  /// Releitura do estado durante a conversa (só chamada do facial).
  Timer? _consultaEstado;
  bool _consultando = false;

  /// Visitante ouvido pela IA: nome conferido pelo morador e consentimento.
  final TextEditingController _nomeVisitante = TextEditingController();
  bool _nomeEditado = false;
  bool _consentimentoRosto = false;

  /// `hoje` (padrão), `semana` ou `sempre`.
  String _validade = 'hoje';

  /// Texto do "Enviar PIN" depois do cadastro com PIN (null: sem botão).
  String? _textoDoPin;

  /// Resumo do cadastro com PIN ("Visitante cadastrado · PIN … · vale …"):
  /// com ele, a chamada que termina deixa a tela no resumo em vez de fechar.
  String? _resumoDoPin;
  bool _noResumo = false;
  bool _nativaEncerrada = false;

  /// O morador tocou "Não é entrega": nesta chamada a sugestão é visita.
  bool _naoEhEntrega = false;

  /// R-entrega: o morador respondeu "Sim, esperava" — só então o deslizar abre
  /// para a entrega.
  bool _esperavaEntrega = false;

  /// Já cadastrou nesta chamada, ou a API disse que o cadastro não está
  /// disponível: o deslizar volta a só abrir.
  bool _cadastrado = false;
  bool _cadastroIndisponivel = false;

  /// O morador tocou "Só abrir, sem cadastrar": nesta chamada o deslizar só abre.
  bool _soAbrir = false;

  /// A API recusou liberar a pessoa (`nao_permitido`, ou `pessoa_bloqueada` da
  /// API antiga): não oferece o "Só abrir, sem cadastrar".
  bool _bloqueadoPelaApi = false;

  /// Leituras seguidas, em conversa, sem escuta: com 2, a consulta para.
  int _leiturasSemEscuta = 0;

  /// Vídeo preenchendo a área (cover) ou a imagem inteira (contain).
  bool _preencher = true;
  bool _saindo = false;
  bool _desmontada = false;

  /// O "atender" deu certo: a API guardou a chamada para este aparelho por
  /// 15 s. Saindo antes de a conversa começar, a tela devolve (recusar).
  bool _reservada = false;
  bool _devolvida = false;

  String get _uuid => uuidDaChamada(widget.id);
  String get _tipo => _estado?.tipo ?? widget.tipoInicial ?? '';
  bool get _ehDoFacial => _tipo == 'facial_unidade';
  bool get _ligandoParaPortaria => _tipo == 'unidade_portaria';

  /// O morador ligou para o facial do condomínio ("Ver portão"): vídeo do
  /// facial e abrir portão; desde 01/12 também a escuta da IA e o cadastro
  /// rápido do visitante (a API só liga a escuta para quem ligou, no
  /// condomínio da portaria virtual).
  bool get _ligandoParaPortao => _tipo == 'unidade_facial';

  /// Chamada com o vídeo do facial (tocou do portão ou o morador ligou).
  bool get _comVideoDoFacial => _ehDoFacial || _ligandoParaPortao;

  /// Chamada em que a IA pode ouvir quem está no portão (selo, consulta do
  /// estado e cadastro do visitante ouvido): o facial que tocou na unidade ou
  /// o "Ver portão".
  bool get _comEscuta => _ehDoFacial || _ligandoParaPortao;

  /// Chamada só de voz (portaria <-> unidade): sem vídeo do facial, o layout
  /// põe o bloco do destino no meio e os botões na base da tela.
  bool get _semVideo => _tipo.isNotEmpty && !_comVideoDoFacial;

  @override
  void initState() {
    super.initState();
    InterfoneChamadas.registrarTela(
      widget.id,
      () {
        if (!_saindo) _encerrarAgora();
      },
      aoMudo: (m) => _aplicarMudo(m, avisarSistema: false),
    );
    _iniciada = true;
    unawaited(_iniciar());
  }

  /// O initState terminou (setState dentro dele não vale).
  bool _iniciada = false;

  Future<void> _iniciar() async {
    try {
      await widget.prepararSessao().timeout(const Duration(seconds: 5));
    } catch (_) {}
    unawaited(_carregarEstado());

    if (!await widget.pedirMicrofone()) {
      // Sem microfone não há conversa: recusa, e a chamada segue para os
      // outros moradores ou para a portaria.
      if (widget.jaConectado == null) unawaited(InterfoneApi.recusar(widget.id));
      _terminar('Sem acesso ao microfone. Libere o microfone do Prestare nas configurações do celular.');
      return;
    }
    if (_desmontada) return;

    var dados = widget.jaConectado;
    if (dados == null) {
      final r = await InterfoneApi.atenderComMotivo(widget.id);
      dados = r.dados;
      if (dados == null) {
        _terminar(mensagemDaRecusa(r.motivo));
        return;
      }
      _reservada = true;
    }
    if (_desmontada) {
      _devolverReserva();
      return;
    }
    // Ligação para o facial: vídeo sendrecv de verdade (o VTO só manda vídeo
    // assim). Aparelho sem codificador H.264 cai para só áudio (SipVoz).
    // Bancada 30/11 (iPhone x emulador): com o facial primeiro na ponte, o vídeo só vem com a oferta normal
    // (recvonly), igual à chamada que o facial faz ao app; o sendrecv deixava o vídeo preto no iPhone.

    try {
      _video = await widget.criarVideo();
    } catch (e) {
      logDebug('[Interfone] vídeo: ${e.runtimeType}');
    }
    if (_desmontada) {
      unawaited(_video?.dispose());
      return;
    }

    final SessaoVoz sessao;
    try {
      sessao = await widget.conectar(dados, _video);
    } catch (e) {
      logDebug('[Interfone] conectar: ${e.runtimeType}');
      _terminar('Não foi possível conectar a chamada');
      return;
    }
    if (_desmontada) {
      sessao.encerrar();
      return;
    }
    _sessao = sessao;
    // Mudo tocado enquanto conectava (no app ou no CallKit) vale já.
    if (_mudo) sessao.mudo(true);
    sessao.temVideo.addListener(_aoMudarVideo);
    _escuta = sessao.estado.listen(_aoMudarFase);
    _aoMudarFase(sessao.estadoAtual);
  }

  Future<void> _carregarEstado() async {
    final e = await InterfoneApi.estado(widget.id);
    if (!mounted || e == null) return;
    setState(() {
      _estado = e;
      // O que o morador digitou nunca é trocado pela sugestão. Com cadastro
      // achado pelo CPF, vale o nome do cadastro.
      final nome = e.sugestao?.nomeSugerido;
      if (nome != null && !_nomeEditado && _nomeVisitante.text != nome) _nomeVisitante.text = nome;
    });
    if (e.escuta == 'encerrada' || e.estado == 'encerrada') _pararConsulta();
    // Sem escuta nesta chamada (fora do escopo da IA): não fica consultando à toa.
    if (_consultaEstado != null && _fase == 'em_chamada') {
      _leiturasSemEscuta = e.escuta == null ? _leiturasSemEscuta + 1 : 0;
      // A escuta leva alguns segundos para montar (snoop + Transcribe): ~20 s de folga.
      if (_leiturasSemEscuta >= 7) _pararConsulta();
    }
  }

  /// Em conversa, a chamada do facial relê o estado a cada [intervaloEstado]
  /// (a IA vai ouvindo o nome e o CPF). Uma consulta por vez.
  void _iniciarConsulta() {
    _consultaEstado?.cancel();
    _consultaEstado = Timer.periodic(widget.intervaloEstado, (_) {
      if (!mounted || _saindo || (_tipo.isNotEmpty && !_comEscuta)) {
        _pararConsulta();
        return;
      }
      if (_consultando) return;
      _consultando = true;
      unawaited(_carregarEstado().whenComplete(() => _consultando = false));
    });
  }

  void _pararConsulta() {
    _consultaEstado?.cancel();
    _consultaEstado = null;
  }

  void _aoMudarVideo() {
    if (mounted) setState(() {});
  }

  void _aoMudarFase(String fase) {
    if (!mounted || fase == _fase) return;
    if (fase == 'em_chamada') {
      _conectadaEm = DateTime.now();
      _relogio?.cancel();
      _relogio = Timer.periodic(const Duration(seconds: 1), (_) {
        final inicio = _conectadaEm;
        if (!mounted || inicio == null) return;
        setState(() => _duracao = DateTime.now().difference(inicio));
      });
      unawaited(widget.marcarConectada(_uuid).catchError((Object _) {}));
      setState(() => _fase = fase);
      // Tipo ainda desconhecido (estado não chegou): consulta e decide depois.
      if (_comEscuta || _tipo.isEmpty) _iniciarConsulta();
      // Chamada com vídeo: o morador olha a tela, então o som sai no
      // alto-falante (ele pode desligar).
      if (_comVideoDoFacial && !_altoFalante) _alternarAltoFalante();
    } else if (fase == 'encerrada') {
      final semConversa = _conectadaEm == null;
      _terminar(semConversa && _ligandoParaPortaria
          ? 'A portaria não atendeu'
          : semConversa && _ligandoParaPortao
              ? 'O portão não atendeu'
              : (semConversa ? 'Não foi possível conectar a chamada' : 'Chamada encerrada'));
    } else {
      setState(() => _fase = fase);
    }
  }

  /// Saiu sem conversar depois de atender (Encerrar em "Conectando…", a
  /// central não respondeu): avisa a API para liberar a reserva de 15 s.
  void _devolverReserva() {
    if (!_reservada || _devolvida || _conectadaEm != null) return;
    _devolvida = true;
    unawaited(InterfoneApi.recusar(widget.id));
  }

  /// Mostra a mensagem final e fecha a tela (ou, com PIN, fica no resumo).
  void _terminar(String mensagem) {
    if (_saindo) return;
    _saindo = true;
    _devolverReserva();
    _relogio?.cancel();
    _pararConsulta();
    _sessao?.encerrar();
    if (!mounted) return;
    if (_resumoDoPin != null) {
      _mostrarResumo();
      return;
    }
    setState(() {
      _fase = 'encerrada';
      _mensagem = mensagem;
      _portaoAberto = false;
    });
    Future<void>.delayed(widget.esperaAoFechar, _fechar);
  }

  /// A ligação acabou depois de um cadastro com PIN: a tela não fecha
  /// sozinha; fica o resumo com "Enviar PIN" e "Fechar".
  void _mostrarResumo() {
    _relogio?.cancel();
    _pararConsulta();
    if (!_nativaEncerrada) {
      _nativaEncerrada = true;
      // Antes do endCall: o ENDED que ele gera não volta para esta tela.
      InterfoneChamadas.telaFechada(widget.id);
      unawaited(widget.encerrarTelaNativa(_uuid).catchError((Object _) {}));
    }
    if (!mounted) return;
    FocusManager.instance.primaryFocus?.unfocus();
    // Voltar do Android no resumo = "Fechar" (a tela por cima do app não é
    // rota: o observador do app consome o voltar e chama este fechar).
    ChamadaNaTela.registrarVoltar(widget.id, _fechar);
    setState(() {
      _fase = 'encerrada';
      _noResumo = true;
    });
  }

  void _fechar() {
    if (!mounted) return;
    final aoFechar = widget.aoFechar;
    if (aoFechar != null) {
      aoFechar();
    } else {
      Navigator.of(context).maybePop();
    }
  }

  void _encerrarAgora() {
    if (_noResumo) return;
    _saindo = true;
    _pararConsulta();
    _devolverReserva();
    _sessao?.encerrar();
    if (_resumoDoPin != null) {
      _mostrarResumo();
      return;
    }
    _fechar();
  }

  Future<void> _abrirPortao() async {
    if (_abrindo) return;
    setState(() {
      _abrindo = true;
      _mensagem = null;
      _portaoAberto = false;
    });
    final r = await InterfoneApi.abrir(widget.id);
    if (!mounted) return;
    setState(() {
      _abrindo = false;
      _portaoAberto = r.ok;
      _mensagem = r.ok ? 'Portão aberto' : mensagemDoAbrir(r.motivo);
    });
  }

  /// Há o que a IA ouviu para usar no deslizar (visitante com nome, ou
  /// entrega), e ainda não foi usado nem recusado nesta chamada.
  bool get _sugestaoAtiva {
    final s = _estado?.sugestao;
    if (!_comEscuta || _cadastrado || _cadastroIndisponivel || _soAbrir || s == null) return false;
    return s.ehEntrega || s.nomeSugerido != null;
  }

  /// Entrega ouvida e o morador não disse "Não é entrega".
  bool get _ehEntrega => _estado?.sugestao?.ehEntrega == true && !_naoEhEntrega;

  /// Com o visitante ouvido pela IA na tela, o deslizar abre e cadastra.
  bool get _modoCadastro => _sugestaoAtiva && !_ehEntrega;

  /// Com a entrega ouvida pela IA, o deslizar abre para a entrega (sem cadastro).
  bool get _modoEntrega => _sugestaoAtiva && _ehEntrega;

  /// "Só abrir, sem cadastrar": com o visitante ouvido na tela, menos quando
  /// a API recusou liberar a pessoa.
  bool get _ofereceSoAbrir => _modoCadastro && !_bloqueadoPelaApi;

  void _escolherSoAbrir() {
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _soAbrir = true;
      _mensagem = null;
    });
  }

  /// Recusas do cadastro que NÃO tiram o cadastro da chamada: as demais
  /// (inclusive rede, 500 e motivo novo) fazem o próximo deslizar só abrir.
  static const _recusasQueMantemOCadastro = {'pessoa_bloqueada', 'nao_permitido', 'nome_obrigatorio', 'cadastro_em_andamento'};

  void _aoDeslizar() {
    if (_modoEntrega) {
      _abrirParaEntrega();
    } else if (_modoCadastro) {
      _cadastrarEAbrir();
    } else {
      _abrirPortao();
    }
  }

  /// Entrega: abre pelo caminho do cadastro com `tipo: entrega` (a API não
  /// cadastra ninguém e registra "Entrega · empresa").
  Future<void> _abrirParaEntrega() async {
    if (_abrindo) return;
    final sugestao = _estado?.sugestao;
    if (sugestao == null) return;
    setState(() {
      _abrindo = true;
      _mensagem = null;
      _portaoAberto = false;
      _textoDoPin = null;
    });
    final r = await InterfoneApi.cadastrarEAbrir(
      widget.id,
      nome: sugestao.nome ?? '',
      usarCpfOuvido: false,
      consentimentoRosto: false,
      tipo: 'entrega',
      motivo: sugestao.motivo,
    );
    if (!mounted) return;
    if (r.ok) _pararConsulta();
    final empresa = (sugestao.empresa ?? '').trim();
    setState(() {
      _abrindo = false;
      _portaoAberto = r.aberto;
      if (r.ok) _cadastrado = true;
      if (!r.ok && r.motivo != 'cadastro_em_andamento') _cadastroIndisponivel = true;
      if (r.ok) {
        _mensagem = r.aberto
            ? 'Portão aberto para a entrega${empresa.isEmpty ? '' : ' · $empresa'}'
            : 'O portão não abriu para a entrega: ${mensagemDoAbrir(r.motivoAbrir)}';
      } else if (r.motivo == 'cadastro_em_andamento') {
        _mensagem = mensagemDoCadastro(r.motivo);
      } else {
        _mensagem = '${mensagemDoAbrir(r.motivo)} Deslize de novo para só abrir o portão.';
      }
    });
  }

  void _enviarPin() {
    final texto = _textoDoPin;
    if (texto == null) return;
    unawaited(widget.compartilhar(texto).catchError((Object e) {
      logDebug('[Interfone] compartilhar PIN: ${e.runtimeType}');
    }));
  }

  /// O "Enviar PIN" (e o resumo que segura a tela) só vale para quem sai sem
  /// rosto, com validade de mais de um dia (semana ou sempre) e visita nova
  /// ou estendida neste deslizar — não para a visita vigente que só foi usada.
  static bool ofereceOPin({
    required ResultadoCadastroEAbrir r,
    required String validade,
    required bool cadastroTemRosto,
    required bool visitaVigente,
  }) =>
      r.ok &&
      r.pin != null &&
      !visitaVigente &&
      (validade == 'semana' || validade == 'sempre') &&
      !cadastroTemRosto &&
      !r.temRosto;

  Future<void> _cadastrarEAbrir() async {
    if (_abrindo) return;
    final sugestao = _estado?.sugestao;
    if (sugestao == null) return;
    // Cadastro achado pelo CPF: vai o nome dele (o bloco nem mostra o campo).
    final nomeDoCadastro = nomeDoCadastroAchado(sugestao);
    final vigente = visitaVigenteDoCadastro(sugestao) != null;
    final nome = nomeDoCadastro ?? _nomeVisitante.text.trim();
    FocusManager.instance.primaryFocus?.unfocus();
    if (nome.isEmpty) {
      setState(() {
        _portaoAberto = false;
        _mensagem = mensagemDoCadastro('nome_obrigatorio');
      });
      return;
    }
    setState(() {
      _abrindo = true;
      _mensagem = null;
      _portaoAberto = false;
      _textoDoPin = null;
    });
    final validade = _validade;
    final r = await InterfoneApi.cadastrarEAbrir(
      widget.id,
      nome: nome,
      usarCpfOuvido: sugestao.temCpf,
      // Rosto já cadastrado: nada de rosto vai de novo. Sem o rosto em mãos
      // (a API ainda procura ou desistiu), também não.
      consentimentoRosto: !cadastroJaTemRosto(sugestao) && sugestao.podeConsentirRosto && _consentimentoRosto,
      cpfMascarado: sugestao.temCpf ? sugestao.cpfMascarado : null,
      // Visita que já vale: a API a usa como está (sem validade nova).
      validade: vigente ? null : validade,
      tipo: 'visita',
      motivo: sugestao.motivo,
      usarVisitaVigente: vigente,
    );
    if (!mounted) return;
    if (r.ok) _pararConsulta();
    final pin = r.pin;
    final comPin = ofereceOPin(
      r: r,
      validade: validade,
      cadastroTemRosto: cadastroJaTemRosto(sugestao),
      visitaVigente: vigente,
    );
    setState(() {
      _abrindo = false;
      _portaoAberto = r.aberto;
      if (r.ok) _cadastrado = true;
      if (comPin && pin != null) {
        _textoDoPin = textoDoPin(
          // O condomínio da chamada (o morador pode ter unidade em mais de um);
          // API antiga sem o campo: o selecionado no app.
          condominio: _estado?.condominio ?? widget.nomeDoCondominio(),
          pin: pin,
          validade: validade,
          validadeAte: r.validadeAte,
          semData: r.validadeSemFim,
          instrucao: r.instrucaoPin,
        );
        final vale = textoDaValidade(validade: validade, validadeAte: r.validadeAte, semData: r.validadeSemFim);
        _resumoDoPin = 'Visitante ${nomeDoCadastro == null ? 'cadastrado' : 'liberado'} · PIN $pin · vale $vale';
      }
      if (!r.ok && (r.motivo == 'pessoa_bloqueada' || r.motivo == 'nao_permitido')) _bloqueadoPelaApi = true;
      if (!r.ok && !_recusasQueMantemOCadastro.contains(r.motivo)) _cadastroIndisponivel = true;
      _mensagem = _textoDoCadastro(
        r,
        nome,
        pin: comPin ? pin : null,
        jaCadastrado: nomeDoCadastro != null,
        // A visita vigente foi usada como estava (a API confirma).
        visitaUsada: vigente && r.reaproveitada,
      );
    });
  }

  /// "Portão aberto · Érica cadastrado(a)" (visitante novo), "… liberado(a)"
  /// (cadastro achado) ou só "Portão aberto · Érica" (visita vigente usada);
  /// com [pin] (só quando o "Enviar PIN" aparece), "· PIN …" no fim.
  String _textoDoCadastro(
    ResultadoCadastroEAbrir r,
    String nome, {
    String? pin,
    bool jaCadastrado = false,
    bool visitaUsada = false,
  }) {
    if (r.ok) {
      final quem = visitaUsada ? nome : '$nome ${jaCadastrado ? 'liberado(a)' : 'cadastrado(a)'}';
      final base = r.aberto
          ? 'Portão aberto · $quem${pin == null ? '' : ' · PIN $pin'}'
          : '$quem, mas o portão não abriu: ${mensagemDoAbrir(r.motivoAbrir)}';
      return [
        base,
        if (r.cpfDescartado) 'Cadastrado só com o nome (o CPF ouvido expirou)',
        if (r.rostoSemFoto) 'Cadastrado sem rosto: não foi possível tirar a foto',
      ].join('\n');
    }
    if (r.aberto) return 'Portão aberto · ${mensagemDoCadastro(r.motivo)}';
    if (r.motivo == 'cadastro_indisponivel' || _recusasQueMantemOCadastro.contains(r.motivo)) {
      return mensagemDoCadastro(r.motivo);
    }
    return 'Não foi possível cadastrar o visitante. Deslize de novo para só abrir o portão.';
  }

  void _alternarMudo() => _aplicarMudo(!_mudo, avisarSistema: true);

  void _aplicarMudo(bool mudo, {required bool avisarSistema}) {
    _mudo = mudo;
    if (mounted && _iniciada) setState(() {});
    _sessao?.mudo(mudo);
    if (avisarSistema) unawaited(widget.sincronizarMudo(_uuid, mudo).catchError((Object _) {}));
  }

  void _alternarAltoFalante() {
    setState(() => _altoFalante = !_altoFalante);
    unawaited(_sessao?.altoFalante(_altoFalante));
  }

  @override
  void dispose() {
    _desmontada = true;
    ChamadaNaTela.esquecerVoltar(widget.id);
    _devolverReserva();
    _relogio?.cancel();
    _pararConsulta();
    _nomeVisitante.dispose();
    unawaited(_escuta?.cancel());
    _sessao?.temVideo.removeListener(_aoMudarVideo);
    _sessao?.encerrar();
    final v = _video;
    if (v != null) {
      v.srcObject = null;
      unawaited(v.dispose().catchError((Object _) {}));
    }
    // Antes do endCall: o ENDED que ele gera não volta para esta tela.
    if (!_nativaEncerrada) {
      InterfoneChamadas.telaFechada(widget.id);
      unawaited(widget.encerrarTelaNativa(_uuid).catchError((Object _) {}));
    }
    super.dispose();
  }

  String get _titulo {
    final portao = _estado?.portao ?? widget.tituloInicial ?? '';
    if (_ligandoParaPortaria) return 'Portaria';
    if (_tipo == 'portaria_unidade') return 'Portaria';
    return portao.isEmpty ? 'Interfone' : nomeDoPortao(portao);
  }

  String get _rotuloFase {
    switch (_fase) {
      case 'em_chamada':
        final m = _duracao.inMinutes.toString().padLeft(2, '0');
        final s = (_duracao.inSeconds % 60).toString().padLeft(2, '0');
        return '$m:$s';
      case 'encerrada':
        return 'Encerrada';
      default:
        return _ligandoParaPortaria
            ? 'Chamando a portaria…'
            : (_ligandoParaPortao ? 'Chamando o portão…' : 'Conectando…');
    }
  }

  AppSignal get _sinalDaFase {
    switch (_fase) {
      case 'em_chamada':
        return AppSignal.ok;
      case 'encerrada':
        return AppSignal.danger;
      default:
        return AppSignal.warn;
    }
  }

  /// Nome e motivo de quem está no portão (portaria virtual): do estado ou,
  /// enquanto ele não chega, do push.
  String? get _visitanteNome => _estado?.visitanteNome ?? widget.visitanteInicial;
  String? get _visitanteMotivo => _estado?.visitanteNome != null ? _estado?.visitanteMotivo : widget.motivoInicial;

  @override
  Widget build(BuildContext context) {
    // Tela de ligação: sempre escura (Prestare Dark), mesmo com o app no tema
    // claro — o vídeo é o centro e nada de fundo branco em volta.
    return Theme(
      data: AppTheme.dark(),
      // Hora e bateria claras: o topo da tela é o vídeo ou o fundo escuro.
      child: AnnotatedRegion<SystemUiOverlayStyle>(
        value: SystemUiOverlayStyle.light,
        child: Builder(builder: _construir),
      ),
    );
  }

  Widget _construir(BuildContext context) {
    if (_noResumo) return _construirResumo(context);
    final emChamada = _fase == 'em_chamada';
    final encerrada = _fase == 'encerrada';
    final visitante = textoDoVisitante(_visitanteNome, _visitanteMotivo);
    final escuta = _comEscuta ? _estado?.escuta : null;
    final sugestao = _sugestaoAtiva ? _estado?.sugestao : null;
    final entrega = sugestao != null && _modoEntrega;
    final nomeDoCadastro = sugestao == null || entrega ? null : nomeDoCadastroAchado(sugestao);
    final liberar = nomeDoCadastro == null ? null : primeiroNome(nomeDoCadastro);
    if (_semVideo) return _construirSemVideo(context, encerrada: encerrada, visitante: visitante);
    return PopScope(
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) _sessao?.encerrar();
      },
      child: Scaffold(
        backgroundColor: AppColors.bg(context),
        body: LayoutBuilder(
          builder: (context, limites) => SingleChildScrollView(
            child: _VideoEControles(
              alturaTela: limites.maxHeight,
              minimoVideo: (limites.maxHeight * (sugestao == null ? 0.6 : 0.4)).clamp(160.0, 900.0),
              children: [
                // Vídeo na largura toda e em todo o espaço que os botões deixam
                // livre, no mínimo ~60% da altura (~40% com o visitante
                // ouvido pela IA, para o bloco caber). Altura própria: em tela
                // baixa (ou fonte grande) o resto rola e o Encerrar nunca fica
                // fora do alcance.
                SizedBox(
                  key: const Key('interfone-video'),
                  child: _areaDoVideo(context, escuta: escuta),
                ),
                SafeArea(
                  top: false,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(AppSpacing.xl, AppSpacing.lg, AppSpacing.xl, AppSpacing.xl),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (sugestao == null && visitante != null) ...[
                          FaixaVisitante(nome: _visitanteNome!, motivo: _visitanteMotivo),
                          AppSpacing.gapXl,
                        ],
                        _linhaDeBotoes(encerrada),
                        // Visitante ouvido pela IA logo acima do deslizar que o
                        // cadastra; os botões da ligação ficam no alto, ao alcance.
                        if (sugestao != null) ...[
                          AppSpacing.gapXl,
                          if (entrega)
                            BlocoEntregaOuvida(
                              sugestao: sugestao,
                              esperavaConfirmado: _esperavaEntrega,
                              aoConfirmarEsperava: emChamada && !_abrindo
                                  ? () => setState(() {
                                        _esperavaEntrega = true;
                                        _mensagem = null;
                                      })
                                  : null,
                              aoNaoEhEntrega: emChamada && !_abrindo
                                  ? () => setState(() {
                                        _naoEhEntrega = true;
                                        _mensagem = null;
                                      })
                                  : null,
                            )
                          else
                            BlocoVisitanteOuvido(
                              sugestao: sugestao,
                              nome: _nomeVisitante,
                              aoEditarNome: () => _nomeEditado = true,
                              consentimentoRosto: _consentimentoRosto,
                              aoMudarConsentimento: (v) => setState(() => _consentimentoRosto = v),
                              validade: _validade,
                              aoMudarValidade: (v) => setState(() => _validade = v),
                              habilitado: !encerrada && !_abrindo,
                              aoTirarFoto: emChamada ? () => InterfoneApi.tirarFoto(widget.id) : null,
                              aoAcharRosto: () => unawaited(_carregarEstado()),
                            ),
                        ],
                        if (_comVideoDoFacial) ...[
                          AppSpacing.gapXl,
                          DeslizarParaAbrir(
                            // R-entrega: o deslizar de entrega só depois do "Sim, esperava".
                            habilitado: emChamada && (!entrega || _esperavaEntrega),
                            carregando: _abrindo,
                            // Visita que já vale: o deslizar só abre (a API usa a visita).
                            cadastrar: sugestao != null && !entrega && visitaVigenteDoCadastro(sugestao) == null,
                            entrega: entrega,
                            liberar: liberar,
                            aoConfirmar: _aoDeslizar,
                          ),
                          if (sugestao != null && !entrega && _ofereceSoAbrir)
                            Align(
                              child: TextButton(
                                key: const Key('interfone-so-abrir'),
                                onPressed: emChamada && !_abrindo ? _escolherSoAbrir : null,
                                child: const Text('Só abrir, sem cadastrar'),
                              ),
                            ),
                        ],
                        if (_mensagem != null) ...[
                          AppSpacing.gapLg,
                          _linhaDaMensagem(context),
                        ],
                        if (_textoDoPin != null && !encerrada) ...[
                          AppSpacing.gapMd,
                          AppButton(
                            key: const Key('interfone-enviar-pin'),
                            label: 'Enviar PIN',
                            icon: PhosphorIcons.shareNetwork,
                            variant: AppButtonVariant.secondary,
                            onPressed: _enviarPin,
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// Mudo / Alto-falante / Encerrar (iguais com e sem vídeo).
  Widget _linhaDeBotoes(bool encerrada) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: BotaoRedondoChamada(
            key: const Key('interfone-mudo'),
            rotulo: 'Mudo',
            icone: _mudo ? PhosphorIcons.microphoneSlash : PhosphorIcons.microphone,
            alternavel: true,
            ligado: _mudo,
            aoTocar: encerrada ? null : _alternarMudo,
          ),
        ),
        Expanded(
          child: BotaoRedondoChamada(
            key: const Key('interfone-alto-falante'),
            rotulo: 'Alto-falante',
            icone: _altoFalante ? PhosphorIcons.speakerHigh : PhosphorIcons.speakerLow,
            alternavel: true,
            ligado: _altoFalante,
            aoTocar: encerrada ? null : _alternarAltoFalante,
          ),
        ),
        Expanded(
          child: BotaoRedondoChamada(
            key: const Key('interfone-encerrar'),
            rotulo: 'Encerrar',
            icone: PhosphorIcons.phoneDisconnect,
            perigo: true,
            aoTocar: _encerrarAgora,
          ),
        ),
      ],
    );
  }

  /// Layout da chamada sem vídeo: selo no topo, bloco centralizado (ícone,
  /// destino, unidade e estado) e os botões fixos na base, sem vazio morto.
  Widget _construirSemVideo(BuildContext context, {required bool encerrada, required String? visitante}) {
    final unidade = _estado?.unidade ?? widget.unidadeInicial ?? '';
    final estado = switch (_fase) {
      'em_chamada' => _rotuloFase,
      'encerrada' => 'Encerrada',
      _ => _ligandoParaPortaria ? 'Chamando…' : 'Conectando…',
    };
    return PopScope(
      onPopInvokedWithResult: (didPop, _) {
        if (didPop) _sessao?.encerrar();
      },
      child: Scaffold(
        backgroundColor: AppColors.bg(context),
        body: SafeArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.all(AppSpacing.md),
                child: Align(alignment: Alignment.centerLeft, child: _seloDaFase(context)),
              ),
              Expanded(
                child: LayoutBuilder(
                  builder: (context, limites) => SingleChildScrollView(
                    child: ConstrainedBox(
                      constraints: BoxConstraints(minHeight: limites.maxHeight),
                      child: Center(
                        key: const Key('interfone-bloco-central'),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.xl),
                          child: Column(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Container(
                                width: 96,
                                height: 96,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: AppColors.darkBg100,
                                  border: Border.all(color: AppColors.textTertiary(context).withValues(alpha: 0.3)),
                                ),
                                child: Icon(
                                  _ligandoParaPortaria ? PhosphorIcons.phoneOutgoing : PhosphorIcons.phone,
                                  size: 44,
                                  color: AppColors.textTertiary(context),
                                ),
                              ),
                              AppSpacing.gapXl,
                              Text(
                                _titulo.toUpperCase(),
                                textAlign: TextAlign.center,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: AppTypography.title(context).copyWith(color: Colors.white),
                              ),
                              if (unidade.isNotEmpty) ...[
                                AppSpacing.gapXs,
                                Text(
                                  unidade,
                                  textAlign: TextAlign.center,
                                  style: AppTypography.bodySecondary(context).copyWith(color: const Color(0xFFE0E0E0)),
                                ),
                              ],
                              AppSpacing.gapLg,
                              Text(
                                estado,
                                key: const Key('interfone-estado'),
                                textAlign: TextAlign.center,
                                style: AppTypography.numeral(context).copyWith(color: Colors.white, fontSize: 18),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(AppSpacing.xl),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (visitante != null) ...[
                      FaixaVisitante(nome: _visitanteNome!, motivo: _visitanteMotivo),
                      AppSpacing.gapXl,
                    ],
                    if (_mensagem != null) ...[
                      _linhaDaMensagem(context),
                      AppSpacing.gapLg,
                    ],
                    _linhaDeBotoes(encerrada),
                    if (_textoDoPin != null && !encerrada) ...[
                      AppSpacing.gapMd,
                      AppButton(
                        key: const Key('interfone-enviar-pin'),
                        label: 'Enviar PIN',
                        icon: PhosphorIcons.shareNetwork,
                        variant: AppButtonVariant.secondary,
                        onPressed: _enviarPin,
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Depois da ligação com cadastro e PIN: só o resumo, "Enviar PIN" e
  /// "Fechar" (sem vídeo nem controles da chamada).
  Widget _construirResumo(BuildContext context) {
    return PopScope(
      child: Scaffold(
        backgroundColor: AppColors.bg(context),
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(AppSpacing.xl),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Icon(PhosphorIcons.checkCircle, size: 48, color: AppColors.signalOk(context)),
                  AppSpacing.gapLg,
                  Semantics(
                    liveRegion: true,
                    child: Text(
                      _resumoDoPin ?? '',
                      key: const Key('interfone-resumo'),
                      textAlign: TextAlign.center,
                      style: AppTypography.strong(context),
                    ),
                  ),
                  AppSpacing.gapSm,
                  Text(
                    'Chamada encerrada',
                    textAlign: TextAlign.center,
                    style: AppTypography.bodySecondary(context),
                  ),
                  AppSpacing.gapXl,
                  AppButton(
                    key: const Key('interfone-enviar-pin'),
                    label: 'Enviar PIN',
                    icon: PhosphorIcons.shareNetwork,
                    onPressed: _enviarPin,
                  ),
                  AppSpacing.gapMd,
                  AppButton(
                    key: const Key('interfone-fechar'),
                    label: 'Fechar',
                    variant: AppButtonVariant.secondary,
                    onPressed: _fechar,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// Mensagem da tela: "✓ Portão aberto" em verde, ou o motivo (abrir
  /// recusado, chamada encerrada).
  Widget _linhaDaMensagem(BuildContext context) {
    final aberto = _portaoAberto;
    return Semantics(
      liveRegion: true,
      child: Row(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          if (aberto) ...[
            Icon(PhosphorIcons.checkCircle, size: 20, color: AppColors.signalOk(context)),
            AppSpacing.gapSm,
          ],
          Flexible(
            child: Text(
              _mensagem!,
              key: const Key('interfone-mensagem'),
              textAlign: TextAlign.center,
              style: AppTypography.strong(context).copyWith(color: aberto ? AppColors.signalOk(context) : null),
            ),
          ),
        ],
      ),
    );
  }

  Widget _areaDoVideo(BuildContext context, {String? escuta}) {
    final v = _video;
    final comVideo = v != null && (_sessao?.temVideo.value ?? false);
    final foto = _estado?.fotoUrl;
    final unidade = _estado?.unidade ?? widget.unidadeInicial ?? '';
    Widget conteudo;
    if (comVideo) {
      conteudo = RTCVideoView(v, objectFit: ajusteDoVideo(preencher: _preencher));
    } else if (foto != null) {
      conteudo = Image.network(
        foto,
        fit: _preencher ? BoxFit.cover : BoxFit.contain,
        errorBuilder: (_, __, ___) => _semImagem(context),
      );
    } else {
      conteudo = _semImagem(context);
    }
    return ColoredBox(
      color: AppColors.darkBg100,
      child: Stack(
        fit: StackFit.expand,
        children: [
          ClipRect(child: conteudo),
          // Escurece de leve o alto, para o selo e a barra de status se lerem.
          const Align(
            alignment: Alignment.topCenter,
            child: SizedBox(
              height: 120,
              width: double.infinity,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [Color(0x80000000), Color(0x00000000)],
                  ),
                ),
              ),
            ),
          ),
          // Rodapé: a imagem se dissolve no fundo da tela (sem corte seco), com
          // o portão, a unidade e a escuta da IA.
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: DecoratedBox(
              decoration: BoxDecoration(
                gradient: LinearGradient(
                  begin: Alignment.topCenter,
                  end: Alignment.bottomCenter,
                  stops: const [0, 0.55, 1],
                  colors: [
                    AppColors.bg(context).withValues(alpha: 0),
                    AppColors.bg(context).withValues(alpha: 0.72),
                    AppColors.bg(context),
                  ],
                ),
              ),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(AppSpacing.xl, 72, AppSpacing.xl, AppSpacing.sm),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      _titulo.toUpperCase(),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: AppTypography.title(context).copyWith(color: Colors.white),
                    ),
                    if (unidade.isNotEmpty || escuta != null) ...[
                      AppSpacing.gapXs,
                      // Wrap: com fonte grande a escuta desce para a linha de baixo.
                      Wrap(
                        spacing: AppSpacing.md,
                        runSpacing: AppSpacing.xs,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          if (unidade.isNotEmpty)
                            Text(
                              unidade,
                              style: AppTypography.bodySecondary(context).copyWith(color: const Color(0xFFE0E0E0)),
                            ),
                          if (escuta != null) SeloEscuta(estado: escuta),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
          // Topo: selo da fase (AO VIVO + tempo) e o ajuste do vídeo, abaixo
          // da barra de status.
          Positioned(
            left: 0,
            right: 0,
            top: 0,
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.all(AppSpacing.md),
                child: Row(
                  children: [
                    _seloDaFase(context),
                    const Spacer(),
                    if (_comVideoDoFacial) _botaoAjuste(context),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _seloDaFase(BuildContext context) {
    final aoVivo = _fase == 'em_chamada';
    final estilo = AppTypography.label(context).copyWith(color: Colors.white);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md, vertical: AppSpacing.sm),
      color: const Color(0x99000000),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 8,
            height: 8,
            decoration: BoxDecoration(shape: BoxShape.circle, color: AppDot.colorOf(context, _sinalDaFase)),
          ),
          AppSpacing.gapSm,
          if (aoVivo) ...[
            Text(_comVideoDoFacial ? 'AO VIVO' : 'EM CHAMADA', style: estilo),
            AppSpacing.gapSm,
            Text(_rotuloFase, style: AppTypography.numeral(context).copyWith(color: Colors.white, fontSize: 13)),
          ] else
            Text(_rotuloFase.toUpperCase(), style: estilo),
        ],
      ),
    );
  }

  Widget _botaoAjuste(BuildContext context) {
    final rotulo = _preencher ? 'Mostrar a imagem inteira' : 'Preencher a tela';
    return Semantics(
      button: true,
      label: rotulo,
      onTap: _alternarAjuste,
      child: ExcludeSemantics(
        child: Material(
          color: const Color(0x99000000),
          child: InkWell(
            key: const Key('interfone-ajuste-video'),
            onTap: _alternarAjuste,
            child: SizedBox(
              width: 48,
              height: 48,
              child: Icon(
                _preencher ? PhosphorIcons.arrowsOut : PhosphorIcons.arrowsIn,
                size: 22,
                color: Colors.white,
              ),
            ),
          ),
        ),
      ),
    );
  }

  void _alternarAjuste() => setState(() => _preencher = !_preencher);

  Widget _semImagem(BuildContext context) {
    final cor = AppColors.textTertiary(context);
    if (!_comVideoDoFacial) {
      return Center(
        child: Icon(
          _ligandoParaPortaria ? PhosphorIcons.phoneOutgoing : PhosphorIcons.phone,
          size: 48,
          color: cor,
        ),
      );
    }
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(PhosphorIcons.videoCamera, size: 40, color: cor),
          AppSpacing.gapSm,
          Text(
            _fase == 'encerrada' ? 'Sem vídeo' : 'Conectando vídeo…',
            style: AppTypography.bodySecondary(context),
          ),
        ],
      ),
    );
  }
}

/// O vídeo em cima e os controles embaixo: o vídeo ocupa o que os controles
/// deixam livre na tela, e nunca menos que [minimoVideo] (aí a tela rola).
///
/// Calculado num passo só: quando um aviso aparece, o vídeo cede na mesma hora
/// e nenhum botão sai do alcance no meio do caminho.
class _VideoEControles extends MultiChildRenderObjectWidget {
  const _VideoEControles({required this.alturaTela, required this.minimoVideo, required super.children});
  final double alturaTela;
  final double minimoVideo;

  @override
  RenderObject createRenderObject(BuildContext context) => _CaixaVideoEControles(alturaTela, minimoVideo);

  @override
  void updateRenderObject(BuildContext context, _CaixaVideoEControles caixa) => caixa
    ..alturaTela = alturaTela
    ..minimoVideo = minimoVideo
    ..markNeedsLayout();
}

class _PosicaoVideoEControles extends ContainerBoxParentData<RenderBox> {}

class _CaixaVideoEControles extends RenderBox
    with
        ContainerRenderObjectMixin<RenderBox, _PosicaoVideoEControles>,
        RenderBoxContainerDefaultsMixin<RenderBox, _PosicaoVideoEControles> {
  _CaixaVideoEControles(this.alturaTela, this.minimoVideo);
  double alturaTela;
  double minimoVideo;

  @override
  void setupParentData(RenderBox child) {
    if (child.parentData is! _PosicaoVideoEControles) child.parentData = _PosicaoVideoEControles();
  }

  @override
  void performLayout() {
    final largura = constraints.maxWidth;
    final video = firstChild!, controles = lastChild!;
    controles.layout(BoxConstraints.tightFor(width: largura), parentUsesSize: true);
    final alturaVideo = math.max(minimoVideo, alturaTela - controles.size.height);
    video.layout(BoxConstraints.tightFor(width: largura, height: alturaVideo));
    (controles.parentData! as _PosicaoVideoEControles).offset = Offset(0, alturaVideo);
    size = constraints.constrain(Size(largura, alturaVideo + controles.size.height));
  }

  @override
  void paint(PaintingContext context, Offset offset) => defaultPaint(context, offset);

  @override
  bool hitTestChildren(BoxHitTestResult result, {required Offset position}) =>
      defaultHitTestChildren(result, position: position);
}

/// Como o vídeo do facial ocupa a área: preencher (sem faixas pretas, corta
/// as bordas) ou a imagem inteira.
RTCVideoViewObjectFit ajusteDoVideo({required bool preencher}) => preencher
    ? RTCVideoViewObjectFit.RTCVideoViewObjectFitCover
    : RTCVideoViewObjectFit.RTCVideoViewObjectFitContain;

/// Chamada que a tela mostra: o id e o que já se sabe dela (do push ou da
/// ligação para a portaria) enquanto o estado não chega da API.
class PedidoChamada {
  final int id;
  final DadosEntrada? jaConectado;
  final String? tipo;
  final String? portao;
  final String? unidade;
  final String? visitante;
  final String? motivo;

  const PedidoChamada({
    required this.id,
    this.jaConectado,
    this.tipo,
    this.portao,
    this.unidade,
    this.visitante,
    this.motivo,
  });
}

/// A chamada em curso, desenhada ACIMA do Navigator ([PainelChamada] no
/// `MaterialApp.builder`). Assim a navegação de entrada do app aberto pelo
/// Atender (HomePage com `pushReplacement`, lista de condomínios com `push`)
/// não troca nem esconde a tela da chamada.
class ChamadaNaTela {
  ChamadaNaTela._();

  static final ValueNotifier<PedidoChamada?> atual = ValueNotifier<PedidoChamada?>(null);

  static bool get ativa => atual.value != null;

  /// Mostra a chamada. A mesma chamada de novo não abre outra tela.
  static void mostrar(PedidoChamada p) {
    if (atual.value?.id == p.id) return;
    // Teclado aberto embaixo não fica por cima da chamada; o foco volta
    // para quem o tinha quando ela sair.
    final foco = FocusManager.instance.primaryFocus;
    if (atual.value == null) _focoAnterior = foco;
    foco?.unfocus();
    atual.value = p;
  }

  /// Tira a chamada [id] da tela (se ainda for ela).
  static void fechar(int id) {
    if (atual.value?.id != id) return;
    atual.value = null;
    final anterior = _focoAnterior;
    _focoAnterior = null;
    // Só devolve se o campo ainda existe na árvore.
    if (anterior != null && anterior.context?.mounted == true && anterior.canRequestFocus) {
      anterior.requestFocus();
    }
  }

  static FocusNode? _focoAnterior;

  /// Voltar do Android com a chamada na tela: não mexe na navegação de baixo.
  /// No resumo do cadastro com PIN (a ligação já acabou), o voltar é o
  /// "Fechar" da tela ([registrarVoltar]).
  static bool consumirVoltar() {
    final voltar = _voltar;
    if (voltar != null) {
      voltar.$2();
      return true;
    }
    return ativa;
  }

  /// A tela da chamada [id] no resumo: o voltar do Android a fecha.
  static void registrarVoltar(int id, VoidCallback fechar) => _voltar = (id, fechar);

  /// A tela da chamada [id] saiu: o voltar não a chama mais.
  static void esquecerVoltar(int id) {
    if (_voltar?.$1 == id) _voltar = null;
  }

  static (int, VoidCallback)? _voltar;

  @visibleForTesting
  static void redefinirParaTeste() {
    _focoAnterior = null;
    _voltar = null;
    atual.value = null;
  }
}

/// Hospeda a [TelaChamada] por cima do app inteiro.
class PainelChamada extends StatelessWidget {
  final Widget? child;

  /// Monta a tela da chamada (trocado no teste).
  final Widget Function(PedidoChamada p, VoidCallback fechar) construir;

  const PainelChamada({super.key, required this.child, this.construir = _construirPadrao});

  static Widget _construirPadrao(PedidoChamada p, VoidCallback fechar) => TelaChamada(
        id: p.id,
        jaConectado: p.jaConectado,
        tipoInicial: p.tipo,
        tituloInicial: p.portao,
        unidadeInicial: p.unidade,
        visitanteInicial: p.visitante,
        motivoInicial: p.motivo,
        aoFechar: fechar,
      );

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<PedidoChamada?>(
      valueListenable: ChamadaNaTela.atual,
      builder: (context, p, _) {
        final naTela = p != null;
        return Stack(
          fit: StackFit.expand,
          children: [
            // Sempre o mesmo widget na mesma posição: o Navigator não é
            // recriado quando a chamada entra ou sai. Com a chamada na tela,
            // o app de baixo some do leitor de tela e para as animações.
            ExcludeSemantics(
              excluding: naTela,
              child: TickerMode(enabled: !naTela, child: child ?? const SizedBox.shrink()),
            ),
            if (p != null)
              Positioned.fill(
                child: FocusScope(
                  autofocus: true,
                  // Overlay próprio (fora do Navigator não há um). O
                  // Overlay.wrap cria a entrada uma vez e a descarta no dispose.
                  child: Overlay.wrap(
                    key: ValueKey<int>(p.id),
                    child: construir(p, () => ChamadaNaTela.fechar(p.id)),
                  ),
                ),
              ),
          ],
        );
      },
    );
  }
}

String? _textoDoExtra(Map<String, dynamic> extra, String chave) {
  final v = '${extra[chave] ?? ''}'.trim();
  return v.isEmpty ? null : v;
}

/// Abre a tela da chamada (Atender na tela de ligação) com o que veio no push
/// (tipo, portão, unidade). Não depende do Navigator: ver [ChamadaNaTela].
Future<void> abrirTelaDaChamada(int id, Map<String, dynamic> extra) async {
  ChamadaNaTela.mostrar(PedidoChamada(
    id: id,
    tipo: _textoDoExtra(extra, 'tipo'),
    portao: _textoDoExtra(extra, 'portao'),
    unidade: _textoDoExtra(extra, 'unidade'),
    visitante: _textoDoExtra(extra, 'visitante_nome'),
    motivo: _textoDoExtra(extra, 'visitante_motivo'),
  ));
}

/// "Ligar para a portaria": pede o microfone, pede a ligação à API e abre a
/// tela já conectando. Sem porteiro com o console aberto, avisa sem ligar.
///
/// Toque duplo (ou um botão em outra tela) enquanto uma ligação está sendo
/// pedida, ou com uma chamada já na tela, não faz nada.
Future<void> ligarParaPortaria(
  BuildContext context,
  int idApartamento, {
  String? unidade,
  @visibleForTesting Future<bool> Function() pedirMicrofone = _pedirMicrofonePadrao,
}) async {
  if (_pedindoLigacao || ChamadaNaTela.ativa) return;
  _pedindoLigacao = true;
  try {
    await _ligarParaPortaria(context, idApartamento, unidade: unidade, pedirMicrofone: pedirMicrofone);
  } finally {
    _pedindoLigacao = false;
  }
}

bool _pedindoLigacao = false;

Future<void> _ligarParaPortaria(
  BuildContext context,
  int idApartamento, {
  String? unidade,
  required Future<bool> Function() pedirMicrofone,
}) async {
  final messenger = ScaffoldMessenger.maybeOf(context);
  void avisar(String texto) => messenger?.showSnackBar(SnackBar(content: Text(texto)));

  if (!await pedirMicrofone()) {
    avisar('Sem acesso ao microfone. Libere o microfone do Prestare nas configurações do celular.');
    return;
  }
  final r = await InterfoneApi.ligarPortariaComMotivo(idApartamento);
  final dados = r.dados;
  if (dados == null) {
    avisar(r.motivo == null ? 'Não foi possível ligar para a portaria' : mensagemDaRecusa(r.motivo));
    return;
  }
  // Ligação de saída no CallKit (iPhone): é ele que liga o áudio da conversa
  // (o WebRTC usa áudio manual, ver AppDelegate). No Android segura o serviço
  // de chamada em primeiro plano.
  try {
    await FlutterCallkitIncoming.startCall(CallKitParams(
      id: uuidDaChamada(dados.id),
      nameCaller: 'Portaria',
      appName: 'Prestare',
      handle: unidade ?? '',
      type: 0,
      extra: {'id': '${dados.id}', 'tipo': 'unidade_portaria'},
      ios: const IOSParams(handleType: 'generic', supportsVideo: false, includesCallsInRecents: false, normalHandle: 1),
      callingNotification: const NotificationParams(
        showNotification: true,
        isShowCallback: true,
        subtitle: 'Ligando para a portaria',
        callbackText: 'Encerrar',
      ),
      android: const AndroidParams(isCustomNotification: true, isShowCallID: true),
    ));
  } catch (e) {
    logDebug('[Interfone] startCall: ${e.runtimeType}');
  }
  ChamadaNaTela.mostrar(PedidoChamada(
    id: dados.id,
    jaConectado: dados,
    tipo: 'unidade_portaria',
    portao: 'Portaria',
    unidade: unidade,
  ));
}

/// "Ver portão": o morador liga para o facial do condomínio
/// (`unidade_facial`). Pede o microfone, pede a ligação à API e abre a tela
/// com o vídeo do facial já conectando. Facial desconectado (409
/// `facial_offline`) avisa sem ligar. Mesma trava do [ligarParaPortaria].
Future<void> ligarParaPortao(
  BuildContext context,
  int idApartamento, {
  required int idFacial,
  String? nomeFacial,
  String? unidade,
  @visibleForTesting Future<bool> Function() pedirMicrofone = _pedirMicrofonePadrao,
}) async {
  if (_pedindoLigacao || ChamadaNaTela.ativa) return;
  _pedindoLigacao = true;
  try {
    final messenger = ScaffoldMessenger.maybeOf(context);
    void avisar(String texto) => messenger?.showSnackBar(SnackBar(content: Text(texto)));
    if (!await pedirMicrofone()) {
      avisar('Sem acesso ao microfone. Libere o microfone do Prestare nas configurações do celular.');
      return;
    }
    final r = await InterfoneApi.ligarPortaoComMotivo(idApartamento, idFacial);
    final dados = r.dados;
    if (dados == null) {
      avisar(r.motivo == null ? 'Não foi possível ligar para o portão' : mensagemDaRecusa(r.motivo));
      return;
    }
    final titulo = nomeDoPortao(nomeFacial ?? '');
    try {
      await FlutterCallkitIncoming.startCall(CallKitParams(
        id: uuidDaChamada(dados.id),
        nameCaller: titulo,
        appName: 'Prestare',
        handle: unidade ?? '',
        type: 1,
        extra: {'id': '${dados.id}', 'tipo': 'unidade_facial'},
        ios: const IOSParams(handleType: 'generic', supportsVideo: true, includesCallsInRecents: false, normalHandle: 1),
        callingNotification: const NotificationParams(
          showNotification: true,
          isShowCallback: true,
          subtitle: 'Ligando para o portão',
          callbackText: 'Encerrar',
        ),
        android: const AndroidParams(isCustomNotification: true, isShowCallID: true),
      ));
    } catch (e) {
      logDebug('[Interfone] startCall: ${e.runtimeType}');
    }
    ChamadaNaTela.mostrar(PedidoChamada(
      id: dados.id,
      jaConectado: dados,
      tipo: 'unidade_facial',
      portao: titulo,
      unidade: unidade,
    ));
  } finally {
    _pedindoLigacao = false;
  }
}
