import 'package:click/theme/app_colors.dart';
import 'package:flutter/material.dart';

/// Borda de marca que puxa a tela nova: filete amarelo de 4px do lado de onde
/// ela vem, que some quando a tela assenta.
class FileteDeMarca extends StatelessWidget {
  const FileteDeMarca({super.key, required this.animation, required this.child});

  /// 0 = fora da tela, 1 = assentada.
  final Animation<double> animation;
  final Widget child;

  static const double largura = 4;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(foregroundPainter: _Filete(animation, AppColors.brandOf(context)), child: child);
  }
}

class _Filete extends CustomPainter {
  _Filete(this.animation, this.cor) : super(repaint: animation);
  final Animation<double> animation;
  final Color cor;

  @override
  void paint(Canvas canvas, Size size) {
    final v = animation.value;
    if (v <= 0 || v >= 1) return;
    // Cheio na viagem, some no último quarto.
    final alfa = ((1 - v) * 4).clamp(0.0, 1.0);
    canvas.drawRect(
        Rect.fromLTWH(0, 0, FileteDeMarca.largura, size.height), Paint()..color = cor.withValues(alpha: alfa));
  }

  @override
  bool shouldRepaint(_Filete old) => old.cor != cor || old.animation != animation;
}

bool _semMovimento(BuildContext context) => MediaQuery.maybeDisableAnimationsOf(context) ?? false;

/// Troca de tela no Android: a nova desliza inteira pela direita, opaca, e a de
/// baixo recua e escurece. Opaca de propósito: esmaecer misturava as duas.
class TransicaoTela extends PageTransitionsBuilder {
  const TransicaoTela();

  @override
  Duration get transitionDuration => const Duration(milliseconds: 420);

  @override
  Duration get reverseTransitionDuration => const Duration(milliseconds: 300);

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (_semMovimento(context)) return child;
    // drive, e não CurvedAnimation: aqui roda a cada reconstrução e ninguém
    // descartaria os ouvintes dela.
    final entrada = animation.drive(CurveTween(curve: Curves.easeOutCubic));
    return recuarTela(
      context,
      secondaryAnimation,
      SlideTransition(
        position: Tween(begin: const Offset(1, 0), end: Offset.zero).animate(entrada),
        child: FileteDeMarca(animation: entrada, child: child),
      ),
    );
  }
}

/// A tela de baixo recua e escurece enquanto outra entra por cima (Android).
Widget recuarTela(BuildContext context, Animation<double> secondaryAnimation, Widget child) {
  if (_semMovimento(context)) return child;
  final recuo = secondaryAnimation.drive(CurveTween(curve: Curves.easeOutCubic));
  return SlideTransition(
    position: Tween(begin: Offset.zero, end: const Offset(-0.28, 0)).animate(recuo),
    child: DecoratedBoxTransition(
      position: DecorationPosition.foreground,
      decoration: DecorationTween(
        begin: const BoxDecoration(color: Color(0x00000000)),
        end: const BoxDecoration(color: Color(0x59000000)),
      ).animate(recuo),
      child: child,
    ),
  );
}

/// iPhone: a transição nativa (e o gesto de voltar pela borda) com o filete.
class TransicaoTelaIphone extends CupertinoPageTransitionsBuilder {
  const TransicaoTelaIphone();

  @override
  Widget buildTransitions<T>(
    PageRoute<T> route,
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    return super.buildTransitions(route, context, animation, secondaryAnimation,
        _semMovimento(context) ? child : FileteDeMarca(animation: animation, child: child));
  }
}
