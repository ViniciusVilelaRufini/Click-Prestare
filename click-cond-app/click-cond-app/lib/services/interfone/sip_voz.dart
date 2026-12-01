import 'dart:async';

import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/services/interfone/sdp_central.dart';
import 'package:click/utils/log.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:sip_ua/sip_ua.dart';

/// Estados de uma [SessaoVoz]: `conectando`, `em_chamada`, `encerrada`.
abstract class SessaoVoz {
  /// Estado atual e as mudanças (o último valor também fica em [estadoAtual]).
  Stream<String> get estado;
  String get estadoAtual;

  /// True quando o vídeo do facial chegou ao renderizador.
  ValueListenable<bool> get temVideo;

  void encerrar();
  void mudo(bool ligado);
  Future<void> altoFalante(bool ligado);
}

/// Entra na chamada da central. Trocado no teste da tela.
typedef ConectorVoz = Future<SessaoVoz> Function(DadosEntrada d, RTCVideoRenderer? video);

/// Cliente SIP sobre WSS sem registro: o app só faz uma chamada de saída para
/// `sip:entrar@...` com o token curto no cabeçalho `X-Prestare-Token`. Áudio
/// nos dois sentidos; vídeo só de recebimento (a câmera nunca é ligada).
class SipVoz {
  SipVoz._();

  /// URI do próprio app (fictícia: a central não registra o app; quem
  /// identifica a pessoa é o token).
  static const String uriDoApp = 'sip:app@voz.prestarecondominios.com.br';

  /// Teto para a central atender o INVITE (ICE + socket + 200 OK).
  static const Duration limiteConexao = Duration(seconds: 25);

  static Future<SessaoVoz> entrar(
    DadosEntrada d, {
    required RTCVideoRenderer? video,
    @visibleForTesting SIPUAHelper? helper,
    @visibleForTesting Future<MediaStream> Function(Map<String, dynamic> restricoes)? obterMicrofone,
  }) async {
    final s = _SessaoSip(d, video, helper ?? SIPUAHelper(), obterMicrofone ?? navigator.mediaDevices.getUserMedia);
    await s.iniciar();
    return s;
  }

  /// `ice` do contrato no formato do sip_ua: um mapa por URL (ele só aceita
  /// `urls` em texto).
  @visibleForTesting
  static List<Map<String, String>> iceDoSipUa(List<ServidorIce> ice) => [
        for (final s in ice)
          for (final url in s.urls)
            {
              'urls': url,
              if (s.username != null) 'username': s.username!,
              if (s.credential != null) 'credential': s.credential!,
            },
      ];

  /// Só os TURN por TCP do contrato, no formato do sip_ua (vazio se não houver).
  @visibleForTesting
  static List<Map<String, String>> iceSoTurnTcp(List<ServidorIce> ice) => [
        for (final m in iceDoSipUa(ice))
          if ((m['urls'] ?? '').startsWith('turn:') && (m['urls'] ?? '').contains('transport=tcp')) m,
      ];

  /// Opções da chamada: microfone sim, câmera não, e oferta pedindo para
  /// receber o vídeo do facial.
  ///
  /// A oferta passa por [filtrarSdpParaCentral] (o Asterisk da central recusa
  /// com 400 a oferta cheia do libwebrtc). No sip_ua 1.1.0 o evento `EventSdp`
  /// local é só aviso: o INVITE leva o `getLocalDescription()` lido depois do
  /// ICE, e mudar o evento não muda nada. O ponto que altera o que sai é
  /// `rtcOfferConstraints['offerModifiers']`, que o `_createLocalDescription`
  /// aplica entre o `createOffer` e o `setLocalDescription` (vale só para a
  /// oferta inicial: ele zera a lista depois). A oferta enxuta vira a
  /// descrição local de fato, então o libwebrtc também negocia só esses
  /// codecs. `setCodecPreferences` ficou de fora: o transceiver de vídeo só
  /// de recebimento nasce dentro do `createOffer` (OfferToReceiveVideo), sem
  /// ponto para preferir codecs antes da oferta.
  ///
  /// [videoSendrecv] (ligação do morador para o facial, `unidade_facial`): o
  /// vídeo vai em sendrecv. O transceiver de vídeo nasce recvonly dentro do
  /// `createOffer` (depois do áudio do microfone, então a ordem já é áudio,
  /// vídeo); o modificador o passa para sendrecv e refaz a oferta com a
  /// [conexao] — o mesmo que o console faz dentro do createOffer. Sem a
  /// conexão (ou se falhar), a direção é trocada no SDP ([videoSendrecvNoSdp]).
  @visibleForTesting
  static Map<String, dynamic> opcoesDaChamada({
    bool videoSendrecv = false,
    RTCPeerConnection? Function()? conexao,
  }) {
    final mandatory = <String, dynamic>{
      'OfferToReceiveAudio': true,
      'OfferToReceiveVideo': true,
    };
    Future<RTCSessionDescription> modificar(RTCSessionDescription d) async {
      var oferta = d;
      if (videoSendrecv) {
        oferta = await _comVideoSendrecv(oferta, conexao?.call(), mandatory);
      }
      return _ofertaParaCentral(oferta);
    }

    return <String, dynamic>{
      'mediaConstraints': <String, dynamic>{'audio': true, 'video': false},
      'rtcOfferConstraints': <String, dynamic>{
        'mandatory': mandatory,
        'optional': <dynamic>[],
        // Tipo exato: o sip_ua atribui a uma lista tipada (List<dynamic> quebra).
        'offerModifiers': <Future<RTCSessionDescription> Function(RTCSessionDescription)>[
          videoSendrecv ? modificar : _ofertaParaCentral,
        ],
      },
    };
  }

  static Future<RTCSessionDescription> _comVideoSendrecv(
    RTCSessionDescription d,
    RTCPeerConnection? pc,
    Map<String, dynamic> mandatory,
  ) async {
    // Bancada 30/11: o VTO Dahua só manda vídeo se a perna do app for sendrecv DE VERDADE (a ponte do
    // Asterisk espelha a topologia do app no facial). Trocar só o texto não serve (o libwebrtc recusa a
    // resposta: "Incompatible send direction"). Passa o transceiver para sendrecv e refaz a oferta; se o
    // aparelho não tiver codificador H.264 (ex.: emulador), a oferta refeita perde o H.264 — então volta
    // para recvonly e a chamada segue só com áudio em vez de cair.
    if (pc == null) return d;
    final videos = <RTCRtpTransceiver>[];
    try {
      for (final t in await pc.getTransceivers()) {
        if (t.receiver.track?.kind == 'video') videos.add(t);
      }
      if (videos.isEmpty) return d;
      for (final t in videos) {
        await t.setDirection(TransceiverDirection.SendRecv);
      }
      final refeita = await pc.createOffer(<String, dynamic>{'mandatory': mandatory, 'optional': <dynamic>[]});
      if (_videoTemH264(refeita.sdp ?? '')) return refeita;
      logDebug('[Interfone] sem codificador H.264: portão só com áudio');
      for (final t in videos) {
        await t.setDirection(TransceiverDirection.RecvOnly);
      }
      return await pc.createOffer(<String, dynamic>{'mandatory': mandatory, 'optional': <dynamic>[]});
    } catch (e) {
      logDebug('[Interfone] vídeo sendrecv: ${e.runtimeType}');
      return d;
    }
  }

  /// A seção m=video da oferta (porta ≠ 0) oferece H.264?
  static bool _videoTemH264(String sdp) {
    final i = sdp.indexOf('m=video ');
    if (i < 0 || sdp.startsWith('m=video 0 ', i)) return false;
    final fim = sdp.indexOf('m=', i + 2);
    final secao = fim < 0 ? sdp.substring(i) : sdp.substring(i, fim);
    return secao.toUpperCase().contains('H264/90000');
  }

  static Future<RTCSessionDescription> _ofertaParaCentral(RTCSessionDescription d) async =>
      RTCSessionDescription(filtrarSdpParaCentral(d.sdp ?? ''), d.type);
}

class _SessaoSip implements SipUaHelperListener, SessaoVoz {
  _SessaoSip(this._dados, this._video, this._helper, this._obterMicrofone);

  final DadosEntrada _dados;
  final RTCVideoRenderer? _video;
  final SIPUAHelper _helper;
  final Future<MediaStream> Function(Map<String, dynamic> restricoes) _obterMicrofone;
  final StreamController<String> _estados = StreamController<String>.broadcast();
  final ValueNotifier<bool> _temVideo = ValueNotifier<bool>(false);
  String _estado = 'conectando';
  MediaStream? _local;
  Call? _call;
  bool _ligou = false;
  Timer? _limite;

  @override
  Stream<String> get estado => _estados.stream;

  @override
  String get estadoAtual => _estado;

  @override
  ValueListenable<bool> get temVideo => _temVideo;

  Future<void> iniciar() async {
    _limite = Timer(SipVoz.limiteConexao, () {
      if (_estado == 'conectando') {
        logDebug('[Interfone] central não atendeu a tempo');
        encerrar();
      }
    });
    try {
      // Microfone antes do socket: a permissão já foi pedida pela tela.
      _local = await _obterMicrofone(<String, dynamic>{'audio': true, 'video': false});
    } catch (e) {
      logDebug('[Interfone] microfone: ${e.runtimeType}');
      encerrar();
      return;
    }
    final settings = UaSettings()
      ..webSocketUrl = _dados.wss
      ..transportType = TransportType.WS
      ..uri = SipVoz.uriDoApp
      ..authorizationUser = ''
      ..password = ''
      ..displayName = 'Prestare'
      ..userAgent = 'Prestare App'
      ..register = false
      ..sessionTimers = false
      // Espera os candidatos do TURN antes do INVITE (o padrão de 500 ms
      // perde o relay em rede móvel).
      ..iceGatheringTimeout = 2000;
    // Só o relay por TCP quando o contrato traz TURN em TCP (bancada 01/12): o vídeo do
    // facial chega em pacotes de ~1470 bytes que a central repassa sem reempacotar; viram
    // fragmentos IP que a rede móvel só IPv6 (464XLAT) não entrega, e no iPhone o vídeo
    // ficava preto com o áudio normal. No TCP não há fragmento. Sem TURN em TCP no
    // contrato, segue com todos os candidatos, como antes.
    final turnTcp = SipVoz.iceSoTurnTcp(_dados.ice);
    if (turnTcp.isNotEmpty) {
      settings
        ..iceServers = turnTcp
        ..iceTransportPolicy = IceTransportPolicy.RELAY;
    } else {
      settings.iceServers = SipVoz.iceDoSipUa(_dados.ice);
    }
    _helper.addSipUaHelperListener(this);
    try {
      await _helper.start(settings);
    } catch (e) {
      logDebug('[Interfone] sip start: ${e.runtimeType}');
      encerrar();
    }
  }

  Future<void> _ligar() async {
    if (_ligou || _estado == 'encerrada') return;
    _ligou = true;
    final ok = await _helper.call(
      _dados.sipUri,
      voiceOnly: false,
      mediaStream: _local,
      headers: ['X-Prestare-Token: ${_dados.token}'],
      customOptions: SipVoz.opcoesDaChamada(
        videoSendrecv: _dados.videoSendrecv,
        // O Call chega no CALL_INITIATION, antes de o sip_ua montar a oferta.
        conexao: () => _call?.peerConnection,
      ),
    );
    if (!ok) encerrar();
  }

  void _mudar(String novo) {
    if (_estado == novo || _estado == 'encerrada') return;
    _estado = novo;
    if (!_estados.isClosed) _estados.add(novo);
    if (novo != 'conectando') _limite?.cancel();
  }

  @override
  void transportStateChanged(TransportState state) {
    switch (state.state) {
      case TransportStateEnum.CONNECTED:
        unawaited(_ligar());
      case TransportStateEnum.DISCONNECTED:
        // Sem socket não há chamada (nem antes de ligar, nem durante).
        if (_ligou || _estado == 'conectando') encerrar();
      default:
        break;
    }
  }

  @override
  void callStateChanged(Call call, CallState state) {
    _call = call;
    switch (state.state) {
      case CallStateEnum.STREAM:
        final stream = state.stream;
        if (state.originator == Originator.remote && stream != null) {
          final v = _video;
          if (v != null && stream.getVideoTracks().isNotEmpty) {
            v.srcObject = stream;
            _temVideo.value = true;
          }
        }
      case CallStateEnum.ACCEPTED:
      case CallStateEnum.CONFIRMED:
        _mudar('em_chamada');
      case CallStateEnum.FAILED:
      case CallStateEnum.ENDED:
        encerrar();
      default:
        break;
    }
  }

  @override
  void encerrar() {
    if (_estado == 'encerrada' && _call == null && _local == null) return;
    _limite?.cancel();
    final call = _call;
    _call = null;
    try {
      if (call != null && call.state != CallStateEnum.ENDED && call.state != CallStateEnum.FAILED) {
        call.hangup(<String, dynamic>{'status_code': 603});
      }
    } catch (_) {}
    try {
      _helper.removeSipUaHelperListener(this);
      _helper.stop();
    } catch (_) {}
    final local = _local;
    _local = null;
    if (local != null) {
      for (final t in local.getTracks()) {
        try {
          t.stop();
        } catch (_) {}
      }
      unawaited(local.dispose().catchError((Object _) {}));
    }
    _mudar('encerrada');
    _temVideo.value = false;
    unawaited(_estados.close());
  }

  @override
  void mudo(bool ligado) {
    final local = _local;
    if (local == null) return;
    for (final t in local.getAudioTracks()) {
      t.enabled = !ligado;
    }
  }

  @override
  Future<void> altoFalante(bool ligado) async {
    try {
      // iPhone (bancada 01/12): no modo voiceChat o alto-falante fica baixo (o iOS atenua para a
      // chamada de voz). No alto-falante usa o modo videoChat, que é o de chamada com vídeo e sai mais alto;
      // no fone volta ao voiceChat. No Android não faz nada (WebRTC.platformIsIOS).
      await Helper.setAppleAudioConfiguration(AppleAudioConfiguration(
        appleAudioCategory: AppleAudioCategory.playAndRecord,
        appleAudioCategoryOptions: <AppleAudioCategoryOption>{
          AppleAudioCategoryOption.allowBluetooth,
          AppleAudioCategoryOption.allowBluetoothA2DP,
          if (ligado) AppleAudioCategoryOption.defaultToSpeaker,
        },
        appleAudioMode: ligado ? AppleAudioMode.videoChat : AppleAudioMode.voiceChat,
      ));
    } catch (e) {
      logDebug('[Interfone] áudio do iPhone: ${e.runtimeType}');
    }
    try {
      await Helper.setSpeakerphoneOn(ligado);
    } catch (e) {
      logDebug('[Interfone] alto-falante: ${e.runtimeType}');
    }
  }

  @override
  void registrationStateChanged(RegistrationState state) {}

  @override
  void onNewMessage(SIPMessageRequest msg) {}

  @override
  void onNewNotify(Notify ntf) {}

  /// Renegociação vinda da central (re-INVITE): o sip_ua 1.1.0 NÃO responde
  /// sozinho — espera o `accept`. Sem ele a resposta fica em "100 Trying" e o
  /// vídeo do facial nunca chega (bancada 30/11, iPhone: só áudio). Aceita
  /// sempre, como um telefone SIP comum.
  @override
  void onNewReinvite(ReInvite event) {
    final aceitar = event.accept;
    if (aceitar == null) return;
    unawaited(aceitar(<String, dynamic>{}).catchError((Object e) {
      logDebug('[Interfone] re-INVITE: ${e.runtimeType}');
      return false;
    }));
  }
}
