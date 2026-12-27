import 'package:flutter/material.dart';

/// Entrada em sequência: cada peça sobe e aparece um pouco depois da anterior.
/// Roda uma vez, quando a peça é montada.
class EntradaCascata extends StatefulWidget {
  const EntradaCascata({super.key, required this.ordem, required this.child});

  final int ordem;
  final Widget child;

  @override
  State<EntradaCascata> createState() => _EntradaCascataState();
}

class _EntradaCascataState extends State<EntradaCascata> with SingleTickerProviderStateMixin {
  static const _duracao = 420, _passo = 55;
  // Depois da oitava, todas juntas: o fim da lista não pode demorar.
  late final int _espera = widget.ordem.clamp(0, 8) * _passo;
  late final AnimationController _c =
      AnimationController(vsync: this, duration: Duration(milliseconds: _espera + _duracao));
  late final Animation<double> _curva = CurvedAnimation(
      parent: _c, curve: Interval(_espera / (_espera + _duracao), 1, curve: Curves.easeOutCubic));
  bool _comecou = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_comecou) return;
    _comecou = true;
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      _c.value = 1;
    } else {
      _c.forward();
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FadeTransition(
        opacity: _curva,
        child: AnimatedBuilder(
          animation: _curva,
          builder: (_, child) => Transform.translate(offset: Offset(0, 28 * (1 - _curva.value)), child: child),
          child: widget.child,
        ),
      );
}
