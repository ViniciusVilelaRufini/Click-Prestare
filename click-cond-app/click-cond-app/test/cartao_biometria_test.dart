import 'package:click/pages/shared/configuracoes/cartao_biometria.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// Cartão "Reconhecimento facial" do Perfil > Editar (pedido do dono, 17/12): o
/// titular autoriza ou nega a biometria ali mesmo, ao lado da foto, sem abrir
/// outra tela.
///
/// O que estes testes protegem:
///  1. Negar apaga a foto do reconhecimento e tira o rosto dos faciais: só
///     acontece depois do "Negar" na confirmação, nunca no primeiro toque.
///  2. Erro do servidor não muda o estado mostrado.
///  3. A tela do perfil fica sabendo da mudança (relê a foto).
void main() {
  setUp(() {
    final view = TestWidgetsFlutterBinding.ensureInitialized().platformDispatcher.views.first;
    view.physicalSize = const Size(1000, 2000);
    view.devicePixelRatio = 1.0;
  });
  tearDown(() {
    final view = TestWidgetsFlutterBinding.ensureInitialized().platformDispatcher.views.first;
    view.resetPhysicalSize();
    view.resetDevicePixelRatio();
  });

  const autorizado = {'respondida': true, 'aceita': true};
  const negado = {'respondida': true, 'aceita': false};
  const semResposta = {'respondida': false, 'aceita': false};

  late List<bool> mudou;

  Future<void> montar(
    WidgetTester t, {
    Map? situacao,
    Future<Map?> Function()? carregar,
    Future<bool> Function(bool)? responder,
  }) async {
    mudou = [];
    await t.pumpWidget(MaterialApp(
      home: Scaffold(
        body: CartaoBiometria(
          carregar: carregar ?? () async => situacao,
          responder: responder ?? (_) async => true,
          aoMudar: (aceita) => mudou.add(aceita),
        ),
      ),
    ));
    await t.pumpAndSettle();
  }

  final btnAutorizar = find.byKey(const Key('cb-autorizar'));
  final btnNegar = find.byKey(const Key('cb-negar'));

  bool habilitado(WidgetTester t, Finder f) =>
      t.widget<InkWell>(find.descendant(of: f, matching: find.byType(InkWell))).onTap != null;

  group('situação e botões', () {
    testWidgets('autorizado: uma linha, só com Negar', (t) async {
      await montar(t, situacao: autorizado);
      expect(find.text('Autorizado'), findsOneWidget);
      expect(habilitado(t, btnNegar), isTrue);
      expect(btnAutorizar, findsNothing);
      expect(t.getSize(find.byType(CartaoBiometria)).height, lessThan(80));
    });

    testWidgets('negado: só com Autorizar, e diz que é opcional', (t) async {
      await montar(t, situacao: negado);
      expect(find.text('Não autorizado'), findsOneWidget);
      expect(habilitado(t, btnAutorizar), isTrue);
      expect(btnNegar, findsNothing);
      expect(find.textContaining('opcional'), findsOneWidget);
    });

    testWidgets('sem resposta: os dois ativos', (t) async {
      await montar(t, situacao: semResposta);
      expect(find.text('Você ainda não respondeu'), findsOneWidget);
      expect(habilitado(t, btnAutorizar), isTrue);
      expect(habilitado(t, btnNegar), isTrue);
    });

    testWidgets('sem rede: avisa e tenta de novo', (t) async {
      var chamadas = 0;
      await montar(t, carregar: () async => ++chamadas == 1 ? null : autorizado);
      expect(find.text('Não foi possível carregar agora'), findsOneWidget);
      expect(btnAutorizar, findsNothing);
      await t.tap(find.text('TENTAR DE NOVO'));
      await t.pumpAndSettle();
      expect(chamadas, 2);
      expect(find.text('Autorizado'), findsOneWidget);
    });

    testWidgets('diz que é opcional e que PIN e portaria continuam', (t) async {
      await montar(t, situacao: semResposta);
      expect(find.textContaining('opcional'), findsOneWidget);
      expect(find.textContaining('PIN'), findsOneWidget);
      expect(find.byTooltip('Saiba mais'), findsOneWidget);
    });
  });

  testWidgets('cabe em tela estreita com letra grande', (t) async {
    t.view.physicalSize = const Size(320, 640);
    for (final s in [autorizado, negado, semResposta]) {
      await t.pumpWidget(MaterialApp(
        key: UniqueKey(),
        home: MediaQuery(
          data: const MediaQueryData(size: Size(320, 640), textScaler: TextScaler.linear(1.5)),
          child: Scaffold(body: Padding(padding: const EdgeInsets.all(16), child: CartaoBiometria(carregar: () async => s))),
        ),
      ));
      await t.pumpAndSettle();
      expect(t.takeException(), isNull);
    }
  });

  testWidgets('negar pede confirmação e só chama responder(false) depois do Negar', (t) async {
    final chamadas = <bool>[];
    await montar(t, situacao: autorizado, responder: (v) async {
      chamadas.add(v);
      return true;
    });
    await t.tap(btnNegar);
    await t.pumpAndSettle();
    expect(find.textContaining('A foto do reconhecimento será apagada'), findsOneWidget);
    expect(chamadas, isEmpty);
    await t.tap(find.text('SIM, NEGAR'));
    await t.pumpAndSettle();
    expect(chamadas, [false]);
    expect(mudou, [false]);
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Não autorizado'), findsOneWidget);
  });

  testWidgets('Cancelar na confirmação não chama nada', (t) async {
    final chamadas = <bool>[];
    await montar(t, situacao: semResposta, responder: (v) async {
      chamadas.add(v);
      return true;
    });
    await t.tap(btnNegar);
    await t.pumpAndSettle();
    await t.tap(find.text('CANCELAR'));
    await t.pumpAndSettle();
    expect(chamadas, isEmpty);
    expect(mudou, isEmpty);
    expect(find.text('Você ainda não respondeu'), findsOneWidget);
  });

  testWidgets('autorizar chama responder(true), avisa da foto e avisa a tela', (t) async {
    final chamadas = <bool>[];
    await montar(t, situacao: negado, responder: (v) async {
      chamadas.add(v);
      return true;
    });
    await t.tap(btnAutorizar);
    await t.pumpAndSettle();
    expect(chamadas, [true]);
    expect(mudou, [true]);
    expect(find.text('Autorizado. Se o seu cadastro estiver sem foto, toque na foto acima para enviar uma.'), findsOneWidget);
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Autorizado'), findsOneWidget);
  });

  testWidgets('erro mantém o estado e não avisa a tela', (t) async {
    await montar(t, situacao: negado, responder: (_) async => false);
    await t.tap(btnAutorizar);
    await t.pumpAndSettle();
    expect(find.textContaining('Não foi possível salvar agora'), findsOneWidget);
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Não autorizado'), findsOneWidget);
    expect(mudou, isEmpty);
  });
}
