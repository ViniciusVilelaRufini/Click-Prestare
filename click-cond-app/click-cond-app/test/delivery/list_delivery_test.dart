import 'dart:convert';

import 'package:click/pages/shared/delivery/delivery_status_style.dart';
import 'package:click/pages/shared/delivery/list_delivery.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/widgets/app/press_scale.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  setUp(() {
    Singleton.instance.id_condominio = 11;
    Singleton.instance.id_apartamento = 22;
    ApiClient.tokenProvider = () => 'sessao-do-morador';
  });

  tearDown(() {
    ApiClient.restaurarPadroes();
    Singleton.instance.reset();
  });

  Map<String, dynamic> aviso(int id, String status, String estabelecimento,
          {String? observacao, String modo = 'UNIDADE'}) =>
      {
        'id': id,
        'status': status,
        'estabelecimento': estabelecimento,
        'modo_entrega': modo,
        'created_at': '2026-10-0${id}T12:00:00.000',
        if (observacao != null) 'observacao_morador': observacao,
      };

  testWidgets('separa ativas e histórico com contagens e mostra o pedido de resposta',
      (tester) async {
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([
          aviso(1, 'AGUARDANDO_AUTORIZACAO', 'Mercado Bom Preço'),
          aviso(2, 'CHEGOU', 'Farmácia', modo: 'PORTARIA', observacao: 'Remédio'),
          aviso(3, 'CONCLUIDA', 'Pizzaria'),
        ]),
        200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    expect(find.text('ATIVAS (2)'), findsOneWidget);
    expect(find.text('HISTÓRICO (1)'), findsOneWidget);
    expect(find.text('A portaria aguarda sua resposta'), findsOneWidget);
    expect(find.textContaining('Mercado Bom Preço'), findsOneWidget);
    expect(find.text('Farmácia'), findsOneWidget);
    expect(find.text('Na portaria'), findsOneWidget);
    expect(find.text('Remédio'), findsOneWidget);
    expect(find.text('Pizzaria'), findsNothing);
    expect(tester.getSemantics(find.text('Farmácia')),
        isSemantics(isButton: true, hasTapAction: true));
    expect(tester.getSemantics(find.text('A portaria aguarda sua resposta')),
        isSemantics(isButton: true, hasTapAction: true));

    await tester.tap(find.text('HISTÓRICO (1)'));
    await tester.pumpAndSettle();
    expect(find.text('Pizzaria'), findsOneWidget);
    // Card do histórico: desfecho + quando numa linha, modo na linha de
    // baixo, sem chips nem selo.
    expect(find.textContaining('Concluída '), findsOneWidget);
    expect(find.text('Na unidade'), findsOneWidget);
    expect(find.byType(DeliveryStatusBadge), findsNothing);
    expect(tester.getSemantics(find.text('Pizzaria')),
        isSemantics(isButton: true, hasTapAction: true));
  });

  testWidgets('não mostra o pedido de resposta quando nada aguarda o morador',
      (tester) async {
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([aviso(1, 'AGENDADA', 'Padaria')]), 200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    expect(find.text('ATIVAS (1)'), findsOneWidget);
    expect(find.text('HISTÓRICO (0)'), findsOneWidget);
    expect(find.text('A portaria aguarda sua resposta'), findsNothing);
    expect(find.text('Padaria'), findsOneWidget);
  });

  testWidgets('autorizar pelo destaque envia AUTORIZADA e recarrega a lista',
      (tester) async {
    var gets = 0;
    Map<String, dynamic>? enviado;
    ApiClient.client = MockClient((req) async {
      if (req.method == 'PATCH') {
        enviado = jsonDecode(req.body) as Map<String, dynamic>;
        return http.Response(jsonEncode({'id': 1, 'status': 'AUTORIZADA'}), 200);
      }
      gets++;
      return http.Response(
          jsonEncode([
            aviso(1, gets == 1 ? 'AGUARDANDO_AUTORIZACAO' : 'AUTORIZADA',
                'Mercado'),
          ]),
          200);
    });

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();

    expect(enviado, {'status': 'AUTORIZADA'});
    expect(gets, 2);
    expect(find.text('Entrega autorizada.'), findsOneWidget);
    expect(find.text('A portaria aguarda sua resposta'), findsNothing);
  });

  testWidgets('recusar pelo destaque pede confirmação antes de enviar',
      (tester) async {
    Map<String, dynamic>? enviado;
    ApiClient.client = MockClient((req) async {
      if (req.method == 'PATCH') {
        enviado = jsonDecode(req.body) as Map<String, dynamic>;
        return http.Response(jsonEncode({'id': 1, 'status': 'RECUSADA'}), 200);
      }
      return http.Response(
          jsonEncode([aviso(1, 'AGUARDANDO_AUTORIZACAO', 'Mercado')]), 200);
    });

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();
    await tester.tap(find.text('RECUSAR'));
    await tester.pumpAndSettle();
    expect(enviado, isNull);
    await tester.tap(find.text('Sim'));
    await tester.pumpAndSettle();

    expect(enviado, {'status': 'RECUSADA', 'motivo': 'Recusada pelo morador.'});
  });

  group('entregador no portão', () {
    Map<String, dynamic> noPortao(int id, String status, {String statusPedido = 'pendente'}) => {
          ...aviso(id, status, 'iFood'),
          'origem': 'autoatendimento',
          'pedido_portao': {
            'nome': 'Carlos Souza',
            'plataforma': 'iFood',
            'foto': 'https://bucket.test/delivery-portao/selfie.jpg',
            'status': statusPedido,
            'portao': 'Portão social',
          },
        };

    testWidgets('destaque com a selfie e as respostas do portão', (tester) async {
      ApiClient.client = MockClient((_) async =>
          http.Response(jsonEncode([noPortao(1, 'AGUARDANDO_AUTORIZACAO')]), 200));

      await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
      await tester.pumpAndSettle();

      expect(find.text('Entregador no portão'), findsOneWidget);
      expect(find.text('A portaria aguarda sua resposta'), findsNothing);
      expect(find.byKey(const Key('delivery-selfie-lista')), findsOneWidget);
      expect(find.text('LIBERAR ENTRADA'), findsOneWidget);
      expect(find.text('VOU BUSCAR'), findsOneWidget);
      expect(find.text('RECUSAR'), findsOneWidget);
      expect(find.text('AUTORIZAR'), findsNothing);
    });

    testWidgets('vou buscar pelo destaque envia RETIRADA_NA_PORTARIA', (tester) async {
      Map<String, dynamic>? enviado;
      ApiClient.client = MockClient((req) async {
        if (req.method == 'PATCH') {
          enviado = jsonDecode(req.body) as Map<String, dynamic>;
          return http.Response(jsonEncode({'id': 1, 'status': 'RETIRADA_NA_PORTARIA'}), 200);
        }
        return http.Response(jsonEncode([noPortao(1, 'AGUARDANDO_AUTORIZACAO')]), 200);
      });

      await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
      await tester.pumpAndSettle();
      await tester.tap(find.text('VOU BUSCAR'));
      await tester.pumpAndSettle();

      expect(enviado, {'status': 'RETIRADA_NA_PORTARIA'});
      expect(find.text('Avisamos o entregador que você vai buscar.'), findsOneWidget);
    });

    testWidgets('card comum e do histórico trocam o ícone pela selfie', (tester) async {
      ApiClient.client = MockClient((_) async => http.Response(
          jsonEncode([
            noPortao(1, 'AUTORIZADA', statusPedido: 'liberado'),
            noPortao(2, 'CONCLUIDA', statusPedido: 'liberado'),
            aviso(3, 'CHEGOU', 'Farmácia'),
          ]),
          200));

      await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
      await tester.pumpAndSettle();
      // Ativas: o autorizado do portão tem selfie; o da farmácia, não.
      expect(find.byKey(const Key('delivery-selfie-lista')), findsOneWidget);

      await tester.tap(find.text('HISTÓRICO (1)'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('delivery-selfie-lista')), findsOneWidget);
    });

    testWidgets('cabe em tela estreita no tema escuro', (tester) async {
      tester.view.physicalSize = const Size(320 * 3, 640 * 3);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      ApiClient.client = MockClient((_) async =>
          http.Response(jsonEncode([noPortao(1, 'AGUARDANDO_AUTORIZACAO')]), 200));

      await tester.pumpWidget(MaterialApp(theme: ThemeData.dark(), home: const ListDelivery()));
      await tester.pumpAndSettle();

      expect(tester.takeException(), isNull);
      expect(find.text('LIBERAR ENTRADA'), findsOneWidget);
    });
  });

  testWidgets('estados vazios por aba', (tester) async {
    ApiClient.client =
        MockClient((_) async => http.Response(jsonEncode([]), 200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    expect(find.text('NENHUMA ENTREGA EM ANDAMENTO'), findsOneWidget);
    // Com o FAB na tela, o vazio não repete o botão "Avisar entrega".
    expect(find.text('AVISAR ENTREGA'), findsOneWidget);
    expect(find.byType(FloatingActionButton), findsOneWidget);
    await tester.tap(find.text('HISTÓRICO (0)'));
    await tester.pumpAndSettle();
    expect(find.text('NENHUMA ENTREGA NO HISTÓRICO'), findsOneWidget);
  });

  testWidgets('embutida sem app bar e sem FAB continua montando as abas',
      (tester) async {
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([aviso(1, 'AGENDADA', 'Padaria')]), 200));

    await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: ListDelivery(hideAppBar: true, showFab: false))));
    await tester.pumpAndSettle();

    expect(find.text('ATIVAS (1)'), findsOneWidget);
    expect(find.byType(FloatingActionButton), findsNothing);
  });
  testWidgets('cabe em tela estreita no tema escuro sem estourar o layout',
      (tester) async {
    tester.view.physicalSize = const Size(320 * 3, 640 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([
          aviso(1, 'AGUARDANDO_AUTORIZACAO', 'Supermercado com nome bem comprido'),
          aviso(2, 'RETIRADA_NA_PORTARIA', 'Loja de departamentos muito longa',
              modo: 'PORTARIA', observacao: 'Deixar com o porteiro da noite, obrigado'),
        ]),
        200));

    await tester.pumpWidget(MaterialApp(
        theme: ThemeData.dark(), home: const ListDelivery()));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('A portaria aguarda sua resposta'), findsOneWidget);
  });
  testWidgets('sem FAB, o vazio das ativas oferece o botão "Avisar entrega"',
      (tester) async {
    ApiClient.client =
        MockClient((_) async => http.Response(jsonEncode([]), 200));

    await tester.pumpWidget(
        const MaterialApp(home: ListDelivery(showFab: false)));
    await tester.pumpAndSettle();

    expect(find.byType(FloatingActionButton), findsNothing);
    expect(find.text('AVISAR ENTREGA'), findsOneWidget);
  });

  testWidgets('título do card tem a linha inteira, sem dividir com o selo',
      (tester) async {
    tester.view.physicalSize = const Size(360 * 3, 720 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([aviso(1, 'AGENDADA', 'Teste UI Hamburgueria')]), 200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    final titulo = find.text('Teste UI Hamburgueria');
    final selo = find.text('Agendada');
    expect(titulo, findsOneWidget);
    expect(selo, findsOneWidget);
    // O selo fica abaixo do título (linha própria), não ao lado.
    expect(tester.getRect(selo).top,
        greaterThanOrEqualTo(tester.getRect(titulo).bottom));
    final text = tester.widget<Text>(titulo);
    expect(text.maxLines, 2);
  });
  testWidgets('resumo no topo das ativas e cabeçalhos de dia nas duas abas',
      (tester) async {
    final agora = DateTime.now().toIso8601String();
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([
          {...aviso(1, 'AGUARDANDO_AUTORIZACAO', 'Mercado'), 'created_at': agora},
          {...aviso(2, 'CHEGOU', 'Farmácia'), 'created_at': agora},
          aviso(3, 'CONCLUIDA', 'Pizzaria'),
          aviso(4, 'CANCELADA', 'Padaria'),
        ]),
        200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    expect(find.text('1 aguardando você'), findsOneWidget);
    expect(find.text('1 em andamento'), findsOneWidget);
    expect(find.text('1 concluída'), findsOneWidget);
    expect(find.text('HOJE'), findsOneWidget);

    await tester.tap(find.text('HISTÓRICO (2)'));
    await tester.pumpAndSettle();
    for (final id in [3, 4]) {
      final label = deliveryDayLabel(DateTime.parse('2026-10-0${id}T12:00:00'));
      expect(find.text(label.toUpperCase()), findsOneWidget, reason: label);
    }
  });

  testWidgets('o resumo esconde as contagens zeradas', (tester) async {
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([aviso(1, 'AGENDADA', 'Padaria')]), 200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('delivery-summary')), findsOneWidget);
    expect(find.text('1 em andamento'), findsOneWidget);
    expect(find.textContaining('concluída'), findsNothing);
  });

  testWidgets('card encolhe levemente ao ser pressionado', (tester) async {
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([aviso(1, 'AGENDADA', 'Padaria')]), 200));

    await tester.pumpWidget(const MaterialApp(home: ListDelivery()));
    await tester.pumpAndSettle();

    final gesture =
        await tester.startGesture(tester.getCenter(find.text('Padaria')));
    await tester.pumpAndSettle();
    // Um PressScale só: dois aninhados encolheriam o card em dobro.
    final efeito = find.ancestor(
        of: find.text('Padaria'), matching: find.byType(PressScale));
    expect(efeito, findsOneWidget);
    double escala() => tester
        .widget<Transform>(find
            .descendant(of: efeito, matching: find.byType(Transform))
            .first)
        .transform
        .storage[0];
    expect(escala(), closeTo(0.96, 0.0001));
    await gesture.cancel();
    await tester.pumpAndSettle();
    expect(escala(), closeTo(1, 0.0001));
  });
  testWidgets('card do histórico cabe em tela estreita no tema escuro',
      (tester) async {
    tester.view.physicalSize = const Size(320 * 3, 640 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    ApiClient.client = MockClient((_) async => http.Response(
        jsonEncode([
          {
            ...aviso(1, 'RECUSADA', 'Hamburgueria com nome bem comprido'),
            'motivo': 'Entregador sem identificação na portaria do prédio',
          },
        ]),
        200));

    await tester.pumpWidget(
        MaterialApp(theme: ThemeData.dark(), home: const ListDelivery()));
    await tester.pumpAndSettle();
    await tester.tap(find.textContaining('HISTÓRICO'));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.textContaining('Recusada '), findsOneWidget);
    expect(find.textContaining('Entregador sem identificação'), findsOneWidget);
  });
}
