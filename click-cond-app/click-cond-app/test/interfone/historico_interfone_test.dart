import 'dart:convert';

import 'package:click/pages/settings/notification_settings.dart';
import 'package:click/pages/shared/interfone/detalhe_chamada_interfone.dart';
import 'package:click/pages/shared/interfone/historico_interfone.dart';
import 'package:click/pages/shared/visitantes/new_visitante.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/theme/app_colors.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/widgets/app/app_button.dart';
import 'package:click/widgets/app/linha_faixa.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _json = {'content-type': 'application/json; charset=utf-8'};

// "Agora" fixo: 30/11/2026 15:00 em Brasília (18:00 UTC).
DateTime _agora() => DateTime.utc(2026, 11, 30, 18);

final List<Map<String, dynamic>> _historicoNovo = [
  {
    'id': 3,
    'tipo': 'facial_unidade',
    'inicio': '2026-11-30T17:05:00.000Z', // hoje 14:05
    'resultado': 'atendida_morador',
    'porta_aberta': true,
    'titulo': 'Carlos Souza',
    'origem': 'portaria_virtual',
    'estado_rotulo': 'Você abriu',
    'estado_tom': 'ok',
    'porta_aberta_em': '2026-11-30T17:06:00.000Z',
    'motivo': 'Visita ao apartamento',
    'atendida_por_nome': 'Ana',
    'id_visita': 12,
    'pode_cadastrar': false,
    'duracao_s': 65,
  },
  {
    'id': 4,
    'tipo': 'facial_unidade',
    'inicio': '2026-11-29T20:00:00.000Z', // ontem 17:00
    'resultado': 'nao_atendida',
    'porta_aberta': false,
    'titulo': 'Entregador',
    'origem': 'entrega',
    'estado_rotulo': 'Não atendida',
    'estado_tom': 'alerta',
    'nao_atendida': true,
    'empresa': 'iFood',
    'pode_cadastrar': true,
  },
  {
    'id': 5,
    'tipo': 'unidade_portaria',
    'inicio': '2026-11-20T12:00:00.000Z', // 20/11
    'resultado': 'falha',
    'titulo': 'Portaria',
    'origem': 'voce_portaria',
    'estado_rotulo': 'Falhou: portaria offline',
    'estado_tom': 'alerta',
  },
];

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<String> rotas;
  late List<Object?> respostas;
  late Object? historico;
  late Object? painel;
  late int statusPainel;
  late Object? detalhe;
  late List<int> portoesLigados;
  late int ligacoesPortaria;

  setUp(() async {
    await ensureStorageReady();
    storageMorador({'token': 't', 'user': {'id': 4, 'name': 'Mora'}});
    rotas = [];
    respostas = [];
    historico = _historicoNovo;
    statusPainel = 200;
    painel = {
      'faciais': [
        {'id': 5, 'nome': 'Facial principal', 'conectado': true},
      ],
      'portaria_online': true,
      'pendentes': [],
      'nao_atendidas_novas': 1,
    };
    detalhe = {
      ..._historicoNovo.first,
      'foto_url': null,
      'porta_aberta_por_nome': 'Ana',
      'facial_nome': 'Facial principal',
    };
    portoesLigados = [];
    ligacoesPortaria = 0;
    ApiClient.client = MockClient((r) async {
      final path = r.url.path;
      rotas.add('${r.method} $path');
      if (path.endsWith('/interfone/historico/visto')) return http.Response('{}', 201, headers: _json);
      if (path.endsWith('/interfone/historico')) return http.Response(jsonEncode(historico), 200, headers: _json);
      if (path.endsWith('/interfone/painel')) return http.Response(jsonEncode(painel), statusPainel, headers: _json);
      if (path.contains('/interfone/chamadas/') && path.endsWith('/detalhe')) {
        return http.Response(jsonEncode(detalhe), detalhe == null ? 404 : 200, headers: _json);
      }
      if (path.endsWith('/responder')) {
        respostas.add(jsonDecode(r.body));
        return http.Response(jsonEncode({'id': 9, 'estado': 'autorizado', 'portao_aberto': true}), 201, headers: _json);
      }
      if (path.endsWith('/users/settings')) {
        return http.Response(jsonEncode({'notif_encomendas': 1}), 200, headers: _json);
      }
      if (path.endsWith('/interfone/disponivel')) return http.Response(jsonEncode({'ativo': true}), 200, headers: _json);
      if (path.endsWith('/interfone/preferencia')) return http.Response(jsonEncode({'receber': true}), 200, headers: _json);
      return http.Response('[]', 200, headers: _json);
    });
  });

  tearDown(() async {
    ApiClient.restaurarPadroes();
    await storageLogout();
    Singleton.instance.reset();
  });

  Future<void> abrir(WidgetTester tester, {double largura = 400, double altura = 900}) async {
    tester.view.physicalSize = Size(largura * 3, altura * 3);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(
      home: HistoricoInterfonePage(
        idApartamento: 7,
        unidade: 'Bloco A · Apto 106',
        agora: _agora,
        aoLigarPortao: (ctx, facial) async => portoesLigados.add(facial.id),
        aoLigarPortaria: (ctx) async => ligacoesPortaria++,
      ),
    ));
    await tester.pumpAndSettle();
  }

  AppButton botao(WidgetTester tester, String label) =>
      tester.widget<AppButton>(find.widgetWithText(AppButton, label.toUpperCase()));

  testWidgets('ao abrir zera o selo (POST visto) e lê painel e histórico', (tester) async {
    await abrir(tester);
    expect(rotas, contains('POST /api/interfone/historico/visto'));
    expect(rotas, contains('GET /api/interfone/painel'));
    expect(rotas, contains('GET /api/interfone/historico'));
  });

  testWidgets('sem pendente: bloco do facial conectado com "Ver portão" que liga para ele', (tester) async {
    await abrir(tester);
    expect(find.text('Facial principal'), findsOneWidget);
    expect(find.text('Conectado'), findsOneWidget);
    await tester.tap(find.text('VER PORTÃO'));
    await tester.pumpAndSettle();
    expect(portoesLigados, [5]);
  });

  testWidgets('facial desconectado: "Ver portão" desabilitado', (tester) async {
    painel = {
      'faciais': [
        {'id': 5, 'nome': 'Facial principal', 'conectado': false},
      ],
      'portaria_online': true,
      'pendentes': [],
      'nao_atendidas_novas': 0,
    };
    await abrir(tester);
    expect(find.text('Desconectado'), findsOneWidget);
    expect(botao(tester, 'Ver portão').onPressed, isNull);
  });

  testWidgets('com pendente: card com foto/nome/entrega e Autorizar responde o pedido', (tester) async {
    painel = {
      'faciais': [
        {'id': 5, 'nome': 'Facial principal', 'conectado': true},
      ],
      'portaria_online': true,
      'pendentes': [
        {
          'id_pedido': 9,
          'id_chamada': 40,
          'nome': 'Joana',
          'foto_url': null,
          'tipo': 'entrega',
          'empresa': 'iFood',
          'criado_em': '2026-11-30T17:58:00.000Z',
        },
      ],
      'nao_atendidas_novas': 0,
    };
    await abrir(tester);
    expect(find.text('Joana'), findsOneWidget);
    expect(find.text('Entrega · iFood'), findsOneWidget);
    // Com pendente, o bloco do facial dá lugar ao card.
    expect(find.text('VER PORTÃO'), findsNothing);
    await tester.tap(find.text('AUTORIZAR'));
    await tester.pumpAndSettle();
    expect(rotas, contains('POST /api/interfone/pedidos/9/responder'));
    expect(respostas.single, {'decisao': 'autorizar'});
  });

  testWidgets('Negar responde negar', (tester) async {
    painel = {
      'faciais': [],
      'portaria_online': true,
      'pendentes': [
        {'id_pedido': 9, 'nome': 'Joana', 'tipo': 'visita'},
      ],
      'nao_atendidas_novas': 0,
    };
    await abrir(tester);
    await tester.tap(find.text('NEGAR'));
    await tester.pumpAndSettle();
    expect(respostas.single, {'decisao': 'negar'});
  });

  testWidgets('portaria offline: botão desabilitado com "Portaria offline"', (tester) async {
    painel = {'faciais': [], 'portaria_online': false, 'pendentes': [], 'nao_atendidas_novas': 0};
    await abrir(tester);
    expect(find.text('LIGAR PARA A PORTARIA'), findsNothing);
    expect(botao(tester, 'Portaria offline').onPressed, isNull);
  });

  testWidgets('portaria online: "Ligar para a portaria" liga', (tester) async {
    await abrir(tester);
    await tester.tap(find.text('LIGAR PARA A PORTARIA'));
    await tester.pumpAndSettle();
    expect(ligacoesPortaria, 1);
  });

  testWidgets('lista agrupada por dia (Hoje, Ontem, dd/MM) com título, hora, estado e portão aberto', (tester) async {
    await abrir(tester, altura: 1400);
    expect(find.text('HOJE'), findsOneWidget);
    expect(find.text('ONTEM'), findsOneWidget);
    expect(find.text('20/11'), findsOneWidget);
    expect(find.text('Carlos Souza'), findsOneWidget);
    expect(find.text('VOCÊ ABRIU'), findsOneWidget);
    expect(find.textContaining('14:05'), findsWidgets);
    expect(find.text('Portão aberto 14:06'), findsOneWidget);
    // Cor do estado pelo tom.
    final ctx = tester.element(find.text('Carlos Souza'));
    final linhas = tester.widgetList<LinhaFaixa>(find.byType(LinhaFaixa)).toList();
    expect(linhas.firstWhere((l) => l.titulo == 'Carlos Souza').tom, AppColors.signalOk(ctx));
    expect(linhas.firstWhere((l) => l.titulo == 'Entregador').tom, AppColors.signalDanger(ctx));
  });

  testWidgets('filtros: Entregas mostra só a entrega; Portaria só a portaria', (tester) async {
    await abrir(tester, altura: 1400);
    await tester.tap(find.text('ENTREGAS'));
    await tester.pumpAndSettle();
    expect(find.text('Entregador'), findsOneWidget);
    expect(find.text('Carlos Souza'), findsNothing);
    expect(find.text('Portaria'), findsNothing);
    // Os filtros ficam numa linha que rola na horizontal: rola até o chip antes de tocar.
    await tester.ensureVisible(find.text('PORTARIA'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('PORTARIA'));
    await tester.pumpAndSettle();
    expect(find.text('Portaria'), findsOneWidget);
    expect(find.text('Entregador'), findsNothing);
    await tester.tap(find.text('VISITANTES'));
    await tester.pumpAndSettle();
    expect(find.text('Carlos Souza'), findsOneWidget);
    expect(find.text('Entregador'), findsNothing);
  });

  testWidgets('API antiga: sem painel some o topo; título e estado caem nos rótulos', (tester) async {
    statusPainel = 404;
    painel = {};
    historico = [
      {
        'id': 9,
        'tipo': 'facial_unidade',
        'inicio': '2026-11-30T16:05:00.000Z',
        'resultado': 'atendida_morador',
        'atendida_por_nome': 'Ana',
        'porta_aberta': true,
      },
    ];
    await abrir(tester);
    expect(find.text('VER PORTÃO'), findsNothing);
    expect(botao(tester, 'Ligar para a portaria').onPressed, isNotNull);
    expect(find.text('Interfone do portão'), findsOneWidget);
    expect(find.text('ATENDIDA POR ANA'), findsOneWidget);
    expect(find.text('Portão aberto'), findsOneWidget);
  });

  testWidgets('engrenagem abre as preferências do interfone (notificações)', (tester) async {
    await abrir(tester);
    await tester.tap(find.byKey(const Key('interfone-preferencias')));
    await tester.pumpAndSettle();
    expect(find.byType(NotificationSettingsPage), findsOneWidget);
  });

  testWidgets('toque na linha abre o detalhe: nome, motivo, quem atendeu, duração, portão e Ver cadastro', (tester) async {
    await abrir(tester);
    await tester.tap(find.text('Carlos Souza'));
    await tester.pumpAndSettle();
    expect(find.byType(DetalheChamadaInterfonePage), findsOneWidget);
    expect(rotas, contains('GET /api/interfone/chamadas/3/detalhe'));
    expect(find.text('Carlos Souza'), findsOneWidget);
    expect(find.text('Visita ao apartamento'), findsOneWidget);
    expect(find.text('Ana'), findsWidgets);
    expect(find.text('1 min 05 s'), findsOneWidget);
    expect(find.text('Ana · 14:06'), findsOneWidget);
    expect(find.text('VER CADASTRO'), findsOneWidget);
    expect(find.text('CADASTRAR VISITANTE'), findsNothing);
    await tester.ensureVisible(find.text('LIGAR PARA O PORTÃO'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('LIGAR PARA O PORTÃO'));
    await tester.pumpAndSettle();
    expect(portoesLigados, [5]);
  });

  testWidgets('detalhe com pode_cadastrar: "Cadastrar visitante" abre o cadastro com o nome', (tester) async {
    detalhe = {..._historicoNovo[1], 'titulo': 'Marcos Lima'};
    await abrir(tester, altura: 1400);
    await tester.tap(find.text('Entregador'));
    await tester.pumpAndSettle();
    expect(find.text('VER CADASTRO'), findsNothing);
    await tester.ensureVisible(find.text('CADASTRAR VISITANTE'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('CADASTRAR VISITANTE'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    final nv = tester.widget<NewVisitante>(find.byType(NewVisitante));
    expect(nv.isEdit, isFalse);
    expect(nv.reUseData?['nome'], 'Marcos Lima');
  });

  testWidgets('detalhe sem a rota nova (404) usa o item da lista', (tester) async {
    detalhe = null;
    await abrir(tester);
    await tester.tap(find.text('Carlos Souza'));
    await tester.pumpAndSettle();
    expect(find.text('Carlos Souza'), findsOneWidget);
    expect(find.text('Visita ao apartamento'), findsOneWidget);
  });

  testWidgets('tela estreita (320) e fonte grande: sem overflow', (tester) async {
    painel = {
      'faciais': [
        {'id': 5, 'nome': 'Facial principal da entrada social do condomínio', 'conectado': true},
      ],
      'portaria_online': false,
      'pendentes': [
        {'id_pedido': 9, 'nome': 'Joana Maria da Silva Albuquerque Pereira', 'tipo': 'entrega', 'empresa': 'Mercado Livre Express'},
      ],
      'nao_atendidas_novas': 0,
    };
    tester.platformDispatcher.textScaleFactorTestValue = 1.6;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await abrir(tester, largura: 320, altura: 640);
    expect(tester.takeException(), isNull);
    await tester.scrollUntilVisible(find.text('Carlos Souza'), 200, scrollable: find.byType(Scrollable).first);
    await tester.tap(find.text('Carlos Souza'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
  });

  test('origem pelo tipo quando a API não manda', () {
    expect(origemDoItem(const ItemHistoricoInterfone(id: 1, tipo: 'unidade_facial')), 'voce_portao');
    expect(origemDoItem(const ItemHistoricoInterfone(id: 1, tipo: 'portaria_unidade')), 'portaria');
    expect(rotuloTipoChamada('unidade_facial'), 'Portão (você ligou)');
  });

  test('nome do cadastro ignora rótulos genéricos da API (Entrega, Entregador, Visitante)', () {
    expect(nomeParaCadastro('Marcos Lima'), 'Marcos Lima');
    expect(nomeParaCadastro('Entrega'), isNull);
    expect(nomeParaCadastro('Entregador'), isNull);
    expect(nomeParaCadastro('Visitante'), isNull);
    expect(nomeParaCadastro('Portão (você ligou)'), isNull);
    expect(nomeParaCadastro(null), isNull);
  });

  testWidgets('estado fora da lista aparece como veio, com a cor do tom', (tester) async {
    historico = [
      {'id': 8, 'tipo': 'facial_unidade', 'inicio': '2026-11-30T17:00:00.000Z', 'titulo': 'Entrega', 'origem': 'entrega', 'estado_rotulo': 'Maria abriu', 'estado_tom': 'ok'},
    ];
    await abrir(tester);
    expect(find.text('MARIA ABRIU'), findsOneWidget);
    final ctx = tester.element(find.text('Entrega').first);
    expect(tester.widget<LinhaFaixa>(find.byType(LinhaFaixa)).tom, AppColors.signalOk(ctx));
  });
}
