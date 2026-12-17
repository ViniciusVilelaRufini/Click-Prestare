import 'dart:async';
import 'dart:math';

import 'package:camera/camera.dart' show XFile;
import 'package:click/theme/app_colors.dart';
import 'package:click/utils/rosto/dica_rosto.dart';
import 'package:click/utils/rosto/fonte_camera_rosto.dart';
import 'package:click/utils/rosto/prova_de_vida.dart';
import 'package:click/widgets/app/app_dialog.dart';
import 'package:flutter/material.dart';

/// O que a tela da câmera do rosto devolve no `Navigator.pop`. Cancelar
/// devolve null.
sealed class SaidaCameraRosto {
  const SaidaCameraRosto();
}

class FotoCapturada extends SaidaCameraRosto {
  const FotoCapturada(this.arquivo, {required this.provaDeVidaFeita});

  final XFile arquivo;
  final bool provaDeVidaFeita;
}

/// Sem câmera, sem permissão ou sem ML Kit: quem chamou cai no
/// `image_picker` de sempre.
class CameraIndisponivel extends SaidaCameraRosto {
  const CameraIndisponivel();
}

/// Câmera própria para foto de rosto: dica ao vivo (a mesma regra do
/// console), moldura verde quando a foto está boa e, na selfie do titular
/// ([provaDeVida]), um desafio sorteado antes da captura automática.
class CameraRostoPage extends StatefulWidget {
  const CameraRostoPage({
    super.key,
    required this.provaDeVida,
    this.fonte,
    this.sorteio,
  });

  final bool provaDeVida;

  /// Câmera e detector; null usa [FonteCameraMlKit].
  final FonteCameraRosto? fonte;

  /// Sorteio do desafio; null usa `Random()`.
  final Random? sorteio;

  @override
  State<CameraRostoPage> createState() => _CameraRostoPageState();
}

class _CameraRostoPageState extends State<CameraRostoPage> {
  /// Depois do desafio, quanto esperar por um quadro bom antes de mostrar
  /// "Usar esta foto".
  static const esperaFotoBoa = Duration(seconds: 5);

  late final FonteCameraRosto _fonte = widget.fonte ?? FonteCameraMlKit();
  late final Random _sorteio = widget.sorteio ?? Random();
  StreamSubscription<QuadroRosto>? _sub;

  bool _frontal = true;
  bool _trocando = false;
  bool _saindo = false;
  bool _capturando = false;
  bool _confirmando = false;
  DicaRosto? _dica;

  ProvaDeVida? _prova;
  EstadoProva _estado = EstadoProva.esperandoRosto;
  final _relogioDesafio = Stopwatch();
  Timer? _prazoDesafio;
  Timer? _timerFotoBoa;
  bool _botaoLiberado = false;

  bool get _cumprida => _estado == EstadoProva.cumprida;

  bool get _mostrarBotao =>
      !widget.provaDeVida || (_cumprida && _botaoLiberado);

  @override
  void initState() {
    super.initState();
    _sub = _fonte.quadros.listen(_aoQuadro, onError: (_) => _indisponivel());
    if (widget.provaDeVida) _novoDesafio();
    _abrir();
  }

  @override
  void dispose() {
    _sub?.cancel();
    _prazoDesafio?.cancel();
    _timerFotoBoa?.cancel();
    _relogioDesafio.stop();
    unawaited(_fonte.parar().catchError((_) {}));
    super.dispose();
  }

  Future<void> _abrir() async {
    try {
      await _fonte.iniciar(frontal: _frontal);
      if (mounted) setState(() {});
    } catch (_) {
      _indisponivel();
    }
  }

  Future<void> _virarCamera() async {
    if (_trocando || _capturando || _saindo) return;
    final anterior = _frontal;
    setState(() {
      _trocando = true;
      _dica = null;
    });
    try {
      await _fonte.parar();
      await _fonte.iniciar(frontal: !anterior);
      _frontal = !anterior;
    } catch (_) {
      // Sem a outra câmera: volta para a que estava.
      try {
        await _fonte.iniciar(frontal: anterior);
      } catch (_) {
        _indisponivel();
        return;
      }
    }
    // O yaw base do "virar" mudou com a câmera: o desafio recomeça.
    if (widget.provaDeVida && !_cumprida && _prova != null) {
      _novoDesafio(_prova!.desafio);
    }
    if (mounted) setState(() => _trocando = false);
  }

  void _novoDesafio([Desafio? desafio]) {
    final prova = ProvaDeVida(desafio ?? ProvaDeVida.sortear(_sorteio));
    _prova = prova;
    _estado = EstadoProva.esperandoRosto;
    _relogioDesafio
      ..reset()
      ..start();
    _prazoDesafio?.cancel();
    _prazoDesafio = Timer(prova.prazo, () {
      if (!mounted || _saindo || _cumprida) return;
      setState(_novoDesafio);
    });
  }

  void _aoQuadro(QuadroRosto q) {
    if (!mounted || _saindo || _trocando) return;
    final dica = dicaDoQuadro(q);
    final prova = _prova;
    if (prova != null) {
      final antes = _estado;
      final e =
          prova.alimentar(rostoPrincipal(q.rostos), _relogioDesafio.elapsed);
      if (e == EstadoProva.expirou) {
        _novoDesafio();
      } else {
        _estado = e;
        if (e == EstadoProva.cumprida && antes != EstadoProva.cumprida) {
          _prazoDesafio?.cancel();
          _relogioDesafio.stop();
          _timerFotoBoa = Timer(esperaFotoBoa, () {
            if (mounted) setState(() => _botaoLiberado = true);
          });
        }
      }
    }
    setState(() => _dica = dica);
    if (widget.provaDeVida &&
        _cumprida &&
        dica == DicaRosto.boa &&
        !_capturando &&
        !_confirmando) {
      _capturar();
    }
  }

  Future<void> _usarEstaFoto() async {
    if (_capturando || _confirmando || _saindo) return;
    if (_dica != DicaRosto.boa) {
      _confirmando = true;
      final ok = await showAppConfirmDialog(
        context,
        title: 'Usar esta foto?',
        message: textoConfirmarFoto,
        confirmLabel: 'Usar mesmo assim',
        cancelLabel: 'Cancelar',
      );
      _confirmando = false;
      if (!ok || !mounted) return;
    }
    await _capturar();
  }

  Future<void> _capturar() async {
    if (_capturando || _saindo) return;
    setState(() => _capturando = true);
    try {
      final arquivo = await _fonte.capturar();
      _sair(FotoCapturada(arquivo,
          provaDeVidaFeita: widget.provaDeVida && _cumprida));
    } catch (_) {
      if (!mounted) return;
      setState(() => _capturando = false);
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(const SnackBar(
          content: Text('Não deu para tirar a foto. Tente de novo.')));
    }
  }

  void _indisponivel() => _sair(const CameraIndisponivel());

  void _sair(SaidaCameraRosto? saida) {
    if (_saindo || !mounted) return;
    _saindo = true;
    _prazoDesafio?.cancel();
    _timerFotoBoa?.cancel();
    Navigator.of(context).pop(saida);
  }

  String? get _textoDesafio {
    final prova = _prova;
    if (prova == null) return null;
    if (_cumprida) return 'Pronto! Agora olhe para a câmera';
    return textoDesafio[prova.desafio];
  }

  @override
  Widget build(BuildContext context) {
    final boa = _dica == DicaRosto.boa;
    final corMoldura = boa ? AppColors.darkSignalOk : Colors.white54;
    final desafio = _textoDesafio;
    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        fit: StackFit.expand,
        children: [
          Center(child: _fonte.preview()),
          IgnorePointer(
            child: Center(
              child: FractionallySizedBox(
                widthFactor: 0.72,
                child: AspectRatio(
                  aspectRatio: 0.78,
                  child: DecoratedBox(
                    decoration: ShapeDecoration(
                      shape: OvalBorder(
                        side: BorderSide(color: corMoldura, width: 4),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
          SafeArea(
            child: Column(
              children: [
                Align(
                  alignment: Alignment.centerLeft,
                  child: IconButton(
                    tooltip: 'Fechar',
                    icon: const Icon(Icons.close, color: Colors.white),
                    onPressed: () => _sair(null),
                  ),
                ),
                _Faixa(
                  texto:
                      _dica == null ? 'Procurando o rosto…' : textoDica[_dica]!,
                  cor: boa ? AppColors.darkSignalOk : Colors.white,
                ),
                if (desafio != null) ...[
                  const SizedBox(height: 8),
                  _Faixa(texto: desafio, cor: AppColors.darkBrand),
                ],
                const Spacer(),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                  child: Row(
                    children: [
                      TextButton.icon(
                        onPressed:
                            _trocando || _capturando ? null : _virarCamera,
                        icon: const Icon(Icons.cameraswitch_outlined,
                            color: Colors.white),
                        label: const Text('Virar câmera',
                            style: TextStyle(color: Colors.white)),
                      ),
                      const Spacer(),
                      if (_mostrarBotao)
                        ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.darkBrand,
                            foregroundColor: AppColors.onBrandColor,
                            shape: const RoundedRectangleBorder(),
                          ),
                          onPressed: _capturando ? null : _usarEstaFoto,
                          icon: const Icon(Icons.camera_alt_outlined),
                          label: const Text('Usar esta foto'),
                        ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Faixa extends StatelessWidget {
  const _Faixa({required this.texto, required this.cor});

  final String texto;
  final Color cor;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
      color: AppColors.darkScrim,
      child: Text(
        texto,
        textAlign: TextAlign.center,
        style: TextStyle(color: cor, fontSize: 18, fontWeight: FontWeight.w600),
      ),
    );
  }
}
