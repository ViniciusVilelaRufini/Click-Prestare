import 'package:click/pages/shared/notificacoes/detalhes_evento.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

Map<String, dynamic> _evento({
  String categoria = 'visitante',
  String tipo = 'visitante',
  Object? idVisita = 42,
  String? foto = 'https://exemplo.test/f.jpg',
}) =>
    {
      'evento': 'entrada',
      'categoria': categoria,
      'tipo_pessoa': tipo,
      'nome': 'Fulano de Tal',
      'condominio': 'Boa vista',
      'tipo_dispositivo': 'facial',
      'confianca': 0.97,
      'foto': foto,
      'id_visita': idVisita,
    };

Future<void> _montar(WidgetTester t, Map evento,
    {int? idCadastro, void Function(int)? onVer}) async {
  await t.binding.setSurfaceSize(const Size(400, 1000));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await t.pumpWidget(MaterialApp(
    home: Scaffold(
      body: DetalhesEvento(
        evento: evento,
        dataHora: '30/11/2026 às 12:44',
        metodoIcone: PhosphorIcons.scan,
        metodoRotulo: 'Facial',
        idCadastro: idCadastro,
        onVerCadastro: onVer,
        onFechar: () {},
      ),
    ),
  ));
  await t.pump();
}

void main() {
  group('cadastroDoEvento', () {
    test('visitante e prestador com id_visita abrem o cadastro (morador/síndico)', () {
      expect(cadastroDoEvento(_evento(), userType: 'morador'), 42);
      expect(cadastroDoEvento(_evento(tipo: 'prestador', idVisita: '7'), userType: 'sindico'), 7);
    });

    test('sem id_visita, evento do próprio morador ou tipo morador: nada a abrir', () {
      expect(cadastroDoEvento(_evento(idVisita: null), userType: 'morador'), isNull);
      expect(cadastroDoEvento(_evento(idVisita: 0), userType: 'morador'), isNull);
      expect(cadastroDoEvento(_evento(categoria: 'voce'), userType: 'morador'), isNull);
      expect(cadastroDoEvento(_evento(tipo: 'morador'), userType: 'morador'), isNull);
    });

    test('porteiro não edita cadastro feito pelo morador', () {
      expect(cadastroDoEvento(_evento(), userType: 'funcionario'), isNull);
    });
  });

  group('DetalhesEvento', () {
    testWidgets('mostra a foto quando o evento tem foto', (t) async {
      await _montar(t, _evento());
      expect(find.byKey(const Key('detalhes-evento-foto')), findsOneWidget);
      expect(find.text('Fulano de Tal'), findsOneWidget);
    });

    testWidgets('sem foto não reserva espaço para ela', (t) async {
      await _montar(t, _evento(foto: ''));
      expect(find.byKey(const Key('detalhes-evento-foto')), findsNothing);
    });

    testWidgets('"Ver cadastro" chama com o id da visita', (t) async {
      int? aberto;
      await _montar(t, _evento(), idCadastro: 42, onVer: (id) => aberto = id);
      await t.tap(find.text('VER CADASTRO'));
      expect(aberto, 42);
      expect(find.text('FECHAR'), findsOneWidget);
    });

    testWidgets('sem cadastro, só o botão Fechar', (t) async {
      await _montar(t, _evento(idVisita: null));
      expect(find.text('VER CADASTRO'), findsNothing);
      expect(find.text('FECHAR'), findsOneWidget);
    });
  });
}
