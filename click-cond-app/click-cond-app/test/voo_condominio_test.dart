import 'package:click/theme/app_theme.dart';
import 'package:click/widgets/app/voo_condominio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

const _estilo = TextStyle(fontSize: 16, height: 1.2);

Widget _lado({required bool capa, String? etiqueta = 'condominio-1-2'}) {
  final foto = ColoredBox(key: Key(capa ? 'foto-capa' : 'foto-cartao'), color: Colors.blue);
  return LadoCondominio(
    etiqueta: etiqueta,
    capa: capa,
    nome: 'Boa vista',
    estiloNome: _estilo,
    foto: foto,
    detalhe: Text(capa ? 'detalhe capa' : 'detalhe cartão'),
    acao: capa ? const Text('ação') : null,
    child: SizedBox(
      height: capa ? 200 : 90,
      child: Stack(children: [
        Positioned(
          left: 1,
          top: 3,
          width: capa ? 300 : MedidasCondominio.larguraFoto,
          height: 80,
          child: MascaraCondominio(t: capa ? 1 : 0, child: foto),
        ),
      ]),
    ),
  );
}

void main() {
  late GlobalKey<NavigatorState> nav;

  Future<void> abrir(WidgetTester t, TargetPlatform p, {String? etiqueta = 'condominio-1-2', bool reduzir = false}) async {
    nav = GlobalKey<NavigatorState>();
    await t.pumpWidget(MaterialApp(
      navigatorKey: nav,
      theme: AppTheme.light().copyWith(platform: p),
      builder: (c, filho) =>
          MediaQuery(data: MediaQuery.of(c).copyWith(disableAnimations: reduzir), child: filho!),
      home: Scaffold(
        body: Column(children: [const SizedBox(height: 350), _lado(capa: false, etiqueta: etiqueta)]),
        bottomNavigationBar: const BarraFixaNaTroca(child: SizedBox(height: 58, child: Text('barra'))),
      ),
    ));
    nav.currentState!.push(RotaCondominio(
      builder: (_) => Scaffold(
        body: Column(children: [const SizedBox(height: 60), _lado(capa: true, etiqueta: etiqueta)]),
        bottomNavigationBar: const BarraFixaNaTroca(child: SizedBox(height: 58, child: Text('barra'))),
      ),
    ));
    await t.pump();
    await t.pump();
  }

  for (final p in [TargetPlatform.android, TargetPlatform.iOS]) {
    testWidgets('$p: o cartão sobe abrindo até virar a capa, e volta', (t) async {
      await abrir(t, p);
      await t.pump(const Duration(milliseconds: 120));
      final inicio = t.getRect(find.byKey(const Key('foto-cartao')).last);
      await t.pump(const Duration(milliseconds: 120));
      final meio = t.getRect(find.byKey(const Key('foto-cartao')).last);
      expect(meio.top, lessThan(inicio.top));
      expect(meio.width, greaterThan(inicio.width));
      expect(meio.top, inExclusiveRange(63, 353));
      expect(t.takeException(), isNull);
      await t.pumpAndSettle();
      expect(t.getRect(find.byKey(const Key('foto-capa'))).top, 63);

      nav.currentState!.pop();
      await t.pump();
      await t.pump(const Duration(milliseconds: 200));
      expect(t.takeException(), isNull);
      await t.pumpAndSettle();
      expect(t.getRect(find.byKey(const Key('foto-cartao'))).top, 353);
      expect(find.byKey(const Key('foto-capa')), findsNothing);
    });
  }

  testWidgets('sem par (etiqueta nula) e com "reduzir movimento" a tela abre normal', (t) async {
    await abrir(t, TargetPlatform.android, etiqueta: null, reduzir: true);
    await t.pumpAndSettle();
    expect(find.byKey(const Key('foto-capa')), findsOneWidget);
    expect(t.takeException(), isNull);
  });

  testWidgets('iPhone: arrastar da borda volta para a lista', (t) async {
    await abrir(t, TargetPlatform.iOS);
    await t.pumpAndSettle();
    final dedo = await t.startGesture(const Offset(5, 300));
    await dedo.moveBy(const Offset(200, 0));
    await t.pump();
    await dedo.moveBy(const Offset(300, 0));
    await t.pump();
    expect(t.getTopLeft(find.byKey(const Key('foto-capa'))).dx, greaterThan(100));
    await dedo.up();
    await t.pumpAndSettle();
    expect(find.byKey(const Key('foto-capa')), findsNothing);
    expect(find.byKey(const Key('foto-cartao')), findsOneWidget);
  });
}
