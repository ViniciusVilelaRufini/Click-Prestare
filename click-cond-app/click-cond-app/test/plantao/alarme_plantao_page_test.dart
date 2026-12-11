import 'package:click/pages/plantao/alarme_plantao_page.dart';
import 'package:click/pages/shared/interfone/tela_chamada.dart';
import 'package:click/services/plantao/alarme_plantao_api.dart';
import 'dart:async';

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
  late List<bool> bloqueio;

  setUp(() {
    detalhe = _det();
    respostaCiente = const ResultadoAlarme(TipoResultadoAlarme.ok);
    respostaNaoPosso = const ResultadoAlarme(TipoResultadoAlarme.ok);
    desbloqueia = true;
    eventos = [];
    fechou = 0;
    bloqueio = [];
    AlarmeNaTela.redefinirParaTeste(sobreBloqueio: (ligar) async => bloqueio.add(ligar));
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

  testWidgets('mostra título, condomínio e repetições', (tester) async {
    detalhe = _det(repeticoes: 3);
    await abrir(tester);
    expect(find.text('Pânico acionado'), findsOneWidget);
    expect(find.textContaining('Res. Boa Vista'), findsOneWidget);
    expect(find.text('Repetiu 3 vezes'), findsOneWidget);
    expect(find.text('Ciente — vou verificar'), findsOneWidget);
    await fecharTela(tester);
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
      // A faixa não cobre o topo da chamada: a área segura dela desce.
      final mq = MediaQuery.of(tester.element(find.text('TELA DA CHAMADA')));
      expect(mq.padding.top, greaterThanOrEqualTo(FaixaAlarme.altura));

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

  group('"sobre o bloqueio" pelo estado global (G1)', () {
    const a = PedidoAlarme(id: 1, titulo: 'Pânico', doPush: true);
    const b = PedidoAlarme(id: 2, titulo: 'Porta violada', doPush: true);

    test('liga com alarme tocando; desliga no fim, no passou e ao fechar', () {
      AlarmeNaTela.mostrar(a);
      expect(bloqueio, [true]);
      AlarmeNaTela.encerrar(1, 'Bia está cuidando');
      expect(bloqueio, [true, false]);
      AlarmeNaTela.fechar(1);
      expect(bloqueio, [true, false]);

      AlarmeNaTela.mostrar(a);
      AlarmeNaTela.passou(1);
      expect(bloqueio.last, isFalse);
      AlarmeNaTela.fechar(1);
      expect(AlarmeNaTela.ativo, isFalse);
      expect(bloqueio.last, isFalse);
    });

    test('trocar um alarme pelo outro não desliga', () {
      AlarmeNaTela.mostrar(a);
      AlarmeNaTela.mostrar(b);
      AlarmeNaTela.verOutro();
      expect(AlarmeNaTela.atual.value!.id, 2);
      expect(bloqueio, [true]);
      // Fechar o 2 traz o 1 (ainda tocando) de volta, ligado.
      AlarmeNaTela.fechar(2);
      expect(AlarmeNaTela.atual.value!.id, 1);
      expect(bloqueio, [true]);
    });

    test('faixa sobre a chamada desliga; Ver religa', () {
      ChamadaNaTela.mostrar(const PedidoChamada(id: 9));
      AlarmeNaTela.mostrar(a);
      expect(bloqueio, [false]);
      AlarmeNaTela.expandir();
      expect(bloqueio, [false, true]);
    });

    test('rede de segurança: forçar manda o estado mesmo sem mudança', () {
      AlarmeNaTela.sincronizarBloqueio(forcar: true);
      AlarmeNaTela.sincronizarBloqueio(forcar: true);
      expect(bloqueio, [false, false]);
    });
  });

  group('mesmo alarme volta a tocar (G2)', () {
    test('fim/passou + push novo do mesmo id → tela nova tocando', () {
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1, doPush: true, passo: 0));
      final g1 = AlarmeNaTela.atual.value!.geracao;
      AlarmeNaTela.passou(1);
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1, doPush: true, passo: 100));
      final p = AlarmeNaTela.atual.value!;
      expect(p.tocando, isTrue);
      expect(p.passo, 100);
      expect(p.geracao, isNot(g1));
      expect(bloqueio.last, isTrue);
    });

    test('toque na notificação do mesmo id tocando não recria a tela', () {
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1, doPush: true));
      final g = AlarmeNaTela.atual.value!.geracao;
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1));
      expect(AlarmeNaTela.atual.value!.geracao, g);
    });

    testWidgets('tela no passou: sem "Não posso", Ciente funciona; o push do "todos" volta a tocar', (tester) async {
      Widget app() => MaterialApp(
            builder: (context, child) => PainelAlarme(
              construir: (p, fechar) => AlarmePlantaoPage(
                key: ValueKey('${p.id}-${p.geracao}'),
                pedido: p,
                aoFechar: fechar,
                consultar: (id) async => detalhe,
                ciente: (id) async {
                  eventos.add('ciente');
                  return respostaCiente;
                },
                naoPosso: (id) async => respostaNaoPosso,
                desbloquear: () async => true,
                pararSom: (id) async => eventos.add('parar_som'),
                avisar: (id, t) async {},
              ),
              child: child,
            ),
            home: const Scaffold(body: Text('HOME')),
          );
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app());
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 7, titulo: 'Pânico acionado', doPush: true, passo: 0));
      await tester.pump();
      await tester.pump();
      expect(find.text('Não posso agora'), findsOneWidget);

      AlarmeNaTela.passou(7);
      await tester.pump();
      expect(find.text('Não posso agora'), findsNothing);
      expect(find.text(textoPassouNaTela), findsOneWidget);
      expect(find.text('Ciente — vou verificar'), findsOneWidget);

      AlarmeNaTela.mostrar(const PedidoAlarme(id: 7, titulo: 'Pânico acionado', doPush: true, passo: 100));
      await tester.pump();
      await tester.pump();
      expect(find.text(textoPassouNaTela), findsNothing);
      await tester.tap(find.text('Ciente — vou verificar'));
      await tester.pump();
      expect(eventos, contains('ciente'));
      expect(find.text('Ciente registrado. Os outros responsáveis foram avisados.'), findsOneWidget);
      AlarmeNaTela.fechar(7);
      await tester.pump();
    });
  });

  group('dois alarmes (G4)', () {
    testWidgets('o da tela fica; o segundo vira faixa "Outro alarme — Ver"', (tester) async {
      await tester.pumpWidget(MaterialApp(
        builder: (context, child) => PainelAlarme(construir: (p, fechar) => Text('TELA ${p.id}'), child: child),
        home: const Scaffold(body: Text('HOME')),
      ));
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 1, titulo: 'Pânico', doPush: true));
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 2, titulo: 'Porta violada', doPush: true));
      await tester.pump();
      expect(find.text('TELA 1'), findsOneWidget);
      expect(find.text('Outro alarme: Porta violada'), findsOneWidget);
      await tester.tap(find.text('Ver'));
      await tester.pump();
      expect(find.text('TELA 2'), findsOneWidget);
      expect(find.text('Outro alarme: Pânico'), findsOneWidget);
    });

    testWidgets('Ciente em voo quando a página sai: o som para e o fim fica registrado', (tester) async {
      final resposta = Completer<ResultadoAlarme>();
      final terminais = <int>[];
      AlarmeNaTela.aoTerminal = terminais.add;
      AlarmeNaTela.mostrar(const PedidoAlarme(id: 7, doPush: true));
      await abrir(
        tester,
        AlarmePlantaoPage(
          pedido: const PedidoAlarme(id: 7),
          aoFechar: () {},
          consultar: (id) async => detalhe,
          ciente: (id) => resposta.future,
          naoPosso: (id) async => respostaNaoPosso,
          desbloquear: () async => true,
          pararSom: (id) async => eventos.add('parar_som:$id'),
          avisar: (id, t) async {},
        ),
      );
      await tester.tap(find.text('Ciente — vou verificar'));
      await tester.pump();
      await fecharTela(tester);
      resposta.complete(const ResultadoAlarme(TipoResultadoAlarme.ok));
      await tester.pump();
      expect(eventos, contains('parar_som:7'));
      expect(terminais, [7]);
      expect(AlarmeNaTela.atual.value!.tocando, isFalse);
    });
  });

  test('"Não posso" no "todos" não fala em próximo', () {
    expect(textoDoNaoPosso(0), 'Você passou o alarme para o próximo responsável.');
    expect(textoDoNaoPosso(100), 'Você saiu deste alarme; os outros responsáveis continuam sendo chamados.');
  });
}
