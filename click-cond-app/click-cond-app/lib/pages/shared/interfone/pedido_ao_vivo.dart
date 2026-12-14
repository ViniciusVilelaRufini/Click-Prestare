import 'dart:async';

import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/services/interfone/sip_voz.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/utils/log.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/app_tag.dart';
import 'package:flutter/material.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:permission_handler/permission_handler.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

/// Microfone pedido ao abrir a tela ao vivo: o app entra na ligação com ele já capturado e MUDO (pedir só
/// no "Falar" renegociaria a mídia no meio da ligação — o tipo de re-INVITE que já cortou o vídeo do facial).
Future<bool> pedirMicrofoneAoVivo() async {
  try {
    return (await Permission.microphone.request()).isGranted;
  } catch (e) {
    logDebug('[Pedido ao vivo] permissão do microfone: ${e.runtimeType}');
    return false;
  }
}

Future<RTCVideoRenderer?> criarVideoAoVivo() async {
  final r = RTCVideoRenderer();
  await r.initialize();
  return r;
}

Future<SessaoVoz> conectarAoVivo(DadosEntrada d, RTCVideoRenderer? video) => SipVoz.entrar(d, video: video);

/// Fase do painel: conectando → ouvindo (mudo) → conversa (assumiu); semMicrofone e encerrada são finais.
enum FaseAoVivo { conectando, ouvindo, conversa, semMicrofone, encerrada }

/// Texto do 409 do `assumir`.
String mensagemDoAssumir(String? motivo) {
  switch (motivo) {
    case 'pedido_assumido':
      return 'Outro morador assumiu a conversa.';
    case 'ia_saiu':
      return 'A portaria virtual já saiu da linha.';
    case 'nao_observando':
      return 'Aguarde a câmera abrir para falar com o visitante.';
    default:
      return 'Não foi possível falar com o visitante agora.';
  }
}

/// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): o vídeo do facial ao vivo na tela do pedido da
/// portaria virtual. Entra mudo na ligação (o visitante ouviu o aviso de que o morador acompanha antes
/// de a central pôr o app na ponte) e o "Falar com o visitante" toma a conversa da IA.
class PainelAoVivo extends StatefulWidget {
  final int idPedido;
  final DadosEntrada entrada;

  /// O que aparece no lugar do vídeo (a foto do pedido) enquanto ele não chega ou sem ligação.
  final Widget semVideo;

  /// Avisa a tela do pedido quando o morador passa a conversar (ela não fecha sozinha enquanto isso).
  final ValueChanged<bool> aoMudarConversa;

  // Dependências trocadas no teste.
  final ConectorVoz conectar;
  final Future<bool> Function() pedirMicrofone;
  final Future<RTCVideoRenderer?> Function() criarVideo;

  const PainelAoVivo({
    super.key,
    required this.idPedido,
    required this.entrada,
    required this.semVideo,
    required this.aoMudarConversa,
    this.conectar = conectarAoVivo,
    this.pedirMicrofone = pedirMicrofoneAoVivo,
    this.criarVideo = criarVideoAoVivo,
  });

  @override
  State<PainelAoVivo> createState() => _PainelAoVivoState();
}

class _PainelAoVivoState extends State<PainelAoVivo> {
  FaseAoVivo _fase = FaseAoVivo.conectando;
  SessaoVoz? _sessao;
  RTCVideoRenderer? _video;
  StreamSubscription<String>? _estados;
  bool _enviando = false;
  bool _mudo = false;
  String? _mensagem;
  bool _saiu = false;

  @override
  void initState() {
    super.initState();
    unawaited(_iniciar());
  }

  Future<void> _iniciar() async {
    if (!await widget.pedirMicrofone()) {
      if (mounted) setState(() => _fase = FaseAoVivo.semMicrofone);
      return;
    }
    try {
      final video = await widget.criarVideo();
      if (_saiu) {
        await video?.dispose();
        return;
      }
      _video = video;
      final s = await widget.conectar(widget.entrada, video);
      if (_saiu) {
        s.encerrar();
        return;
      }
      _sessao = s;
      // Mudo desde o primeiro instante (a central também muta o canal; aqui é a garantia do aparelho).
      s.mudo(true);
      s.temVideo.addListener(_redesenhar);
      _estados = s.estado.listen((e) {
        if (e == 'encerrada') _encerrou();
      });
      if (s.estadoAtual == 'encerrada') {
        _encerrou();
      } else if (mounted) {
        setState(() => _fase = FaseAoVivo.ouvindo);
      }
    } catch (e) {
      logDebug('[Pedido ao vivo] conectar: ${e.runtimeType}');
      _encerrou();
    }
  }

  void _redesenhar() {
    if (mounted) setState(() {});
  }

  void _encerrou() {
    if (!mounted) return;
    final estavaConversando = _fase == FaseAoVivo.conversa;
    setState(() => _fase = FaseAoVivo.encerrada);
    if (estavaConversando) widget.aoMudarConversa(false);
  }

  Future<void> _falar() async {
    if (_enviando || _fase != FaseAoVivo.ouvindo) return;
    setState(() {
      _enviando = true;
      _mensagem = null;
    });
    try {
      await InterfoneApi.assumirPedido(widget.idPedido);
      if (!mounted) return;
      _sessao?.mudo(false);
      setState(() {
        _fase = FaseAoVivo.conversa;
        _enviando = false;
      });
      widget.aoMudarConversa(true);
    } on PedidoPortaoErro catch (e) {
      if (!mounted) return;
      setState(() {
        _enviando = false;
        _mensagem = mensagemDoAssumir(e.motivo);
      });
      // Outro morador assumiu ou a IA saiu: não há mais o que assistir.
      if (e.motivo == 'pedido_assumido' || e.motivo == 'ia_saiu') _sessao?.encerrar();
    }
  }

  void _alternarMudo() {
    final s = _sessao;
    if (s == null) return;
    setState(() => _mudo = !_mudo);
    s.mudo(_mudo);
  }

  @override
  void dispose() {
    _saiu = true;
    unawaited(_estados?.cancel());
    _sessao?.temVideo.removeListener(_redesenhar);
    _sessao?.encerrar();
    unawaited(_video?.dispose());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ativo = _fase == FaseAoVivo.ouvindo || _fase == FaseAoVivo.conversa;
    final v = _video;
    final comVideo = ativo && v != null && (_sessao?.temVideo.value ?? false);
    return Column(
      key: const Key('pedido-ao-vivo'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          height: 240,
          decoration: BoxDecoration(
            color: AppColors.darkBg100,
            border: Border.all(color: AppColors.border(context)),
          ),
          child: Stack(
            fit: StackFit.expand,
            children: [
              ClipRect(child: comVideo ? RTCVideoView(v, objectFit: RTCVideoViewObjectFit.RTCVideoViewObjectFitCover) : widget.semVideo),
              Positioned(
                left: AppSpacing.md,
                top: AppSpacing.md,
                child: _selo(context),
              ),
              if (ativo)
                Positioned(
                  right: AppSpacing.md,
                  bottom: AppSpacing.md,
                  child: AppTag(label: _fase == FaseAoVivo.conversa ? 'EM CONVERSA' : 'OUVINDO'),
                ),
            ],
          ),
        ),
        AppSpacing.gapMd,
        if (_fase == FaseAoVivo.ouvindo)
          AppButton(
            label: 'Falar com o visitante',
            icon: PhosphorIcons.microphone,
            variant: AppButtonVariant.secondary,
            loading: _enviando,
            onPressed: _falar,
          ),
        if (_fase == FaseAoVivo.conversa)
          AppButton(
            label: _mudo ? 'Ligar microfone' : 'Mudo',
            icon: _mudo ? PhosphorIcons.microphoneSlash : PhosphorIcons.microphone,
            variant: AppButtonVariant.ghost,
            onPressed: _alternarMudo,
          ),
        if (_fase == FaseAoVivo.semMicrofone)
          Text('Libere o microfone do Prestare para acompanhar ao vivo.', style: AppTypography.bodySecondary(context)),
        if (_mensagem != null) ...[
          AppSpacing.gapSm,
          Text(_mensagem!, key: const Key('pedido-ao-vivo-mensagem'), style: AppTypography.strong(context)),
        ],
      ],
    );
  }

  Widget _selo(BuildContext context) {
    final String texto;
    final AppSignal sinal;
    switch (_fase) {
      case FaseAoVivo.ouvindo:
      case FaseAoVivo.conversa:
        texto = 'AO VIVO';
        sinal = AppSignal.danger;
      case FaseAoVivo.conectando:
        texto = 'CONECTANDO';
        sinal = AppSignal.warn;
      case FaseAoVivo.encerrada:
        texto = 'LIGAÇÃO ENCERRADA';
        sinal = AppSignal.neutral;
      case FaseAoVivo.semMicrofone:
        texto = 'SEM VÍDEO';
        sinal = AppSignal.neutral;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm, vertical: AppSpacing.xs),
      color: const Color(0xCC000000),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          AppDot(signal: sinal),
          AppSpacing.gapXs,
          Text(texto, style: AppTypography.label(context).copyWith(color: Colors.white)),
        ],
      ),
    );
  }
}
