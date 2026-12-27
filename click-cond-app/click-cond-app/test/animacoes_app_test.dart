import 'package:click/theme/app_theme.dart';
import 'package:click/theme/transicao_tela.dart';
import 'package:click/widgets/app/abas_animadas.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/entrada_cascata.dart';
import 'package:click/widgets/app/press_scale.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

double _escala(WidgetTester t) => t
    .widget<Transform>(find.descendant(of: find.byType(PressScale), matching: find.byType(Transform)).first)
    .transform
    .storage[0];

void main() {
  Widget tela(Widget filho, {bool reduzir = false}) => MaterialApp(
        home: Builder(
          builder: (c) => MediaQuery(
            data: MediaQuery.of(c).copyWith(disableAnimations: reduzir),
            child: Scaffold(body: Center(child: filho)),
          ),
        ),
      );

  group('PressScale no AppButton', () {
    testWidgets('toque rápido encolhe até o fim, volta e clica uma vez', (tester) async {
      var cliques = 0;
      await tester.pumpWidget(tela(AppButton(label: 'ok', onPressed: () => cliques++)));
      await tester.tap(find.byType(AppButton));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 90));
      expect(_escala(tester), closeTo(0.94, 0.001));
      await tester.pumpAndSettle();
      expect(_escala(tester), closeTo(1, 0.0001));
      expect(cliques, 1);
    });

    testWidgets('segurar mantém; arrastar solta', (tester) async {
      await tester.pumpWidget(tela(AppButton(label: 'ok', onPressed: () {})));
      final dedo = await tester.startGesture(tester.getCenter(find.byType(AppButton)));
      await tester.pumpAndSettle();
      expect(_escala(tester), closeTo(0.94, 0.001));
      await dedo.moveBy(const Offset(0, 60));
      await tester.pumpAndSettle();
      expect(_escala(tester), closeTo(1, 0.0001));
      await dedo.up();
    });

    testWidgets('desabilitado e "reduzir movimento" não mexem', (tester) async {
      for (final w in [
        tela(const AppButton(label: 'ok', onPressed: null)),
        tela(AppButton(label: 'ok', onPressed: () {}), reduzir: true),
      ]) {
        await tester.pumpWidget(w);
        final dedo = await tester.startGesture(tester.getCenter(find.byType(AppButton)));
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 100));
        expect(_escala(tester), 1);
        await dedo.up();
        await tester.pumpAndSettle();
      }
    });
  });

  group('AbasAnimadas', () {
    testWidgets('a antiga sai enquanto a nova entra; o que foi digitado fica', (tester) async {
      Widget abas(int i, {bool reduzir = false}) =>
          tela(AbasAnimadas(index: i, children: const [TextField(), Text('dois')]), reduzir: reduzir);
      await tester.pumpWidget(abas(0));
      await tester.enterText(find.byType(TextField), 'oi');
      final parada = tester.getTopLeft(find.byType(TextField)).dx;
      await tester.pumpWidget(abas(1));
      await tester.pump(const Duration(milliseconds: 60));
      expect(tester.getTopLeft(find.byType(TextField)).dx, lessThan(parada));
      expect(tester.getTopLeft(find.text('dois')).dx, greaterThan(parada));
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(find.text('dois')).dx, parada);
      expect(find.byType(TextField), findsNothing); // escondida, mas montada
      await tester.pumpWidget(abas(0));
      await tester.pumpAndSettle();
      expect(find.text('oi'), findsOneWidget);
      await tester.pumpWidget(abas(1, reduzir: true));
      await tester.pump();
      expect(tester.getTopLeft(find.text('dois')).dx, parada);
    });
  });

  testWidgets('cascata: a primeira aparece antes da segunda e as duas assentam', (tester) async {
    await tester.pumpWidget(tela(const Column(children: [
      EntradaCascata(ordem: 0, child: Text('a')),
      EntradaCascata(ordem: 6, child: Text('b')),
    ])));
    double op(String t) => tester
        .widget<FadeTransition>(find.ancestor(of: find.text(t), matching: find.byType(FadeTransition)).first)
        .opacity
        .value;
    await tester.pump(const Duration(milliseconds: 200));
    expect(op('a'), greaterThan(op('b')));
    await tester.pumpAndSettle();
    expect((op('a'), op('b')), (1, 1));
  });

  testWidgets('troca de tela: a nova entra inteira pela direita e o voltar funciona', (tester) async {
    for (final p in [TargetPlatform.android, TargetPlatform.iOS]) {
      final nav = GlobalKey<NavigatorState>();
      await tester.pumpWidget(MaterialApp(
        key: ValueKey(p),
        navigatorKey: nav,
        theme: AppTheme.light().copyWith(platform: p),
        home: const Scaffold(body: Text('um')),
      ));
      nav.currentState!.push(MaterialPageRoute(builder: (_) => const Scaffold(body: Text('dois'))));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 60));
      expect(tester.getTopLeft(find.text('dois')).dx, greaterThan(100));
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(find.text('dois')).dx, 0);
      nav.currentState!.pop();
      await tester.pumpAndSettle();
      expect(find.text('um'), findsOneWidget);
      expect(find.text('dois'), findsNothing);
    }
  });

  test('Android usa a transição do app e o iPhone mantém a nativa (gesto de voltar)', () {
    for (final t in [AppTheme.light(), AppTheme.dark()]) {
      final b = t.pageTransitionsTheme.builders;
      expect(b[TargetPlatform.android], isA<TransicaoTela>());
      expect(b[TargetPlatform.iOS], isA<CupertinoPageTransitionsBuilder>());
    }
  });
}
