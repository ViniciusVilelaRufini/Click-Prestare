import 'package:click/theme/transicao_tela.dart';
import 'package:flutter/material.dart';

/// Abas que se empurram: a antiga sai por um lado enquanto a nova entra pelo
/// outro. Como no `IndexedStack`, todas continuam montadas, com rolagem e dados.
class AbasAnimadas extends StatefulWidget {
  const AbasAnimadas({super.key, required this.index, required this.children});

  final int index;
  final List<Widget> children;

  @override
  State<AbasAnimadas> createState() => _AbasAnimadasState();
}

class _AbasAnimadasState extends State<AbasAnimadas> with SingleTickerProviderStateMixin {
  late final AnimationController _c =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 380), value: 1)
        ..addStatusListener((s) {
          if (s == AnimationStatus.completed && mounted) setState(() {});
        });
  late final Animation<double> _curva = CurvedAnimation(parent: _c, curve: Curves.easeOutCubic);
  late int _anterior = widget.index;

  @override
  void didUpdateWidget(AbasAnimadas old) {
    super.didUpdateWidget(old);
    if (old.index == widget.index) return;
    _anterior = old.index;
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) {
      _c.value = 1;
    } else {
      _c.forward(from: 0);
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  Widget _aba(int i) {
    final atual = i == widget.index;
    final lado = widget.index >= _anterior ? 1.0 : -1.0;
    final posicao = atual
        ? Tween(begin: Offset(lado, 0), end: Offset.zero)
        : Tween(begin: Offset.zero, end: Offset(-lado, 0));
    return Offstage(
      offstage: !atual && !(i == _anterior && !_c.isCompleted),
      // Aba escondida não gasta quadro com animação (esqueleto, giro), não
      // recebe toque nem põe o botão flutuante dela na troca de tela.
      child: TickerMode(
        enabled: atual,
        child: HeroMode(
          enabled: atual,
          child: IgnorePointer(
            ignoring: !atual,
            child: SlideTransition(
              position: posicao.animate(_curva),
              child: FileteDeMarca(
                  animation: atual && lado > 0 ? _curva : kAlwaysCompleteAnimation, child: widget.children[i]),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) =>
      Stack(fit: StackFit.expand, children: [for (var i = 0; i < widget.children.length; i++) _aba(i)]);
}
