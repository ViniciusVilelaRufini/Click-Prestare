import 'dart:convert';

import 'package:click/pages/shared/interfone/pedido_portao.dart';
import 'package:click/services/firebase_service.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Map<String, dynamic> _pedido(String estado, {String? mensagem, String? por}) => {
      'id': 7,
      'estado': estado,
      'nome_falado': 'Carlos',
      'motivo': 'Entrega de móvel',
      'tipo': 'entrega',
      'mensagem': mensagem,
      'respondido_por_nome': por,
      'respondido_em': null,
      'portao_aberto': estado == 'autorizado',
    };

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<String> chamadas;
  late List<Map<String, dynamic>> corpos;
  late String estadoGet;
  late int statusPost;
  late int statusGet;

  /// Campos a mais na resposta do GET do pedido (ex.: `cadastrar`, `documento`, `empresa`).
  late Map<String, dynamic> extraGet;

  /// Campos a mais na resposta do responder (ex.: `cadastro_recusado`).
  late Map<String, dynamic> extraPost;

  setUp(() {
    chamadas = [];
    corpos = [];
    estadoGet = 'pendente';
    statusPost = 201;
    statusGet = 200;
    extraGet = {};
    extraPost = {};
    ApiClient.tokenProvider = () => 'sessao';
    ApiClient.client = MockClient((r) async {
      chamadas.add('${r.method} ${r.url.path}');
      if (r.method == 'POST') {
        corpos.add(jsonDecode(r.body) as Map<String, dynamic>);
        if (statusPost == 409) return http.Response(jsonEncode({'motivo': 'pedido_respondido'}), 409);
        final autorizar = corpos.last['decisao'] == 'autorizar';
        return http.Response(
            jsonEncode({..._pedido(autorizar ? 'autorizado' : 'negado', mensagem: corpos.last['mensagem'] as String?), ...extraPost}), 201);
      }
      if (statusGet != 200 && (r.method == 'GET' && (statusGet == 403 || chamadas.where((c) => c.startsWith('POST')).isNotEmpty))) {
        return http.Response('{}', statusGet);
      }
      return http.Response(jsonEncode({..._pedido(estadoGet, por: estadoGet == 'pendente' ? null : 'Ana'), ...extraGet}), 200);
    });
  });

  tearDown(ApiClient.restaurarPadroes);

  const push = {
    'type': 'interfone_pedido',
    'id': '7',
    'unidade': 'Apto 106',
    'condominio': 'Boa Vista',
    'portao': 'Portão social',
    'nome': 'Carlos',
    'motivo': 'Entrega de móvel',
    'tipo': 'entrega',
  };

  Future<void> abrir(WidgetTester tester, {Map<String, dynamic> dados = push}) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
            builder: (_) => PedidoPortaoPage(
              id: 7,
              inicial: PedidoPortao.doPush(dados),
              esperaAoFechar: const Duration(seconds: 3),
            ),
          )),
          child: const Text('abrir'),
        ),
      ),
    ));
    await tester.tap(find.text('abrir'));
    await tester.pumpAndSettle();
  }

  testWidgets('mostra nome e motivo e chama responder com autorizar', (tester) async {
    await abrir(tester);
    expect(find.text('NA PORTARIA: CARLOS'), findsOneWidget);
    expect(find.text('Entrega de móvel'), findsOneWidget);
    expect(find.text('Abre o portão uma vez'), findsOneWidget);

    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();

    expect(chamadas, contains('POST /api/interfone/pedidos/7/responder'));
    expect(corpos.single, {'decisao': 'autorizar'});
    expect(find.text('PORTÃO ABERTO'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('pedido sem cadastro (campo ausente) mantém "Abre o portão uma vez" e não mostra documento nem empresa',
      (tester) async {
    await abrir(tester);
    expect(find.text('Abre o portão uma vez'), findsOneWidget);
    expect(find.text('Libera a entrada e cadastra o visitante até o fim do dia'), findsNothing);
    expect(find.byKey(const Key('pedido-documento')), findsNothing);
    expect(find.byKey(const Key('pedido-empresa')), findsNothing);
  });

  testWidgets('pedido com cadastro no push: texto do Autorizar muda e mostra documento e empresa', (tester) async {
    await abrir(tester, dados: {
      ...push,
      'cadastrar': 'true',
      'consentimento_rosto': 'true',
      'documento': '12.345.678-9',
      'empresa': 'Móveis Rápidos',
    });
    expect(find.text('Libera a entrada e cadastra o visitante até o fim do dia'), findsOneWidget);
    expect(find.text('Abre o portão uma vez'), findsNothing);
    expect(find.text('Documento: 12.345.678-9'), findsOneWidget);
    expect(find.text('Empresa: Móveis Rápidos'), findsOneWidget);
    // O GET do pedido (sem os campos) não apaga o que o push trouxe.
    expect(chamadas, contains('GET /api/interfone/pedidos/7'));
  });

  testWidgets('pedido com cadastro vindo da API (sem o campo no push) também muda o texto', (tester) async {
    extraGet = {'cadastrar': true, 'consentimento_rosto': true, 'documento': null, 'empresa': 'Móveis Rápidos'};
    await abrir(tester);
    expect(find.text('Libera a entrada e cadastra o visitante até o fim do dia'), findsOneWidget);
    expect(find.byKey(const Key('pedido-documento')), findsNothing);
    expect(find.text('Empresa: Móveis Rápidos'), findsOneWidget);
  });

  testWidgets('visitante não autorizou o rosto: Autorizar cadastra só com o PIN, sem reconhecimento facial', (tester) async {
    extraGet = {'cadastrar': true, 'consentimento_rosto': false};
    await abrir(tester, dados: {...push, 'tipo': 'visita', 'cadastrar': 'true', 'consentimento_rosto': 'false'});
    expect(find.text('Libera a entrada e cadastra o visitante até o fim do dia, só com o PIN (ele não autorizou o reconhecimento facial)'), findsOneWidget);
  });

  test('PedidoPortao lê consentimento_rosto do push (texto) e da API (booleano); o GET sem o campo não apaga o push', () {
    final doPush = PedidoPortao.doPush({...push, 'cadastrar': 'true', 'consentimento_rosto': 'false'});
    expect(doPush.consentimentoRosto, isFalse);
    expect(PedidoPortao.doPush({...push, 'consentimento_rosto': ''}).consentimentoRosto, isNull);
    expect(PedidoPortao.fromJson({..._pedido('pendente'), 'consentimento_rosto': true}).consentimentoRosto, isTrue);
    expect(doPush.mesclar(PedidoPortao.fromJson(_pedido('pendente'))).consentimentoRosto, isFalse);
    // Com o sim do visitante, o texto de sempre; sem a informação, a API cadastra sem foto: só PIN.
    expect(textoDoAutorizar(PedidoPortao.fromJson({..._pedido('pendente'), 'cadastrar': true, 'consentimento_rosto': true})),
        'Libera a entrada e cadastra o visitante até o fim do dia');
    expect(textoDoAutorizar(PedidoPortao.fromJson({..._pedido('pendente'), 'cadastrar': true})),
        'Libera a entrada e cadastra o visitante até o fim do dia, só com o PIN (ele não autorizou o reconhecimento facial)');
    expect(textoDoAutorizar(PedidoPortao.fromJson({..._pedido('pendente'), 'cadastrar': false, 'consentimento_rosto': false})),
        'Abre o portão uma vez');
  });

  testWidgets('cadastrar falso ou "0" mantém o texto de abrir uma vez', (tester) async {
    extraGet = {'cadastrar': false};
    await abrir(tester, dados: {...push, 'cadastrar': '0'});
    expect(find.text('Abre o portão uma vez'), findsOneWidget);
  });

  test('PedidoPortao lê cadastrar, documento e empresa do push e da API; o GET sem os campos não apaga o push', () {
    final doPush = PedidoPortao.doPush({...push, 'cadastrar': 'true', 'documento': ' RG 1 ', 'empresa': ''});
    expect(doPush.cadastraVisitante, isTrue);
    expect(doPush.documento, 'RG 1');
    expect(doPush.empresa, isNull);
    final semCampos = PedidoPortao.fromJson(_pedido('pendente'));
    expect(semCampos.cadastrar, isNull);
    expect(semCampos.cadastraVisitante, isFalse);
    final mesclado = doPush.mesclar(semCampos);
    expect(mesclado.cadastraVisitante, isTrue);
    expect(mesclado.documento, 'RG 1');
    final daApi = PedidoPortao.fromJson({..._pedido('pendente'), 'cadastrar': 1, 'empresa': 'Móveis Rápidos'});
    expect(daApi.cadastraVisitante, isTrue);
    expect(daApi.empresa, 'Móveis Rápidos');
    expect(PedidoPortao.fromJson({..._pedido('pendente'), 'cadastrar': 'nao'}).cadastrar, isNull);
    expect(doPush.mesclar(PedidoPortao.fromJson({..._pedido('pendente'), 'cadastrar': false})).cadastraVisitante, isFalse);
  });

  testWidgets('visitante bloqueado (cadastro_recusado) ao autorizar: avisa na hora que o portão abriu sem cadastro', (tester) async {
    extraPost = {'cadastro_recusado': 'pessoa_bloqueada'};
    await abrir(tester, dados: {...push, 'tipo': 'visita', 'cadastrar': 'true'});
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    expect(find.text('PORTÃO ABERTO'), findsOneWidget);
    expect(find.byKey(const Key('pedido-cadastro-recusado')), findsOneWidget);
    expect(find.text('O portão abriu, mas o visitante não foi cadastrado: está bloqueado no condomínio.'), findsOneWidget);
    // Fica mais tempo na tela para dar tempo de ler (não fecha nos 3 s de sempre).
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
    expect(find.byType(PedidoPortaoPage), findsOneWidget);
    await tester.pump(const Duration(seconds: 6));
    await tester.pumpAndSettle();
    expect(find.byType(PedidoPortaoPage), findsNothing);
  });

  testWidgets('sem cadastro_recusado não há aviso de bloqueio', (tester) async {
    await abrir(tester, dados: {...push, 'tipo': 'visita', 'cadastrar': 'true'});
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pedido-cadastro-recusado')), findsNothing);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  test('PedidoPortao lê cadastro_recusado da resposta e o mesclar não perde', () {
    final r = PedidoPortao.fromJson({..._pedido('autorizado'), 'cadastro_recusado': 'pessoa_bloqueada'});
    expect(r.cadastroRecusado, 'pessoa_bloqueada');
    expect(PedidoPortao.fromJson(_pedido('autorizado')).cadastroRecusado, isNull);
    expect(r.mesclar(PedidoPortao.fromJson(_pedido('autorizado'))).cadastroRecusado, 'pessoa_bloqueada');
  });

  testWidgets('chip "Já desço" selecionado vai como mensagem junto da decisão tocada depois', (tester) async {
    await abrir(tester);
    await tester.tap(find.text('JÁ DESÇO'));
    await tester.pump();
    await tester.ensureVisible(find.text('NEGAR'));
    await tester.pump();
    await tester.tap(find.text('NEGAR'));
    await tester.pumpAndSettle();

    expect(corpos.single, {'decisao': 'negar', 'mensagem': 'Já desço'});
    expect(find.text('NEGADO'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('estado expirado desabilita os botões', (tester) async {
    estadoGet = 'expirado';
    await abrir(tester);
    expect(find.text('EXPIRADO'), findsOneWidget);
    await tester.tap(find.text('AUTORIZAR'), warnIfMissed: false);
    await tester.tap(find.text('NEGAR'), warnIfMissed: false);
    await tester.pump();
    expect(chamadas.where((c) => c.startsWith('POST')), isEmpty);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('409 mostra quem respondeu', (tester) async {
    await abrir(tester);
    statusPost = 409;
    estadoGet = 'autorizado';
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    expect(find.text('RESPONDIDO POR ANA · PORTÃO ABERTO'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('interfone_pedido_fim fecha a tela', (tester) async {
    await abrir(tester);
    expect(find.byType(PedidoPortaoPage), findsOneWidget);
    await tratarPushDoInterfone({'type': 'interfone_pedido_fim', 'id': '7'});
    await tester.pumpAndSettle();
    expect(find.byType(PedidoPortaoPage), findsNothing);
  });

  testWidgets('409 com GET falhando mantém documento, empresa e o texto do cadastro', (tester) async {
    await abrir(tester, dados: {...push, 'cadastrar': '1', 'consentimento_rosto': '1', 'documento': 'RG 123', 'empresa': 'Móveis Rápidos'});
    statusPost = 409;
    statusGet = 500;
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    expect(find.text('JÁ RESPONDIDO'), findsOneWidget);
    expect(find.text('Documento: RG 123'), findsOneWidget);
    expect(find.text('Empresa: Móveis Rápidos'), findsOneWidget);
    expect(find.text('Libera a entrada e cadastra o visitante até o fim do dia'), findsOneWidget);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('409 pedido_respondido com GET falhando mostra Já respondido, não Negado', (tester) async {
    await abrir(tester);
    statusPost = 409;
    statusGet = 500;
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    expect(find.text('JÁ RESPONDIDO'), findsOneWidget);
    expect(find.text('NEGADO'), findsNothing);
    await tester.pump(const Duration(seconds: 4));
    await tester.pumpAndSettle();
  });

  testWidgets('403 na primeira carga desabilita os botões e avisa', (tester) async {
    statusGet = 403;
    await abrir(tester);
    expect(find.text('PEDIDO INDISPONÍVEL'), findsOneWidget);
    await tester.tap(find.text('AUTORIZAR'), warnIfMissed: false);
    await tester.pump();
    expect(chamadas.where((c) => c.startsWith('POST')), isEmpty);
  });

  testWidgets('fim com diálogo por cima fecha só a tela do pedido', (tester) async {
    await abrir(tester);
    final ctx = tester.element(find.byType(PedidoPortaoPage));
    showDialog<void>(context: ctx, builder: (_) => const AlertDialog(content: Text('dialogo')));
    await tester.pumpAndSettle();
    await tratarPushDoInterfone({'type': 'interfone_pedido_fim', 'id': '7'});
    await tester.pumpAndSettle();
    expect(find.byType(PedidoPortaoPage), findsNothing);
    expect(find.text('dialogo'), findsOneWidget);
  });
}
