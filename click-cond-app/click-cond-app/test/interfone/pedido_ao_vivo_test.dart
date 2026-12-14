// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): tela do pedido com a ligação da IA ao vivo.
import 'dart:async';
import 'dart:convert';

import 'package:click/pages/shared/interfone/pedido_portao.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/services/interfone/sip_voz.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_webrtc/flutter_webrtc.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _Sessao implements SessaoVoz {
  final StreamController<String> _c = StreamController<String>.broadcast();
  String _estado = 'em_chamada';
  final List<bool> mudos = [];
  bool encerrou = false;

  @override
  Stream<String> get estado => _c.stream;
  @override
  String get estadoAtual => _estado;
  @override
  final ValueNotifier<bool> temVideo = ValueNotifier<bool>(false);
  @override
  void encerrar() {
    encerrou = true;
    _estado = 'encerrada';
    _c.add('encerrada');
  }

  @override
  void mudo(bool ligado) => mudos.add(ligado);
  @override
  Future<void> altoFalante(bool ligado) async {}
}

Map<String, dynamic> _pedido(String estado) => {
      'id': 40,
      'estado': estado,
      'nome_falado': 'Rodrigo',
      'motivo': 'Entrega',
      'tipo': 'entrega',
      'mensagem': null,
      'respondido_por_nome': null,
      'respondido_em': null,
      'portao_aberto': estado == 'autorizado',
    };

const _entrada = DadosEntrada(id: 77, token: 'tok', wss: 'wss://voz/ws', sipUri: 'sip:entrar@voz', ice: []);

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  late List<String> chamadas;
  late int statusAssumir;
  late String motivoAssumir;

  setUp(() {
    chamadas = [];
    statusAssumir = 200;
    motivoAssumir = 'pedido_assumido';
    ApiClient.tokenProvider = () => 'sessao';
    ApiClient.client = MockClient((r) async {
      chamadas.add('${r.method} ${r.url.path}');
      if (r.url.path.endsWith('/assumir')) {
        return statusAssumir == 200
            ? http.Response(jsonEncode(_pedido('pendente')), 200)
            : http.Response(jsonEncode({'motivo': motivoAssumir}), statusAssumir);
      }
      if (r.method == 'POST') return http.Response(jsonEncode(_pedido('autorizado')), 200);
      return http.Response(jsonEncode(_pedido('pendente')), 200);
    });
  });
  tearDown(ApiClient.restaurarPadroes);

  Future<_Sessao> abrir(WidgetTester tester, {bool microfone = true, DadosEntrada? aoVivo = _entrada, List<DadosEntrada>? conectou}) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final sessao = _Sessao();
    await tester.pumpWidget(MaterialApp(
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
            builder: (_) => PedidoPortaoPage(
              id: 40,
              inicial: PedidoPortao.doPush(const {'id': '40', 'nome': 'Rodrigo', 'tipo': 'entrega'}),
              aoVivo: aoVivo,
              pedirMicrofone: () async => microfone,
              criarVideo: () async => null,
              conectar: (DadosEntrada d, RTCVideoRenderer? _) async {
                conectou?.add(d);
                return sessao;
              },
            ),
          )),
          child: const Text('abrir'),
        ),
      ),
    ));
    await tester.tap(find.text('abrir'));
    await tester.pumpAndSettle();
    return sessao;
  }

  testWidgets('com a IA na linha: entra na ligação mudo, mostra AO VIVO, OUVINDO e o Falar', (tester) async {
    final conectou = <DadosEntrada>[];
    final s = await abrir(tester, conectou: conectou);
    expect(conectou.single.token, 'tok');
    expect(s.mudos.first, isTrue);
    expect(find.byKey(const Key('pedido-ao-vivo')), findsOneWidget);
    expect(find.text('AO VIVO'), findsOneWidget);
    expect(find.text('OUVINDO'), findsOneWidget);
    expect(find.text('FALAR COM O VISITANTE'), findsOneWidget);
    expect(find.text('AUTORIZAR'), findsOneWidget);
  });

  testWidgets('Falar: assume pela API, abre o microfone e mostra EM CONVERSA', (tester) async {
    final s = await abrir(tester);
    await tester.tap(find.text('FALAR COM O VISITANTE'));
    await tester.pumpAndSettle();
    expect(chamadas, contains('POST /api/interfone/pedidos/40/assumir'));
    expect(s.mudos.last, isFalse);
    expect(find.text('EM CONVERSA'), findsOneWidget);
    expect(find.text('FALAR COM O VISITANTE'), findsNothing);
  });

  testWidgets('Falar com outro morador já na conversa: avisa e sai da ligação', (tester) async {
    statusAssumir = 409;
    final s = await abrir(tester);
    await tester.tap(find.text('FALAR COM O VISITANTE'));
    await tester.pumpAndSettle();
    expect(find.text('Outro morador assumiu a conversa.'), findsOneWidget);
    expect(s.encerrou, isTrue);
    expect(s.mudos.contains(false), isFalse, reason: 'o microfone nunca abriu');
  });

  testWidgets('microfone negado: não entra na ligação, avisa e mantém Autorizar e Negar', (tester) async {
    final conectou = <DadosEntrada>[];
    await abrir(tester, microfone: false, conectou: conectou);
    expect(conectou, isEmpty);
    expect(find.text('Libere o microfone do Prestare para acompanhar ao vivo.'), findsOneWidget);
    expect(find.text('FALAR COM O VISITANTE'), findsNothing);
    expect(find.text('AUTORIZAR'), findsOneWidget);
  });

  testWidgets('sem ligação ao vivo: a tela do pedido de sempre, sem conectar', (tester) async {
    final conectou = <DadosEntrada>[];
    await abrir(tester, aoVivo: null, conectou: conectou);
    expect(conectou, isEmpty);
    expect(find.byKey(const Key('pedido-ao-vivo')), findsNothing);
  });

  testWidgets('em conversa e autorizado: a tela não fecha sozinha; sair encerra a ligação', (tester) async {
    final s = await abrir(tester);
    await tester.tap(find.text('FALAR COM O VISITANTE'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    await tester.pump(const Duration(seconds: 10));
    await tester.pumpAndSettle();
    expect(find.text('EM CONVERSA'), findsOneWidget, reason: 'segue na conversa');
    expect(s.encerrou, isFalse);
    tester.state<NavigatorState>(find.byType(Navigator)).pop();
    await tester.pumpAndSettle();
    expect(s.encerrou, isTrue);
  });

  testWidgets('a ligação caiu: sai do ao vivo e mostra LIGAÇÃO ENCERRADA', (tester) async {
    final s = await abrir(tester);
    s.encerrar();
    await tester.pumpAndSettle();
    expect(find.text('LIGAÇÃO ENCERRADA'), findsOneWidget);
    expect(find.text('FALAR COM O VISITANTE'), findsNothing);
  });
}
