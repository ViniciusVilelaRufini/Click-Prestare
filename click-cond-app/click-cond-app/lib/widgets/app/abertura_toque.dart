import 'dart:async';
import 'dart:ui' show lerpDouble;

import 'package:click/theme/app_colors.dart';
import 'package:click/theme/app_spacing.dart';
import 'package:click/theme/app_typography.dart';
import 'package:click/theme/transicao_tela.dart';
import 'package:flutter/material.dart';

/// Como a peça tocada se transforma na tela seguinte.
enum EstiloAbertura {
  /// Botões e atalhos: a peça cresce até ocupar a tela e o ícone vai ao centro.
  botao,

  /// Linhas de lista: a faixa se abre para cima e para baixo, como cortina, e o
  /// nome sobe para o lugar do título.
  faixa,
}

/// A peça tocada, medida na hora do toque.
class OrigemToque {
  const OrigemToque({
    required this.rect,
    required this.tela,
    required this.cor,
    required this.estilo,
    required this.centroIcone,
    this.icone,
    this.corIcone,
    this.nome,
    this.oculta = false,
  });

  final Rect rect;

  /// Tamanho da tela no toque: se mudar (giro), a volta não usa mais [rect].
  final Size tela;
  final Color cor;
  final EstiloAbertura estilo;
  final Offset centroIcone;
  final Widget? icone;
  final Color? corIcone;
  final String? nome;

  /// Outra tela sobe junto, da mesma peça, e cobre esta (Liberar: a lista fica
  /// por baixo do cadastro). Na ida esta não aparece; na volta, normal.
  final bool oculta;

  OrigemToque ocultaNaIda() => OrigemToque(
        rect: rect,
        tela: tela,
        cor: cor,
        estilo: estilo,
        centroIcone: centroIcone,
        icone: icone,
        corIcone: corIcone,
        nome: nome,
        oculta: true,
      );
}

/// Envolve um botão ou linha que abre outra tela. Entrega no [builder] a função
/// que mede a peça; passar o resultado a [rotaDoToque].
class PontoDeAbertura extends StatelessWidget {
  const PontoDeAbertura({
    super.key,
    required this.builder,
    this.estilo = EstiloAbertura.botao,
    this.cor,
    this.icone,
    this.corIcone,
    this.nome,
    this.centroIcone,
  });

  final Widget Function(BuildContext context, OrigemToque? Function() origem) builder;
  final EstiloAbertura estilo;

  /// null = a cor dos cartões.
  final Color? cor;
  final Widget? icone;
  final Color? corIcone;

  /// Só na [EstiloAbertura.faixa]: o texto que vira título.
  final String? nome;

  /// Onde o ícone está dentro da peça; null = no meio.
  final Offset Function(Size)? centroIcone;

  @override
  Widget build(BuildContext context) => Builder(builder: (ctx) => builder(ctx, () => _medir(ctx)));

  OrigemToque? _medir(BuildContext ctx) {
    final caixa = ctx.mounted ? ctx.findRenderObject() : null;
    if (caixa is! RenderBox || !caixa.hasSize) return null;
    final navegador = Navigator.of(ctx).context.findRenderObject();
    if (navegador is! RenderBox) return null;
    final rect = caixa.localToGlobal(Offset.zero, ancestor: navegador) & caixa.size;
    return OrigemToque(
      rect: rect,
      tela: navegador.size,
      cor: cor ?? AppColors.surface(ctx),
      estilo: estilo,
      centroIcone: rect.topLeft + (centroIcone?.call(caixa.size) ?? caixa.size.center(Offset.zero)),
      icone: icone,
      corIcone: corIcone ?? AppColors.textPrimary(ctx),
      nome: nome,
    );
  }
}

/// Rota que nasce da peça tocada; sem [origem], a troca de tela comum.
PageRoute<T> rotaDoToque<T>(OrigemToque? origem, WidgetBuilder builder) =>
    origem == null ? MaterialPageRoute<T>(builder: builder) : RotaAbertura<T>(origem: origem, builder: builder);

class RotaAbertura<T> extends RotaAnimada<T> {
  RotaAbertura({required this.origem, required super.builder, this.porCima = false});

  final OrigemToque origem;

  /// Aberta junto com outra que nasce da mesma peça (Liberar: lista + cadastro).
  /// Cobre a de baixo na ida; na volta sai para a direita, pois quem está
  /// embaixo é a lista, e não a peça.
  final bool porCima;

  /// A tela de baixo fica parada: a peça tocada precisa continuar no lugar.
  @override
  bool canTransitionFrom(TransitionRoute<dynamic> previousRoute) => false;

  @override
  Duration get transitionDuration => const Duration(milliseconds: 520);
  @override
  Duration get reverseTransitionDuration => const Duration(milliseconds: 380);

  @override
  Widget animar(BuildContext context, Animation<double> animation, Widget child) =>
      porCima && animation.status == AnimationStatus.reverse
          ? SlideTransition(
              position: animation.drive(Tween(begin: const Offset(1, 0), end: Offset.zero)
                  .chain(CurveTween(curve: Curves.easeOutCubic))),
              child: child,
            )
          : Opacity(
              opacity: !porCima && origem.oculta && animation.status == AnimationStatus.forward ? 0 : 1,
              child: _Abertura(animation: animation, origem: origem, child: child),
            );
}

double _trecho(double t, double de, double ate) => ((t - de) / (ate - de)).clamp(0.0, 1.0);

class _Abertura extends StatelessWidget {
  const _Abertura({required this.animation, required this.origem, required this.child});
  final Animation<double> animation;
  final OrigemToque origem;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final media = MediaQuery.of(context);
    final fundo = AppColors.bg(context), marca = AppColors.brandOf(context);
    final faixa = origem.estilo == EstiloAbertura.faixa;
    final estiloLinha = AppTypography.bodyMedium(context).copyWith(fontWeight: FontWeight.w600, letterSpacing: 0);
    final estiloTitulo = AppTypography.title(context);

    return LayoutBuilder(builder: (context, limites) {
      final tela = limites.biggest;
      final cheia = Offset.zero & tela;
      // Tela girou: a peça não está mais ali. Só esmaece.
      final mudou = tela != origem.tela;

      return AnimatedBuilder(
        animation: animation,
        child: child,
        builder: (context, child) {
          final v = animation.value;
          final abre = Curves.easeInOutCubic.transform(_trecho(v, 0, 0.85));
          final rect = mudou ? cheia : Rect.lerp(origem.rect, cheia, abre)!;
          // Nasce e pousa sobre a peça sem corte seco.
          final painel = mudou ? v : _trecho(v, 0, 0.12);
          final conteudo = mudou ? 1.0 : Curves.easeOut.transform(faixa ? _trecho(v, 0.64, 1) : _trecho(v, 0.55, 0.95));
          final viaja = !mudou && v > 0 && v < 1;

          return Stack(fit: StackFit.expand, children: [
            IgnorePointer(child: ColoredBox(color: Color.fromRGBO(0, 0, 0, v < 1 ? 0.35 * abre : 0))),
            Opacity(
              opacity: painel,
              child: ClipRect(
                clipper: _Janela(rect),
                child: Material(
                  type: MaterialType.transparency,
                  child: Stack(fit: StackFit.expand, children: [
                  ColoredBox(color: Color.lerp(origem.cor, fundo, _trecho(v, 0.4, 0.8))!),
                  Opacity(
                    opacity: conteudo,
                    child: Transform.translate(offset: Offset(0, faixa ? 0 : 24 * (1 - conteudo)), child: child),
                  ),
                  if (viaja && origem.icone != null) _icone(v, abre, tela, faixa),
                  if (viaja && faixa && origem.nome != null)
                    _nome(v, abre, rect.top, tela, media.padding.top, estiloLinha, estiloTitulo),
                  IgnorePointer(
                    child: CustomPaint(painter: _Contorno(rect, marca.withValues(alpha: viaja ? 1 - _trecho(v, 0.7, 1) : 0))),
                  ),
                ])),
              ),
            ),
          ]);
        },
      );
    });
  }

  Widget _icone(double v, double abre, Size tela, bool faixa) {
    // No botão cresce rumo ao meio da tela; na faixa fica onde está e some.
    final centro = faixa ? origem.centroIcone : Offset.lerp(origem.centroIcone, Offset(tela.width / 2, tela.height * 0.42), abre)!;
    final escala = faixa ? 1.0 : lerpDouble(1, 3.2, abre)!;
    return Positioned(
      left: centro.dx - 24,
      top: centro.dy - 24,
      width: 48,
      height: 48,
      child: IgnorePointer(
        child: Opacity(
          opacity: 1 - (faixa ? _trecho(v, 0.2, 0.45) : _trecho(v, 0.45, 0.7)),
          child: Transform.scale(
            scale: escala,
            child: Center(child: IconTheme(data: IconThemeData(color: origem.corIcone, size: 20), child: origem.icone!)),
          ),
        ),
      ),
    );
  }

  Widget _nome(double v, double abre, double beira, Size tela, double topo, TextStyle linha, TextStyle titulo) {
    // Sobe preso à beira da cortina, sem nunca sair dela, e cede o lugar ao
    // título de verdade antes de o conteúdo aparecer.
    // Sai de ao lado do ícone, alinhado à esquerda, e chega centrado no título.
    final inicio = origem.centroIcone.dx + 22 + AppSpacing.md;
    return Positioned(
      left: lerpDouble(inicio, 56, abre),
      width: tela.width - lerpDouble(inicio + 48, 112, abre)!,
      top: beira + lerpDouble(origem.rect.height / 2, topo + kToolbarHeight / 2, abre)! - 20,
      height: 40,
      child: IgnorePointer(
        child: Opacity(
          opacity: 1 - _trecho(v, 0.5, 0.66),
          child: Align(
            alignment: Alignment.lerp(Alignment.centerLeft, Alignment.center, abre)!,
            child: Text(origem.nome!,
                maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle.lerp(linha, titulo, abre)),
          ),
        ),
      ),
    );
  }
}

class _Janela extends CustomClipper<Rect> {
  const _Janela(this.rect);
  final Rect rect;
  @override
  Rect getClip(Size size) => rect;
  @override
  bool shouldReclip(_Janela old) => old.rect != rect;
}

/// Contorno de marca da peça enquanto ela cresce, com o filete em cima.
class _Contorno extends CustomPainter {
  const _Contorno(this.rect, this.cor);
  final Rect rect;
  final Color cor;
  @override
  void paint(Canvas canvas, Size size) {
    if (cor.a == 0) return;
    canvas.drawRect(rect.deflate(0.5), Paint()..color = cor..style = PaintingStyle.stroke);
    canvas.drawRect(Rect.fromLTWH(rect.left, rect.top, rect.width, 3), Paint()..color = cor);
  }

  @override
  bool shouldRepaint(_Contorno old) => old.rect != rect || old.cor != cor;
}

/// Completa quando a tela terminou de entrar: abrir outra coisa por cima antes
/// disso atropela a animação.
Future<void> telaAssentada(BuildContext context) {
  final a = ModalRoute.of(context)?.animation;
  if (a == null || a.status != AnimationStatus.forward) return Future.value();
  final fim = Completer<void>();
  void ouvir(AnimationStatus s) {
    if (s == AnimationStatus.forward) return;
    a.removeStatusListener(ouvir);
    fim.complete();
  }

  a.addStatusListener(ouvir);
  return fim.future;
}
