import 'dart:async';

import 'package:click/pages/shared/configuracoes/configuracoes_view.dart';
import 'package:click/pages/shared/configuracoes/reconhecimento_facial_page.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:package_info_plus/package_info_plus.dart';

/// Tela "Reconhecimento facial" (decisão do dono, 16/12): o titular autoriza ou
/// revoga a biometria a qualquer momento.
///
/// O que estes testes protegem:
///  1. Revogar apaga a foto do reconhecimento e tira o rosto dos faciais: só
///     acontece depois do "Revogar" na confirmação, nunca no primeiro toque.
///  2. Erro do servidor não muda o estado mostrado (a tela não pode dizer
///     "autorizado" quando o servidor não gravou).
///  3. Sem clique duplo enquanto envia.
void main() {
  setUp(() {
    final view = TestWidgetsFlutterBinding.ensureInitialized().platformDispatcher.views.first;
    view.physicalSize = const Size(1000, 3000);
    view.devicePixelRatio = 1.0;
  });
  tearDown(() {
    final view = TestWidgetsFlutterBinding.ensureInitialized().platformDispatcher.views.first;
    view.resetPhysicalSize();
    view.resetDevicePixelRatio();
  });

  const autorizado = {'respondida': true, 'aceita': true};
  const naoAutorizado = {'respondida': true, 'aceita': false};
  const semResposta = {'respondida': false, 'aceita': false};

  Future<void> montar(
    WidgetTester t, {
    Map? situacao,
    Future<Map?> Function()? carregar,
    Future<bool> Function(bool)? responder,
  }) async {
    await t.pumpWidget(MaterialApp(
      home: ReconhecimentoFacialPage(
        carregar: carregar ?? () async => situacao,
        responder: responder ?? (_) async => true,
      ),
    ));
    await t.pumpAndSettle();
  }

  // O AppButton mostra o rótulo em maiúsculas.
  final btnAutorizar = find.text('AUTORIZAR O RECONHECIMENTO FACIAL');
  final btnRevogar = find.text('REVOGAR A AUTORIZAÇÃO');

  bool habilitado(WidgetTester t, Key k) =>
      t.widget<InkWell>(find.descendant(of: find.byKey(k), matching: find.byType(InkWell))).onTap != null;

  group('mostra Autorizado / Não autorizado / ainda não respondeu', () {
    testWidgets('autorizado', (t) async {
      await montar(t, situacao: autorizado);
      expect(find.text('Autorizado: seu rosto pode abrir a portaria pelo reconhecimento facial (se você tiver cadastro de morador)'), findsOneWidget);
      expect(btnRevogar, findsOneWidget);
      expect(btnAutorizar, findsNothing);
    });

    testWidgets('não autorizado', (t) async {
      await montar(t, situacao: naoAutorizado);
      expect(find.text('Não autorizado'), findsOneWidget);
      expect(btnAutorizar, findsOneWidget);
      expect(btnRevogar, findsNothing);
    });

    testWidgets('ainda não respondeu', (t) async {
      await montar(t, situacao: semResposta);
      expect(find.text('Você ainda não respondeu'), findsOneWidget);
      expect(btnAutorizar, findsOneWidget);
    });

    testWidgets('sem rede: avisa e tenta de novo', (t) async {
      var chamadas = 0;
      await montar(t, carregar: () async => ++chamadas == 1 ? null : autorizado);
      expect(find.text('Não foi possível carregar agora'), findsOneWidget);
      expect(btnAutorizar, findsNothing);
      expect(btnRevogar, findsNothing);
      await t.tap(find.text('TENTAR DE NOVO'));
      await t.pumpAndSettle();
      expect(chamadas, 2);
      expect(btnRevogar, findsOneWidget);
    });

    testWidgets('informa finalidade, que é opcional, que dá para mudar e que PIN e portaria continuam', (t) async {
      await montar(t, situacao: semResposta);
      expect(find.textContaining('abrir a portaria'), findsWidgets);
      expect(find.textContaining('opcional'), findsWidgets);
      expect(find.textContaining('a qualquer momento'), findsWidgets);
      expect(find.textContaining('PIN'), findsWidgets);
      expect(find.text('Política de privacidade'), findsOneWidget);
    });
  });

  testWidgets('revogar pede confirmação e só chama responder(false) depois do Revogar', (t) async {
    final chamadas = <bool>[];
    await montar(t, situacao: autorizado, responder: (v) async {
      chamadas.add(v);
      return true;
    });
    await t.tap(btnRevogar);
    await t.pumpAndSettle();
    expect(
      find.text('A foto do reconhecimento será apagada e o rosto do seu cadastro de morador, se houver, '
          'será retirado dos faciais do condomínio. Para voltar a usar, autorize de novo e envie uma foto nova em Perfil > Editar.'),
      findsOneWidget,
    );
    expect(chamadas, isEmpty);
    await t.tap(find.text('REVOGAR'));
    await t.pumpAndSettle();
    expect(chamadas, [false]);
    // Fecha o aviso de sucesso.
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Não autorizado'), findsOneWidget);
    expect(btnAutorizar, findsOneWidget);
  });

  testWidgets('Cancelar não chama nada', (t) async {
    final chamadas = <bool>[];
    await montar(t, situacao: autorizado, responder: (v) async {
      chamadas.add(v);
      return true;
    });
    await t.tap(btnRevogar);
    await t.pumpAndSettle();
    await t.tap(find.text('CANCELAR'));
    await t.pumpAndSettle();
    expect(chamadas, isEmpty);
    expect(find.text('Autorizado: seu rosto pode abrir a portaria pelo reconhecimento facial (se você tiver cadastro de morador)'), findsOneWidget);
    expect(habilitado(t, const Key('rf-botao')), isTrue);
  });

  testWidgets('autorizar chama responder(true) e mostra o aviso da foto', (t) async {
    final chamadas = <bool>[];
    await montar(t, situacao: naoAutorizado, responder: (v) async {
      chamadas.add(v);
      return true;
    });
    await t.tap(btnAutorizar);
    await t.pumpAndSettle();
    expect(chamadas, [true]);
    expect(find.text('Autorizado. Se o seu cadastro estiver sem foto, envie uma em Perfil > Editar.'), findsOneWidget);
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Autorizado: seu rosto pode abrir a portaria pelo reconhecimento facial (se você tiver cadastro de morador)'), findsOneWidget);
  });

  testWidgets('erro mantém o estado e mostra mensagem', (t) async {
    await montar(t, situacao: naoAutorizado, responder: (_) async => false);
    await t.tap(btnAutorizar);
    await t.pumpAndSettle();
    expect(find.textContaining('Não foi possível salvar agora'), findsOneWidget);
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Não autorizado'), findsOneWidget);
    expect(btnAutorizar, findsOneWidget);
  });

  testWidgets('erro ao revogar também mantém o estado', (t) async {
    await montar(t, situacao: autorizado, responder: (_) async => false);
    await t.tap(btnRevogar);
    await t.pumpAndSettle();
    await t.tap(find.text('REVOGAR'));
    await t.pumpAndSettle();
    expect(find.textContaining('Não foi possível salvar agora'), findsOneWidget);
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(find.text('Autorizado: seu rosto pode abrir a portaria pelo reconhecimento facial (se você tiver cadastro de morador)'), findsOneWidget);
  });

  testWidgets('botão desabilitado enquanto envia', (t) async {
    final resposta = Completer<bool>();
    var chamadas = 0;
    await montar(t, situacao: naoAutorizado, responder: (_) {
      chamadas++;
      return resposta.future;
    });
    await t.tap(btnAutorizar);
    await t.pump();
    expect(habilitado(t, const Key('rf-botao')), isFalse);
    await t.tap(find.byKey(const Key('rf-botao')), warnIfMissed: false);
    await t.pump();
    expect(chamadas, 1);
    resposta.complete(true);
    await t.pumpAndSettle();
    await t.tap(find.text('OK'));
    await t.pumpAndSettle();
    expect(habilitado(t, const Key('rf-botao')), isTrue);
  });

  testWidgets('ConfiguracoesView tem o tile Reconhecimento facial na seção Conta e ele abre a tela', (t) async {
    PackageInfo.setMockInitialValues(
      appName: 'click',
      packageName: 'click',
      version: '1',
      buildNumber: '1',
      buildSignature: '',
    );
    await t.pumpWidget(const MaterialApp(home: ConfiguracoesView(condominio: {'id': 1, 'nome': 'Teste'})));
    await t.pumpAndSettle();
    final tile = find.text('Reconhecimento facial');
    expect(tile, findsOneWidget);
    // Na seção "Conta": depois do título dela e antes da "Sobre".
    final y = t.getTopLeft(tile).dy;
    expect(y, greaterThan(t.getTopLeft(find.text('CONTA')).dy));
    expect(y, lessThan(t.getTopLeft(find.text('SOBRE')).dy));
    await t.tap(tile);
    await t.pump();
    await t.pump(const Duration(milliseconds: 400));
    expect(find.byType(ReconhecimentoFacialPage), findsOneWidget);
  });
}
