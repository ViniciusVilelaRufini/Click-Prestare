import 'dart:convert';

import 'package:click/pages/shared/comunicados/detail_comunidado.dart';
import 'package:click/pages/shared/comunicados/leituras_comunicado.dart';
import 'package:click/pages/shared/comunicados/list_comunicados.dart';
import 'package:click/pages/shared/comunicados/new_Comunicado.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/localizable/localizable.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

void entrarComoMorador() => storageMorador({'token': 't', 'user': {'id': 1, 'nome': 'Ana'}});
void entrarComoSindico() => storageLogin({'token': 't', 'user': {'id': 2, 'name': 'Sid'}});

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<http.Request> pedidos;

  void servir(Map<String, Object Function(http.Request)> rotas) {
    pedidos = [];
    ApiClient.client = MockClient((req) async {
      pedidos.add(req);
      const json = {'content-type': 'application/json; charset=utf-8'};
      for (final e in rotas.entries) {
        if (req.url.path.endsWith(e.key)) {
          final r = e.value(req);
          if (r is http.Response) return r;
          return http.Response(jsonEncode(r), 200, headers: json);
        }
      }
      return http.Response('', 404);
    });
  }

  setUp(() async {
    await ensureStorageReady();
    Singleton.instance.id_condominio = 22;
  });

  tearDown(() async {
    ApiClient.restaurarPadroes();
    await storageLogout();
    Singleton.instance.reset();
  });

  Future<void> abrir(WidgetTester tester, Widget tela) async {
    tester.view.physicalSize = const Size(360 * 3, 900 * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: tela));
    await tester.pumpAndSettle();
  }

  testWidgets('lista do morador: selo "Não lido" só quando lido == false e clipe com anexo', (tester) async {
    entrarComoMorador();
    servir({
      '/comunicados/get-all': (_) => [
            {
              'id': 1,
              'titulo': 'Obra na garagem',
              'descricao': 'x',
              'created_at': '01/12/2026 10:00',
              'lido': false,
              'anexos': 'https://b/comunicados/a.pdf',
              'destinos_resumo': 'Bloco A',
            },
            {'id': 2, 'titulo': 'Antigo', 'descricao': 'y', 'created_at': '01/11/2026 10:00'},
            {'id': 3, 'titulo': 'Lido', 'descricao': 'z', 'created_at': '01/11/2026 10:00', 'lido': true},
          ],
    });
    await abrir(tester, const ListComunicados());
    expect(find.text('NÃO LIDO'), findsOneWidget);
    expect(find.byIcon(PhosphorIcons.paperclip), findsOneWidget);
    expect(find.text('Bloco A'), findsOneWidget);
  });

  testWidgets('detalhe do morador: anexos e "Li e estou ciente" registra a ciência', (tester) async {
    entrarComoMorador();
    servir({
      '/comunicados/get': (_) => {
            'id': 4,
            'titulo': 'Regulamento',
            'descricao': 'Leia',
            'created_at': '01/12/2026 10:00',
            'exige_ciencia': 1,
            'lido': true,
            'ciente': false,
            'anexos': 'https://b/comunicados/regulamento.pdf?sig=1',
          },
      '/comunicados/ciencia': (_) => {'ok': true},
    });
    await abrir(tester, const DetailComunicado(id: 4));
    expect(find.text('regulamento.pdf'), findsOneWidget);
    final botao = find.byKey(const Key('comunicado-ciencia'));
    expect(botao, findsOneWidget);
    await tester.ensureVisible(botao);
    await tester.tap(botao);
    await tester.pumpAndSettle();
    final ciencia = pedidos.where((r) => r.url.path.endsWith('/comunicados/ciencia')).single;
    expect(jsonDecode(ciencia.body), {'id': 4});
    expect(find.byKey(const Key('comunicado-ciencia')), findsNothing);
    expect(find.text('VOCÊ ESTÁ CIENTE'), findsOneWidget);
  });

  group('abrir anexo com link expirado', () {
    late List<String> abertos;
    late List<String> conferidos;
    late int chamadasGet;
    setUp(() {
      abertos = [];
      conferidos = [];
      chamadasGet = 0;
      DetailComunicado.abrirLink = (url, _) async => abertos.add(url);
    });
    tearDown(DetailComunicado.restaurarPadroes);

    void servirAnexo(List<String> links, bool Function(String url) valido) {
      entrarComoMorador();
      DetailComunicado.conferirLink = (url) async {
        conferidos.add(url);
        return valido(url);
      };
      servir({
        '/comunicados/get': (_) {
          final link = links[chamadasGet.clamp(0, links.length - 1)];
          chamadasGet++;
          return {'id': 4, 'titulo': 'T', 'descricao': 'D', 'created_at': '', 'anexos': link};
        },
      });
    }

    testWidgets('link válido: abre sem recarregar', (tester) async {
      servirAnexo(['https://b/c/a.pdf?sig=1'], (_) => true);
      await abrir(tester, const DetailComunicado(id: 4));
      await tester.tap(find.text('a.pdf'));
      await tester.pumpAndSettle();
      expect(abertos, ['https://b/c/a.pdf?sig=1']);
      expect(chamadasGet, 1);
    });

    testWidgets('expirado: recarrega uma vez e abre o link novo', (tester) async {
      servirAnexo(['https://b/c/a.pdf?sig=velha', 'https://b/c/a.pdf?sig=nova'], (u) => u.contains('nova'));
      await abrir(tester, const DetailComunicado(id: 4));
      await tester.tap(find.text('a.pdf'));
      await tester.pumpAndSettle();
      expect(chamadasGet, 2);
      expect(abertos, ['https://b/c/a.pdf?sig=nova']);
    });

    testWidgets('recarga que falha não derruba a tela: só o erro do anexo aparece', (tester) async {
      entrarComoMorador();
      DetailComunicado.conferirLink = (url) async => false;
      var chamadas = 0;
      servir({
        '/comunicados/get': (_) {
          chamadas++;
          if (chamadas > 1) return http.Response('', 500);
          return {'id': 4, 'titulo': 'Titulo do aviso', 'descricao': 'D', 'created_at': '', 'anexos': 'https://b/c/a.pdf?sig=1'};
        },
      });
      await abrir(tester, const DetailComunicado(id: 4));
      await tester.tap(find.text('a.pdf'));
      await tester.pumpAndSettle();
      expect(chamadas, 2);
      expect(find.text(DetailComunicado.erroAbrirAnexo), findsOneWidget);
      expect(find.text(getText('alert_generic_error')), findsNothing);
      await tester.tap(find.byType(ElevatedButton).last);
      await tester.pumpAndSettle();
      expect(find.text('Titulo do aviso'), findsOneWidget);
      expect(find.text('a.pdf'), findsOneWidget);
    });

    testWidgets('continua recusado depois de recarregar: erro, sem abrir', (tester) async {
      servirAnexo(['https://b/c/a.pdf?sig=1'], (_) => false);
      await abrir(tester, const DetailComunicado(id: 4));
      await tester.tap(find.text('a.pdf'));
      await tester.pumpAndSettle();
      expect(chamadasGet, 2);
      expect(abertos, isEmpty);
      expect(find.text(DetailComunicado.erroAbrirAnexo), findsOneWidget);
    });
  });

  testWidgets('detalhe sem exige_ciencia (API antiga) não mostra o botão', (tester) async {
    entrarComoMorador();
    servir({
      '/comunicados/get': (_) => {'id': 4, 'titulo': 'T', 'descricao': 'D', 'created_at': ''},
    });
    await abrir(tester, const DetailComunicado(id: 4));
    expect(find.byKey(const Key('comunicado-ciencia')), findsNothing);
    expect(find.text('Ver leituras'), findsNothing);
  });

  testWidgets('detalhe do síndico mostra recorte, leitura e "Ver leituras"', (tester) async {
    entrarComoSindico();
    servir({
      '/comunicados/get': (_) => {
            'id': 4,
            'titulo': 'T',
            'descricao': 'D',
            'created_at': '',
            'exige_ciencia': 0,
            'destinos_resumo': 'Blocos A, B',
            'leitura': {'unidades_total': 10, 'unidades_leram': 3, 'unidades_cientes': 0},
          },
    });
    await abrir(tester, const DetailComunicado(id: 4));
    expect(find.text('Para: Blocos A, B'), findsOneWidget);
    expect(find.text('Lido por 3 de 10 unidades'), findsOneWidget);
    expect(find.byKey(const Key('comunicado-ver-leituras')), findsOneWidget);
  });

  testWidgets('leituras: listas e lembrete com a contagem', (tester) async {
    entrarComoSindico();
    servir({
      '/comunicados/leituras': (_) => {
            'unidades_total': 2,
            'unidades_leram': 1,
            'unidades_cientes': 0,
            'leram': [
              {'id_apto': 1, 'unidade': 'A 101', 'leitor': 'Ana', 'lido_em': '01/12/2026 10:00', 'ciente_em': null}
            ],
            'faltam': [
              {'id_apto': 2, 'unidade': 'A 102'}
            ],
          },
      '/comunicados/lembrete': (_) => {'enviados': 2},
    });
    await abrir(tester, const LeiturasComunicado(id: 4, titulo: 'Regulamento'));
    expect(find.text('A 101'), findsOneWidget);
    expect(find.text('A 102'), findsOneWidget);
    await tester.tap(find.byKey(LeiturasComunicado.chaveLembrar));
    await tester.pumpAndSettle();
    expect(find.text('Lembrete enviado para 2 pessoa(s).'), findsOneWidget);
  });

  testWidgets('leituras: lembrete recusado mostra a mensagem da API', (tester) async {
    entrarComoSindico();
    servir({
      '/comunicados/leituras': (_) => {
            'unidades_total': 1,
            'unidades_leram': 0,
            'unidades_cientes': 0,
            'leram': [],
            'faltam': [
              {'id_apto': 2, 'unidade': 'A 102'}
            ],
          },
      '/comunicados/lembrete': (_) => http.Response(
          jsonEncode({'statusCode': 409, 'message': 'Já foi enviado um lembrete nas últimas 24 horas.'}), 409,
          headers: {'content-type': 'application/json; charset=utf-8'}),
    });
    await abrir(tester, const LeiturasComunicado(id: 4, titulo: 'R'));
    await tester.tap(find.byKey(LeiturasComunicado.chaveLembrar));
    await tester.pumpAndSettle();
    expect(find.text('Já foi enviado um lembrete nas últimas 24 horas.'), findsOneWidget);
  });

  testWidgets('novo: por blocos manda só os blocos escolhidos; erro da API aparece', (tester) async {
    entrarComoSindico();
    servir({
      '/comunicados/destinos': (_) => {
            'blocos': ['A', 'B'],
            'unidades': [
              {'id_apto': 1, 'rotulo': 'A 101', 'bloco': 'A'}
            ],
          },
      '/comunicados/insert': (_) => http.Response(jsonEncode({'statusCode': 400, 'message': 'Bloco não encontrado neste condomínio.'}), 400,
          headers: {'content-type': 'application/json; charset=utf-8'}),
    });
    await abrir(tester, const NewComunicado(isEdit: false));
    await tester.enterText(find.byType(TextField).at(0), 'Aviso');
    await tester.enterText(find.byType(TextField).at(1), 'Texto');
    await tester.tap(find.text('BLOCOS'));
    await tester.pumpAndSettle();
    expect(find.text('Bloco A'), findsOneWidget);
    expect(find.textContaining('sem bloco'), findsNothing);
    await tester.tap(find.text('Bloco B'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(NewComunicado.chaveExigirCiencia));
    await tester.pumpAndSettle();
    final salvar = find.text('SALVAR');
    await tester.ensureVisible(salvar);
    await tester.tap(salvar);
    await tester.pumpAndSettle();
    final insert = pedidos.where((r) => r.url.path.endsWith('/comunicados/insert')).single;
    final corpo = jsonDecode(insert.body)['comunicado'] as Map;
    expect(corpo['alvo'], 'blocos');
    expect(corpo['blocos'], ['B']);
    expect(corpo.containsKey('unidades'), isFalse);
    expect(corpo['exige_ciencia'], 1);
    expect(corpo['docs'], isEmpty);
    expect(find.text('Bloco não encontrado neste condomínio.'), findsOneWidget);
  });

  testWidgets('novo: unidades com Marcar todas, busca (só as visíveis), Limpar e Marcar bloco', (tester) async {
    entrarComoSindico();
    servir({
      '/comunicados/destinos': (_) => {
            'blocos': ['A', 'B'],
            'unidades': [
              {'id_apto': 11, 'rotulo': 'A 101', 'bloco': 'A'},
              {'id_apto': 12, 'rotulo': 'A 102', 'bloco': 'A'},
              {'id_apto': 13, 'rotulo': 'B 201', 'bloco': 'B'},
              {'id_apto': 14, 'rotulo': 'Casa 1', 'bloco': null},
            ],
          },
      '/comunicados/insert': (_) => {'id': 5},
    });
    await abrir(tester, const NewComunicado(isEdit: false));
    await tester.enterText(find.byType(TextField).at(0), 'Aviso');
    await tester.enterText(find.byType(TextField).at(1), 'Texto');
    await tester.tap(find.text('UNIDADES'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('ESCOLHER UNIDADES'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('MARCAR TODAS'));
    await tester.pumpAndSettle();
    expect(find.text('USAR 4 UNIDADES'), findsOneWidget);
    await tester.tap(find.text('LIMPAR'));
    await tester.pumpAndSettle();
    expect(find.text('USAR 0 UNIDADES'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, 'a 10');
    await tester.pumpAndSettle();
    expect(find.text('MARCAR TODAS'), findsNothing);
    await tester.tap(find.text('MARCAR AS 2 VISÍVEIS'));
    await tester.pumpAndSettle();
    expect(find.text('USAR 2 UNIDADES'), findsOneWidget);

    await tester.enterText(find.byType(TextField).last, '');
    await tester.pumpAndSettle();
    await tester.tap(find.text('MARCAR BLOCO B'));
    await tester.pumpAndSettle();
    expect(find.text('USAR 3 UNIDADES'), findsOneWidget);
    await tester.tap(find.text('USAR 3 UNIDADES'));
    await tester.pumpAndSettle();

    final salvar = find.text('SALVAR');
    await tester.ensureVisible(salvar);
    await tester.tap(salvar);
    await tester.pumpAndSettle();
    final insert = pedidos.where((r) => r.url.path.endsWith('/comunicados/insert')).single;
    final corpo = jsonDecode(insert.body)['comunicado'] as Map;
    expect(corpo['alvo'], 'unidades');
    expect((corpo['unidades'] as List).toSet(), {11, 12, 13});
  });
}
