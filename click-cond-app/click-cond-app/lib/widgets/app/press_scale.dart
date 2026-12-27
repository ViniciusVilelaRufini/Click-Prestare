import 'package:click/theme/app_colors.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

/// Toque com a cara do app: a peça afunda, um filete de marca corre pela base e
/// ela volta com uma mola curta.
///
/// Só observa o toque ([Listener]): quem trata o clique continua sendo o
/// `InkWell` de dentro. Num toque rápido a ida termina antes da volta, senão
/// nem seria vista. Rolar a lista a partir daqui não conta como toque.
class PressScale extends StatefulWidget {
  const PressScale({
    super.key,
    required this.child,
    this.ativo = true,
    this.escala = 0.96,
    this.filete = true,
    this.corFilete,
  });

  final Widget child;

  /// false = botão desabilitado ou cartão sem toque: não reage.
  final bool ativo;
  final double escala;

  /// Linha que corre pela base; desligada nos botões só de ícone.
  final bool filete;

  /// null = a cor de marca. Sobre fundo de marca, usar a tinta do botão.
  final Color? corFilete;

  @override
  State<PressScale> createState() => _PressScaleState();
}

class _PressScaleState extends State<PressScale> with TickerProviderStateMixin {
  late final AnimationController _c = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 90),
    reverseDuration: const Duration(milliseconds: 280),
  )..addStatusListener((s) {
      if (s == AnimationStatus.completed && !_apertado) _c.reverse();
    });

  /// 0 a 0,5: a linha corre. 0,5 a 1: some.
  late final AnimationController _linha =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 520));
  bool _apertado = false;
  Offset _inicio = Offset.zero;

  @override
  void dispose() {
    _c.dispose();
    _linha.dispose();
    super.dispose();
  }

  void _apertar(PointerDownEvent e) {
    if (!widget.ativo || (MediaQuery.maybeDisableAnimationsOf(context) ?? false)) return;
    _inicio = e.position;
    _apertado = true;
    _c.forward();
    if (widget.filete) {
      _linha.value = 0;
      _linha.animateTo(0.5, curve: Curves.easeOutCubic).whenComplete(_sumirLinha);
    }
  }

  void _sumirLinha() {
    if (mounted && !_apertado && _linha.value >= 0.5 && _linha.value < 1) _linha.forward();
  }

  void _soltar({bool clicou = false}) {
    if (!_apertado) return;
    _apertado = false;
    if (clicou) HapticFeedback.lightImpact();
    // Ainda afundando: quem devolve é o fim da ida (ver o ouvinte acima).
    if (_c.isCompleted) _c.reverse();
    if (!_linha.isAnimating) _sumirLinha();
  }

  double get _escala {
    // Na volta passa um pouco de 1 e assenta: easeOutBack lido de trás para frente.
    final t = _c.status == AnimationStatus.reverse
        ? 1 - Curves.easeOutBack.transform(1 - _c.value)
        : Curves.easeOut.transform(_c.value);
    return 1 - (1 - widget.escala) * t;
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      onPointerDown: _apertar,
      onPointerMove: (e) {
        if ((e.position - _inicio).distance > kTouchSlop) _soltar();
      },
      onPointerUp: (_) => _soltar(clicou: true),
      onPointerCancel: (_) => _soltar(),
      child: AnimatedBuilder(
        animation: _c,
        builder: (_, child) => Transform.scale(scale: _escala, child: child),
        child: CustomPaint(
          foregroundPainter: _Linha(_linha, widget.corFilete ?? AppColors.brandOf(context)),
          child: widget.child,
        ),
      ),
    );
  }
}

class _Linha extends CustomPainter {
  _Linha(this.anim, this.cor) : super(repaint: anim);
  final Animation<double> anim;
  final Color cor;

  @override
  void paint(Canvas canvas, Size size) {
    final v = anim.value;
    if (v <= 0 || v >= 1) return;
    final corrida = (v * 2).clamp(0.0, 1.0);
    final alfa = v <= 0.5 ? 1.0 : (1 - v) * 2;
    canvas.drawRect(
        Rect.fromLTWH(0, size.height - 3, size.width * corrida, 3), Paint()..color = cor.withValues(alpha: alfa));
  }

  @override
  bool shouldRepaint(_Linha old) => old.cor != cor || old.anim != anim;
}
