import 'package:click/pages/plantao/alarme_plantao_page.dart';
import 'package:click/pages/shared/interfone/tela_chamada.dart';
import 'package:click/services/plantao/alarme_plantao_api.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

AlarmeDetalhe _det({String estado = 'tocando', bool alvo = true, String? cienteNome, int repeticoes = 0}) =>
    AlarmeDetalhe(
      id: 7,
      motivo: 'alarme',
      titulo: 'Pânico acionado',
      corpo: 'Botão da guarita',
      condominio: 'Res. Boa Vista',
      estado: estado,
      cienteNome: cienteNome,
      souAlvoAgora: alvo,
      repeticoes: repeticoes,
    );

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late AlarmeDetalhe detalhe;
  late ResultadoAlarme respostaCiente;
  late ResultadoAlarme respostaNaoPosso;
  late bool desbloqueia;
  late List<String> eventos;
  late int fechou;

  setUp(() {
    detalhe = _det();
    respostaCiente = const ResultadoAlarme(TipoResultadoAlarme.ok);
    respostaNaoPosso = const ResultadoAlarme(TipoResultadoAlarme.ok);
    desbloqueia = true;
    eventos = [];
    fechou = 0;
    AlarmeNaTela.redefinirParaTeste();
    ChamadaNaTela.redefinirParaTeste();
  });

  tearDown(() {
    AlarmeNaTela.redefinirParaTeste();
    ChamadaNaTela.redefinirParaTeste();
  });

  Widget pagina({PedidoAlarme pedido = const PedidoAlarme(id: 7, titulo: 'Pânico acionado')}) => AlarmePlantaoPage(
        pedido: pedido,
        aoFechar: () => fechou++,
        consultar: (id) async {
          eventos.add('consultar');
          return detalhe;
        },
        ciente: (id) async {
          eventos.add('ciente');
          return respostaCiente;
        },
        naoPosso: (id) async {
          eventos.add('nao_posso');
          return respostaNaoPosso;
        },
        desbloquear: () async {
          eventos.add('desbloquear');
          return desbloqueia;
        },
        sobreBloqueio: (ligar) async => eventos.add('bloqueio:$ligar'),
        pararSom: (id) async => eventos.add('parar_som'),
        avisar: (id, texto) async => eventos.add('avisar:$texto'),
        intervalo: const Duration(seconds: 2),
      );

  Future<void> abrir(WidgetTester tester, [Widget? w]) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(MaterialApp(home: w ?? pagina()));
    await tester.pump();
  }

  Future<void> fecharTela(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump();
  }

  testWidgets('mostra título, condomínio e repetições; liga o "sobre o bloqueio"', (tester) async {
    detalhe = _det(repeticoes: 3);
    await abrir(tester);
    expect(find.text('Pânico acionado'), findsOneWidget);
    expect(find.textContaining('Res. Boa Vista'), findsOneWidget);
    expect(find.text('Repetiu 3 vezes'), findsOneWidget);
    expect(find.text('Ciente — vou verificar'), findsOneWidget);
    expect(eventos.first, 'bloqueio:true');
    await fecharTela(tester);
    expect(eventos.last, 'bloqueio:false');
  });

  testWidgets('"Não posso" só aparece para o alvo da vez', (tester) async {
    detalhe = _det(alvo: false);
    await abrir(tester);
    expect(find.text('Não posso agora'), findsNothing);
    await fecharTela(tester);

    detalhe = _det(alvo: true);
    await abrir(tester);
    expect(find.text('Não posso agora'), findsOneWidget);
    await fecharTela(tester);
  });

  testWidgets('Ciente 200: pede o desbloqueio, confirma, para o som e mostra o resultado', (tester) async {
    await abrir(tester);
    await tester.tap(find.text('Ciente — vou verificar'));
    await tester.pump();
    expect(eventos, containsAllInOrder(['desbloquear', 'ciente', 'parar_som']));
    expect(find.text('Ciente registrado. Os outros responsáveis foram avisados.'), findsOneWidget);
    expect(find.text('Fechar'), findsOneWidget);
    await tester.tap(find.text('Fechar'));
    expect(fechou, 1);
    await fecharTela(tester);
  });

  testWidgets('Ciente sem desbloquear não chama a API', (tester) async {
    desbloqueia = false;
    await abrir(tester);
    await tester.tap(find.text('Ciente — vou verificar'));
    await tester.pump();
    expect(eventos, isNot(contains('ciente')));
    expect(find.text('Desbloqueie o celular para confirmar.'), findsOneWidget);
    await fecharTela(tester);
  });

  testWidgets('Ciente 409: mostra quem já está cuidando', (tester) async {
    respostaCiente = const ResultadoAlarme(TipoResultadoAlarme.jaCiente, cienteNome: 'Carlos');
    await abrir(tester);
    await tester.tap(find.text('Ciente — vou verificar'));
    await tester.pump();
    expect(find.text('Carlos já está cuidando'), findsOneWidget);
    expect(find.text('Ciente — vou verificar'), findsNothing);
    await fecharTela(tester);
  });

  testWidgets('Ciente 410: alarme encerrado', (tester) async {
    respostaCiente = const ResultadoAlarme(TipoResultadoAlarme.encerrado);
    await abrir(tester);
    await tester.tap(find.text('Ciente — vou verificar'));
    await tester.pump();
    expect(find.text('Alarme encerrado'), findsOneWidget);
    await fecharTela(tester);
  });

  testWidgets('Ciente 401: pede para entrar no app, silencia o som aqui e deixa fechar', (tester) async {
    respostaCiente = const ResultadoAlarme(TipoResultadoAlarme.semSessao);
    await abrir(tester);
    await tester.tap(find.text('Ciente — vou verificar'));
    await tester.pump();
    expect(find.text('Entre no app para confirmar'), findsOneWidget);
    expect(eventos, contains('avisar:Entre no app para confirmar'));
    expect(find.text('Fechar'), findsOneWidget);
    await fecharTela(tester);
  });

  testWidgets('Não posso 200 passa adiante; 409 esconde o botão', (tester) async {
    await abrir(tester);
    await tester.tap(find.text('Não posso agora'));
    await tester.pump();
    expect(eventos, contains('nao_posso'));
    expect(find.text('Você passou o alarme para o próximo responsável.'), findsOneWidget);
    await fecharTela(tester);

    respostaNaoPosso = const ResultadoAlarme(TipoResultadoAlarme.naoEAVez);
    await abrir(tester);
    await tester.tap(find.text('Não posso agora'));
    await tester.pump();
    expect(find.text('Não posso agora'), findsNothing);
    expect(find.text('O alarme já passou para outro responsável'), findsOneWidget);
    await fecharTela(tester);
  });

  testWidgets('vigia: outro deu Ciente → "Fulano está cuidando" e o som para', (tester) async {
    await abrir(tester);
    expect(find.text('Ciente — vou verificar'), findsOneWidget);
    detalhe = _det(estado: 'ciente', cienteNome: 'Bia');
    await tester.pump(const Duration(seconds: 2));
    await tester.pump();
    expect(find.text('Bia está cuidando'), findsOneWidget);
    expect(eventos, contains('parar_som'));
    await fecharTela(tester);
  });

  testWidgets('aberto pelo Ciente da notificação: confirma sozinho', (tester) async {
    await abrir(tester, pagina(pedido: const PedidoAlarme(id: 7, cienteAoAbrir: true)));
    await tester.pump();
    expect(eventos, containsAllInOrder(['desbloquear', 'ciente']));
    await fecharTela(tester);
  });

  group('painel acima do Navigator', () {
    Widget app() => MaterialApp(
          builder: (context, child) => PainelAlarme(
            construir: (p, fechar) => const Text('TELA DO ALARME'),
            child: PainelChamada(construir: (p, fechar) => const Text('TELA DA CHAMADA'), child: child),
          ),
          home: const Scaffold(body: Text('HOME')),
        );

    testWidgets('alarme cobre o app', (tester) async {
      await tester.pumpWidget(app());
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1, titulo: 'Pânico'));
      await tester.pump();
      expect(find.text('TELA DO ALARME'), findsOneWidget);
      expect(AlarmeNaTela.consumirVoltar(), isTrue);
      AlarmeNaTela.fechar(1);
      await tester.pump();
      expect(find.text('TELA DO ALARME'), findsNothing);
    });

    testWidgets('não cobre a chamada do interfone ativa: faixa no topo com "Ver"', (tester) async {
      await tester.pumpWidget(app());
      ChamadaNaTela.mostrar(const PedidoChamada(id: 9));
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1, titulo: 'Pânico acionado'));
      await tester.pump();
      expect(find.text('TELA DA CHAMADA'), findsOneWidget);
      expect(find.text('TELA DO ALARME'), findsNothing);
      expect(find.text('Pânico acionado'), findsOneWidget);
      // O voltar segue com a chamada.
      expect(AlarmeNaTela.consumirVoltar(), isFalse);

      await tester.tap(find.text('Ver'));
      await tester.pump();
      expect(find.text('TELA DO ALARME'), findsOneWidget);
      // Voltar recolhe o alarme para a faixa.
      expect(AlarmeNaTela.consumirVoltar(), isTrue);
      await tester.pump();
      expect(find.text('TELA DO ALARME'), findsNothing);

      // A chamada acabou: o alarme volta a cobrir a tela.
      ChamadaNaTela.fechar(9);
      await tester.pump();
      expect(find.text('TELA DO ALARME'), findsOneWidget);
    });
  });

  test('ícone por motivo', () {
    expect(iconeDoAlarme('alarme', 'Pânico acionado'), Icons.sos);
    expect(iconeDoAlarme('alarme', 'Porta violada — Portão 2'), Icons.door_front_door);
    expect(iconeDoAlarme('voz_fora', ''), Icons.headset_off);
    expect(iconeDoAlarme('emergencia', ''), Icons.emergency);
  });
}
