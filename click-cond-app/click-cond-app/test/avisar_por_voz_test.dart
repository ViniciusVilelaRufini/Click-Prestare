import 'dart:async';
import 'dart:convert';

import 'package:click/controllers/controller_autorizacao_voz.dart';
import 'package:click/pages/shared/visitantes/avisar_por_voz.dart';
import 'package:click/pages/shared/visitantes/new_visitante.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/services/ditado.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class _DitadoFalso implements Ditado {
  _DitadoFalso({this.permitido = true});
  final bool permitido;
  void Function(String)? ouvir;
  void Function()? terminar;
  int paradas = 0;

  @override
  Future<bool> iniciar({required void Function(String) aoOuvir, required void Function() aoTerminar}) async {
    ouvir = aoOuvir;
    terminar = aoTerminar;
    return permitido;
  }

  @override
  Future<void> parar() async => paradas++;
}

typedef _Res = ({RascunhoAutorizacao? rascunho, String? aviso, String? erro});

const _paula = RascunhoAutorizacao(
  nome: 'Paula',
  parentesco: 'irmã',
  inicio: '27/12/2026 19:00',
  termino: '27/12/2026 23:59',
  avisos: ['Você não falou o dia: considerei hoje.'],
);

http.Response _json(Object corpo, [int status = 200]) =>
    http.Response(jsonEncode(corpo), status, headers: {'content-type': 'application/json; charset=utf-8'});

void main() {
  setUp(() {
    Singleton.instance.id_condominio = 22;
    ApiClient.tokenProvider = () => 'Bearer t';
  });
  tearDown(ApiClient.restaurarPadroes);

  group('apiInterpretarAvisoVisita', () {
    test('manda só a frase e devolve o rascunho', () async {
      ApiClient.client = MockClient((req) async {
        expect(req.url.path, endsWith('/condominios/22/autorizacao-por-voz/interpretar'));
        expect(jsonDecode(req.body), {'texto': 'Paula chega às 19h'});
        return _json({
          'entendeu': true,
          'nome': 'Paula',
          'parentesco': null,
          'tipo': 'prestador',
          'inicio': '27/12/2026 19:00',
          'termino': null,
          'unidade': {'id_apartamento': 11, 'apto': '101', 'bloco': 'B'},
          'avisos': ['x'],
        });
      });
      final r = await apiInterpretarAvisoVisita('Paula chega às 19h');
      expect(r.erro, isNull);
      expect(r.rascunho!.nome, 'Paula');
      expect(r.rascunho!.prestador, isTrue);
      expect(r.rascunho!.idApartamento, 11);
      expect(r.rascunho!.termino, isNull);
      expect(r.rascunho!.avisos, ['x']);
    });

    test('não entendeu, limite, erro e rede', () async {
      ApiClient.client = MockClient((_) async => _json({'entendeu': false, 'avisos': ['Diga quem vem.']}));
      var r = await apiInterpretarAvisoVisita('abc');
      expect((r.rascunho, r.aviso, r.erro), (null, 'Diga quem vem.', null));

      ApiClient.client = MockClient((_) async => _json({}, 429));
      expect((await apiInterpretarAvisoVisita('abc')).erro, textoLimiteAvisoVisita);

      for (final f in <Future<http.Response> Function()>[
        () async => _json({}, 500),
        () async => http.Response('<html>', 200),
        () async => throw TimeoutException('x'),
      ]) {
        ApiClient.client = MockClient((_) => f());
        expect((await apiInterpretarAvisoVisita('abc')).erro, textoErroAvisoVisita);
      }
    });
  });

  group('folha do aviso', () {
    Future<List<RascunhoAutorizacao?>> abrir(
        WidgetTester tester, Ditado ditado, Future<_Res> Function(String) interpretar) async {
      final saidas = <RascunhoAutorizacao?>[];
      await tester.pumpWidget(MaterialApp(
        home: Builder(
          builder: (context) => TextButton(
            onPressed: () async => saidas.add(await showModalBottomSheet<RascunhoAutorizacao>(
              context: context,
              isScrollControlled: true,
              builder: (_) => AvisarPorVozSheet(ditado: ditado, interpretar: interpretar),
            )),
            child: const Text('abrir'),
          ),
        ),
      ));
      await tester.tap(find.text('abrir'));
      await tester.pumpAndSettle();
      return saidas;
    }

    testWidgets('fala vira texto; só envia no Continuar; fala atrasada não troca a frase', (tester) async {
      final ditado = _DitadoFalso();
      final enviadas = <String>[];
      final resposta = Completer<_Res>();
      final saidas = await abrir(tester, ditado, (t) {
        enviadas.add(t);
        return resposta.future;
      });
      await tester.tap(find.byKey(const Key('btn-ditar-aviso')));
      await tester.pump();
      expect(find.text('OUVINDO… TOQUE PARA PARAR'), findsOneWidget);
      ditado.ouvir!('Paula chega às 19h');
      ditado.terminar!();
      await tester.pump();
      expect(find.text('Paula chega às 19h'), findsOneWidget);
      expect(find.text('FALAR'), findsOneWidget);
      expect(enviadas, isEmpty);

      await tester.tap(find.byKey(const Key('btn-continuar-aviso')));
      await tester.pump();
      ditado.ouvir!('outra coisa');
      await tester.pump();
      expect(find.text('outra coisa'), findsNothing);
      resposta.complete((rascunho: _paula, aviso: null, erro: null));
      await tester.pumpAndSettle();
      expect(enviadas, ['Paula chega às 19h']);
      expect(saidas, [_paula]);
    });

    testWidgets('sem microfone dá para escrever; não entendido fica na folha', (tester) async {
      final saidas = await abrir(tester, _DitadoFalso(permitido: false),
          (_) async => (rascunho: null, aviso: null, erro: null));
      await tester.tap(find.byKey(const Key('btn-ditar-aviso')));
      await tester.pumpAndSettle();
      expect(find.text(textoSemMicrofone), findsOneWidget);
      await tester.enterText(find.byType(TextFormField), 'blá blá');
      await tester.tap(find.byKey(const Key('btn-continuar-aviso')));
      await tester.pumpAndSettle();
      expect(find.text(textoAvisoNaoEntendido), findsOneWidget);
      expect(saidas, isEmpty);
    });

    testWidgets('fala longa demais avisa sem enviar', (tester) async {
      var enviadas = 0;
      await abrir(tester, _DitadoFalso(), (_) async {
        enviadas++;
        return (rascunho: null, aviso: null, erro: null);
      });
      await tester.enterText(find.byType(TextFormField), 'a' * (tamanhoMaximoAviso + 1));
      await tester.tap(find.byKey(const Key('btn-continuar-aviso')));
      await tester.pumpAndSettle();
      expect(find.text(textoAvisoLongo), findsOneWidget);
      expect(enviadas, 0);
    });

    testWidgets('fechar a folha para de ouvir', (tester) async {
      final ditado = _DitadoFalso();
      await abrir(tester, ditado, (_) async => (rascunho: null, aviso: null, erro: null));
      await tester.tap(find.byKey(const Key('btn-ditar-aviso')));
      await tester.pump();
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      expect(ditado.paradas, greaterThan(0));
    });
  });

  group('formulário de visitante', () {
    late List<http.Request> pedidos;

    Future<void> abrir(WidgetTester tester, RascunhoAutorizacao? rascunho, {Map<String, dynamic>? reUseData}) async {
      tester.view.physicalSize = const Size(1000, 3200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      pedidos = [];
      ApiClient.client = MockClient((req) async {
        pedidos.add(req);
        return _json({'message': 'x'}, 400);
      });
      Singleton.instance.id_apartamento = 10;
      Singleton.instance.apartamento = '302';
      Singleton.instance.bloco = 'A';
      await tester.pumpWidget(MaterialApp(
        home: NewVisitante(isEdit: false, reUseData: reUseData, avisarPorVoz: (_) async => rascunho),
      ));
      await tester.pumpAndSettle();
    }

    setUp(() async {
      await ensureStorageReady();
      storageMorador({
        'token': 'token-morador',
        'user': {'id': 1, 'nome': 'Ana'},
      });
    });
    tearDown(() async {
      await storageLogout();
      Singleton.instance.reset();
    });

    testWidgets('preenche, mostra os avisos e NÃO envia nada até o morador confirmar', (tester) async {
      await abrir(tester, _paula);
      expect(find.text('CONFIRMAR AUTORIZAÇÃO'), findsNothing);
      await tester.tap(find.byKey(const Key('btn-avisar-por-voz')));
      await tester.pumpAndSettle();
      expect(find.text('Paula'), findsOneWidget);
      expect(find.text('Parentesco: irmã'), findsOneWidget);
      expect(find.text('27/12/2026 19:00'), findsOneWidget);
      expect(find.textContaining('considerei hoje'), findsOneWidget);
      expect(find.textContaining('Nada foi autorizado ainda'), findsOneWidget);
      expect(pedidos, isEmpty);

      await tester.tap(find.text('CONFIRMAR AUTORIZAÇÃO'));
      await tester.pumpAndSettle();
      expect(pedidos, hasLength(1));
      expect(pedidos.single.url.path, endsWith('/visitantes/insert'));
      final v = jsonDecode(pedidos.single.body)['visitante'];
      expect(v['nome'], 'Paula');
      expect(v['id_apartamento'], 10);
      expect(v['is_visitante'], isTrue);
      expect(v['dias_semana'], isNull);
      expect(v['data_inicio'], startsWith('2026-12-27 19:00'));
    });

    testWidgets('falar de novo sem o nome não deixa a pessoa anterior; o digitado fica', (tester) async {
      const semNome = RascunhoAutorizacao(inicio: '27/12/2026 20:00', avisos: ['Não ouvi o nome.']);
      final falas = [_paula, semNome, semNome];
      await abrir(tester, null);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(MaterialApp(
        home: NewVisitante(isEdit: false, avisarPorVoz: (_) async => falas.removeAt(0)),
      ));
      await tester.pumpAndSettle();
      Future<void> falar() async {
        await tester.tap(find.byKey(const Key('btn-avisar-por-voz')));
        await tester.pumpAndSettle();
      }

      await falar();
      expect(find.text('Paula'), findsOneWidget);
      await falar();
      expect(find.text('Paula'), findsNothing);
      expect(find.text('Parentesco: irmã'), findsNothing);

      await tester.enterText(find.byType(TextFormField).first, 'Carlos');
      await falar();
      expect(find.text('Carlos'), findsOneWidget);
    });

    testWidgets('outra unidade do morador; rascunho incompleto não deixa confirmar', (tester) async {
      await abrir(
          tester,
          const RascunhoAutorizacao(
              nome: 'Rosa', prestador: true, idApartamento: 11, apto: '101', bloco: 'B', avisos: ['Escolha a hora.']));
      await tester.tap(find.byKey(const Key('btn-avisar-por-voz')));
      await tester.pumpAndSettle();
      expect(find.text('101'), findsOneWidget);
      await tester.tap(find.text('CONFIRMAR AUTORIZAÇÃO'));
      await tester.pump();
      expect(pedidos, isEmpty);
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });

    testWidgets('desistir não muda o formulário; "liberar de novo" e portaria não têm o botão', (tester) async {
      await abrir(tester, null);
      await tester.tap(find.byKey(const Key('btn-avisar-por-voz')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('resumo-voz')), findsNothing);

      await tester.pumpWidget(const SizedBox());
      await abrir(tester, _paula, reUseData: {'nome': 'Carlos', 'is_visitante': 1});
      expect(find.byKey(const Key('btn-avisar-por-voz')), findsNothing);
    });
  });
}
