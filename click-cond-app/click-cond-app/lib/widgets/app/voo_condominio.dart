import 'dart:ui' show lerpDouble;

import 'package:click/theme/app_colors.dart';
import 'package:click/theme/transicao_tela.dart';
import 'package:click/widgets/app/app_card.dart';
import 'package:flutter/cupertino.dart';
import 'package:flutter/material.dart';

/// Do cartão em "Meus condomínios" para a capa do condomínio: o cartão sobe e
/// se abre até virar a capa. Os dois lados são [LadoCondominio] dentro de um
/// `Hero` com a mesma etiqueta; no caminho quem aparece é [_Voo], que leva a
/// foto e o nome de um lugar ao outro em vez de esmaecer uma tela na outra.
class LadoCondominio extends StatelessWidget {
  const LadoCondominio({
    super.key,
    required this.etiqueta,
    required this.capa,
    required this.nome,
    required this.estiloNome,
    required this.foto,
    required this.detalhe,
    this.acao,
    required this.child,
  });

  /// null: sem par na outra tela, fica parado.
  final String? etiqueta;

  /// false = o cartão da lista; true = a capa da tela do condomínio.
  final bool capa;
  final String nome;
  final TextStyle estiloNome;

  /// Foto (ou o desenho sem foto), sem a máscara do degradê.
  final Widget foto;

  /// O que fica embaixo do nome.
  final Widget detalhe;

  /// Botão no canto da capa.
  final Widget? acao;

  /// O cartão como fica parado.
  final Widget child;

  static String etiquetaDe(dynamic id, dynamic idApto) => 'condominio-$id-$idApto';

  @override
  Widget build(BuildContext context) {
    if (etiqueta == null) return child;
    return Hero(
      tag: etiqueta!,
      createRectTween: (a, b) => RectTween(begin: a, end: b),
      flightShuttleBuilder: (_, animation, __, de, para) {
        final a = de.findAncestorWidgetOfExactType<LadoCondominio>()!;
        final b = para.findAncestorWidgetOfExactType<LadoCondominio>()!;
        return _Voo(animation: animation, cartao: a.capa ? b : a, topo: a.capa ? a : b);
      },
      child: child,
    );
  }
}

/// Degradê da foto: some para a direita no cartão ([t] 0) e para baixo na capa
/// ([t] 1). No caminho some para os dois lados: nunca aparece um corte reto.
class MascaraCondominio extends StatelessWidget {
  const MascaraCondominio({super.key, required this.t, required this.child});

  final double t;
  final Widget child;

  Widget _some(Widget filho, Alignment de, Alignment ate, double cheio, double fim) => ShaderMask(
        blendMode: BlendMode.dstIn,
        shaderCallback: (r) => LinearGradient(
          begin: de,
          end: ate,
          colors: [Colors.black, Colors.black, Colors.black.withValues(alpha: fim)],
          stops: [0, cheio, 1],
        ).createShader(r),
        child: filho,
      );

  @override
  Widget build(BuildContext context) {
    var filho = child;
    final direita = ((t - 0.65) / 0.35).clamp(0.0, 1.0), baixo = 1 - (t / 0.35).clamp(0.0, 1.0);
    if (t < 1) filho = _some(filho, Alignment.centerLeft, Alignment.centerRight, 0.45, direita);
    if (t > 0) filho = _some(filho, Alignment.topCenter, Alignment.bottomCenter, 0.35, baixo);
    return filho;
  }
}

/// Medidas dos dois lados, usadas também por quem os desenha parados.
class MedidasCondominio {
  static const double larguraFoto = 150, alturaCapa = 88;
  static const Offset nomeNoCartao = Offset(128, 18);

  /// 1px de borda + 20 de respiro; 3px de faixa + a capa.
  static const Offset nomeNaCapa = Offset(21, 3 + alturaCapa);
}

class _Voo extends StatelessWidget {
  const _Voo({required this.animation, required this.cartao, required this.topo});

  /// 0 = cartão, 1 = capa, na ida e na volta.
  final Animation<double> animation;
  final LadoCondominio cartao, topo;

  static double _trecho(double t, double de, double ate) => ((t - de) / (ate - de)).clamp(0.0, 1.0);

  @override
  Widget build(BuildContext context) {
    final escala = MediaQuery.textScalerOf(context);
    double linha(TextStyle s) => escala.scale(s.fontSize!) * (s.height ?? 1.2);
    return Material(
      type: MaterialType.transparency,
      child: IgnorePointer(
        child: LayoutBuilder(
          builder: (context, area) => AnimatedBuilder(
            animation: animation,
            builder: (context, _) {
              final t = animation.value.clamp(0.0, 1.0);
              final l = area.maxWidth, a = area.maxHeight;
              // Primeiro desce, depois vai para a esquerda: contorna a foto.
              const deNome = MedidasCondominio.nomeNoCartao, ateNome = MedidasCondominio.nomeNaCapa;
              final nome = Offset(
                lerpDouble(deNome.dx, ateNome.dx, Curves.easeInOut.transform(_trecho(t, 0.25, 1)))!,
                lerpDouble(deNome.dy, ateNome.dy, Curves.easeOut.transform(_trecho(t, 0, 0.5)))!,
              );
              final foto = Rect.lerp(
                Rect.fromLTWH(1, 3, MedidasCondominio.larguraFoto, (a - 4).clamp(0, double.infinity)),
                Rect.fromLTWH(1, 3, l - 2, MedidasCondominio.alturaCapa),
                t,
              )!;
              final some = 1 - _trecho(t, 0, 0.35), surge = _trecho(t, 0.6, 1);

              Widget bloco(Offset onde, double largura, double alfa, Widget filho) => Positioned(
                    left: onde.dx,
                    top: onde.dy,
                    width: largura.clamp(0, double.infinity),
                    child: Opacity(opacity: alfa, child: filho),
                  );

              return Container(
                clipBehavior: Clip.hardEdge,
                // Opaco: o cartão passa por cima do resto da tela.
                decoration: BoxDecoration(color: AppColors.surface(context)),
                child: DecoratedBox(
                  decoration: cartaoDestaque(context),
                  child: Stack(
                    clipBehavior: Clip.hardEdge,
                    children: [
                      Positioned.fromRect(
                        rect: foto,
                        child: MascaraCondominio(
                          t: t,
                          child: Stack(fit: StackFit.expand, children: [
                            if (t < 1) cartao.foto,
                            if (t > 0) Opacity(opacity: t, child: topo.foto),
                          ]),
                        ),
                      ),
                      // Andam presos ao nome: nunca se cruzam com ele.
                      if (some > 0)
                        bloco(nome + Offset(0, linha(cartao.estiloNome)), l - 128 - 42, some,
                            cartao.detalhe),
                      if (surge > 0) ...[
                        bloco(nome + Offset(0, linha(topo.estiloNome)), l - 42, surge,
                            topo.detalhe),
                        if (topo.acao != null)
                          Positioned(top: 13, right: 11, child: Opacity(opacity: surge, child: topo.acao)),
                      ],
                      // Um texto só, crescendo aos poucos: nunca aparecem dois nomes juntos.
                      Positioned(
                        left: nome.dx,
                        top: nome.dy,
                        width: lerpDouble(l - 128 - 42, l - 42, t)!.clamp(0, double.infinity),
                        child: Text(
                          topo.nome,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          // Sem espaçamento definido, o lerp copiaria o do outro lado e daria um pulo no fim.
                          style: TextStyle.lerp(
                            cartao.estiloNome.copyWith(letterSpacing: cartao.estiloNome.letterSpacing ?? 0),
                            topo.estiloNome.copyWith(letterSpacing: topo.estiloNome.letterSpacing ?? 0),
                            t,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ),
      ),
    );
  }
}

/// Barra de baixo: igual nas duas telas, então fica parada enquanto o resto troca.
class BarraFixaNaTroca extends StatelessWidget {
  const BarraFixaNaTroca({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Hero(
        tag: 'barra-inferior',
        flightShuttleBuilder: (_, __, ___, ____, para) =>
            Material(type: MaterialType.transparency, child: (para.widget as Hero).child),
        child: child,
      );
}

/// Rota da tela do condomínio aberta pelo cartão. O fundo cobre a lista antes de
/// o conteúdo aparecer: as duas telas nunca se misturam, e o cartão voa por cima.
///
/// Não é `MaterialPageRoute`, para a lista não deslizar por baixo do voo. No
/// iPhone o gesto de voltar pela borda continua, com o deslizar nativo.
class RotaCondominio<T> extends PageRoute<T> {
  RotaCondominio({required this.builder});

  final WidgetBuilder builder;

  @override
  Color? get barrierColor => null;
  @override
  String? get barrierLabel => null;
  @override
  bool get maintainState => true;
  @override
  Duration get transitionDuration => const Duration(milliseconds: 560);
  @override
  Duration get reverseTransitionDuration => const Duration(milliseconds: 420);

  @override
  Widget buildPage(BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation) =>
      Semantics(scopesRoute: true, explicitChildNodes: true, child: builder(context));

  @override
  Widget buildTransitions(BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation,
      Widget child) {
    final iphone = Theme.of(context).platform == TargetPlatform.iOS;
    final parado = popGestureInProgress || (MediaQuery.maybeDisableAnimationsOf(context) ?? false);
    final a = parado ? kAlwaysCompleteAnimation : animation;
    final tela = Stack(
      fit: StackFit.expand,
      children: [
        FadeTransition(
          opacity: a.drive(CurveTween(curve: const Interval(0, 0.35, curve: Curves.easeOut))),
          child: ColoredBox(color: AppColors.bg(context)),
        ),
        FadeTransition(
          opacity: a.drive(CurveTween(curve: const Interval(0.35, 0.8, curve: Curves.easeOut))),
          child: SlideTransition(
            position: a.drive(Tween(begin: const Offset(0, 0.04), end: Offset.zero)
                .chain(CurveTween(curve: const Interval(0.35, 1, curve: Curves.easeOutCubic)))),
            child: child,
          ),
        ),
      ],
    );
    if (!iphone) return recuarTela(context, secondaryAnimation, tela);
    return CupertinoRouteTransitionMixin.buildPageTransitions<T>(
      this,
      context,
      popGestureInProgress ? animation : kAlwaysCompleteAnimation,
      secondaryAnimation,
      tela,
    );
  }
}
