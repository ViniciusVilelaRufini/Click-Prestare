import 'package:click/theme/app_theme.dart';
import 'package:click/widgets/app/abertura_toque.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// A tela nova nasce da peça tocada e volta para ela.
void main() {
  const destino = Scaffold(body: Center(child: Text('destino')));

  Widget app({
    EstiloAbertura estilo = EstiloAbertura.botao,
    TargetPlatform plataforma = TargetPlatform.android,
    bool semMovimento = false,
    bool dupla = false,
  }) =>
      MaterialApp(
        theme: AppTheme.light().copyWith(platform: plataforma),
        builder: (c, filho) =>
            MediaQuery(data: MediaQuery.of(c).copyWith(disableAnimations: semMovimento), child: filho!),
        home: Scaffold(
          body: Align(
            alignment: const Alignment(0, 0.5),
            child: PontoDeAbertura(
              estilo: estilo,
              nome: 'Mudanças',
              icone: const Icon(Icons.add),
              builder: (context, origem) => SizedBox(
                width: 200,
                height: 60,
                child: ElevatedButton(
                  onPressed: () {
                    final o = origem();
                    Navigator.push(context, rotaDoToque(o, (_) => dupla ? const Scaffold(body: Text('lista')) : destino));
                    if (dupla) Navigator.push(context, RotaAbertura(origem: o!, porCima: true, builder: (_) => destino));
                  },
                  child: const Text('abrir'),
                ),
              ),
            ),
          ),
        ),
      );

  Rect janela(WidgetTester t) {
    final f = find.byWidgetPredicate((w) => w is ClipRect && w.clipper.runtimeType.toString() == '_Janela');
    return t.widget<ClipRect>(f.last).clipper!.getClip(Size.zero);
  }

  for (final estilo in EstiloAbertura.values) {
    testWidgets('${estilo.name}: nasce da peça, enche a tela e volta para ela', (t) async {
      await t.pumpWidget(app(estilo: estilo));
      final peca = t.getRect(find.byType(ElevatedButton));
      await t.tap(find.text('abrir'));
      await t.pump();
      await t.pump(const Duration(milliseconds: 1));
      expect((janela(t).center - peca.center).distance, lessThan(1));
      expect(janela(t).width, closeTo(200, 1));

      await t.pump(const Duration(milliseconds: 220));
      expect(janela(t).width, inExclusiveRange(200, 800));
      await t.pumpAndSettle();
      expect(janela(t), const Rect.fromLTWH(0, 0, 800, 600));
      expect(find.byIcon(Icons.add), findsNothing);

      Navigator.pop(t.element(find.text('destino')));
      await t.pump();
      await t.pump(const Duration(milliseconds: 379));
      expect((janela(t).center - peca.center).distance, lessThan(2));
      await t.pumpAndSettle();
      expect(find.text('destino'), findsNothing);
      expect(t.takeException(), isNull);
    });
  }

  testWidgets('tela girada antes da volta: não encolhe para um lugar errado', (t) async {
    addTearDown(t.view.reset);
    await t.pumpWidget(app());
    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    t.view.physicalSize = const Size(1200, 2400);
    await t.pumpAndSettle();
    Navigator.pop(t.element(find.text('destino')));
    await t.pump();
    await t.pump(const Duration(milliseconds: 200));
    expect(janela(t).size, const Size(400, 800));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
  });

  testWidgets('movimento reduzido: abre direto', (t) async {
    await t.pumpWidget(app(semMovimento: true));
    await t.tap(find.text('abrir'));
    await t.pump();
    await t.pump(const Duration(milliseconds: 1));
    expect(janela(t), const Rect.fromLTWH(0, 0, 800, 600));
    await t.pumpAndSettle();
  });

  testWidgets('iPhone: arrastar da borda volta', (t) async {
    await t.pumpWidget(app(plataforma: TargetPlatform.iOS));
    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    await t.dragFrom(const Offset(5, 300), const Offset(600, 0));
    await t.pumpAndSettle();
    expect(find.text('destino'), findsNothing);
    expect(find.text('abrir'), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('Liberar: cadastro cobre a lista e, ao voltar, a lista fica', (t) async {
    await t.pumpWidget(app(dupla: true));
    await t.tap(find.text('abrir'));
    await t.pumpAndSettle();
    expect(find.text('destino'), findsOneWidget);
    Navigator.pop(t.element(find.text('destino')));
    await t.pump();
    await t.pump(const Duration(milliseconds: 150));
    expect(t.getTopLeft(find.text('lista')).dx, 0, reason: 'a lista espera parada');
    await t.pumpAndSettle();
    expect(find.text('lista'), findsOneWidget);
    expect(find.text('destino'), findsNothing);
  });
}
