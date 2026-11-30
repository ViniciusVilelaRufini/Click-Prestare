import 'package:click/pages/shared/interfone/controles_chamada.dart';
import 'package:click/services/interfone/interfone_api.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:phosphor_flutter/phosphor_flutter.dart';

Widget _app(Widget filho, {bool leitorDeTela = false}) => MaterialApp(
      theme: ThemeData.dark(),
      home: Builder(
        builder: (context) => MediaQuery(
          data: MediaQuery.of(context).copyWith(accessibleNavigation: leitorDeTela),
          child: Scaffold(body: Center(child: SizedBox(width: 360, child: filho))),
        ),
      ),
    );

void main() {
  group('BotaoRedondoChamada', () {
    testWidgets('círculo de pelo menos 64 px, rótulo embaixo e toque', (tester) async {
      var toques = 0;
      await tester.pumpWidget(_app(BotaoRedondoChamada(
        key: const Key('b'),
        rotulo: 'Mudo',
        icone: PhosphorIcons.microphone,
        aoTocar: () => toques++,
      )));
      final circulo = tester.getSize(find.byKey(const Key('b-circulo')));
      expect(circulo.width, greaterThanOrEqualTo(64));
      expect(circulo.height, greaterThanOrEqualTo(64));
      expect(find.text('Mudo'), findsOneWidget);
      expect(tester.getTopLeft(find.text('Mudo')).dy, greaterThan(tester.getBottomLeft(find.byKey(const Key('b-circulo'))).dy - 1));
      await tester.tap(find.text('Mudo'));
      expect(toques, 1);
    });

    testWidgets('leitor de tela: rótulo, botão e estado ligado', (tester) async {
      final h = tester.ensureSemantics();
      await tester.pumpWidget(_app(BotaoRedondoChamada(
        rotulo: 'Alto-falante',
        icone: PhosphorIcons.speakerHigh,
        alternavel: true,
        ligado: true,
        aoTocar: () {},
      )));
      expect(
        tester.getSemantics(find.bySemanticsLabel('Alto-falante')),
        matchesSemantics(
          label: 'Alto-falante',
          isButton: true,
          hasToggledState: true,
          isToggled: true,
          hasEnabledState: true,
          isEnabled: true,
          hasTapAction: true,
        ),
      );
      h.dispose();
    });

    testWidgets('ligado pinta o círculo cheio; desligado não', (tester) async {
      Future<Color?> corCom(bool ligado) async {
        await tester.pumpWidget(_app(BotaoRedondoChamada(
          key: const Key('b'),
          rotulo: 'Mudo',
          icone: PhosphorIcons.microphone,
          alternavel: true,
          ligado: ligado,
          aoTocar: () {},
        )));
        final d = tester.widget<Container>(find.byKey(const Key('b-circulo'))).decoration as BoxDecoration;
        return d.color;
      }

      final ligado = await corCom(true);
      final desligado = await corCom(false);
      expect(ligado, isNot(desligado));
      expect(ligado, const Color(0xFFFFFFFF));
    });

    testWidgets('perigo (Encerrar) é vermelho', (tester) async {
      await tester.pumpWidget(_app(BotaoRedondoChamada(
        key: const Key('b'),
        rotulo: 'Encerrar',
        icone: PhosphorIcons.phoneDisconnect,
        perigo: true,
        aoTocar: () {},
      )));
      final d = tester.widget<Container>(find.byKey(const Key('b-circulo'))).decoration as BoxDecoration;
      expect(d.color, const Color(0xFFFF6B6B));
    });

    testWidgets('desabilitado não responde', (tester) async {
      await tester.pumpWidget(_app(const BotaoRedondoChamada(
        rotulo: 'Mudo',
        icone: PhosphorIcons.microphone,
        aoTocar: null,
      )));
      await tester.tap(find.text('Mudo'));
      expect(tester.takeException(), isNull);
    });
  });

  group('DeslizarParaAbrir', () {
    late int confirmacoes;
    setUp(() => confirmacoes = 0);

    Widget deslizar({bool habilitado = true, bool carregando = false, bool leitor = false}) => _app(
          DeslizarParaAbrir(
            habilitado: habilitado,
            carregando: carregando,
            aoConfirmar: () => confirmacoes++,
          ),
          leitorDeTela: leitor,
        );

    testWidgets('arrastar até o fim dispara uma vez', (tester) async {
      await tester.pumpWidget(deslizar());
      expect(find.text('Deslize para abrir'), findsOneWidget);
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(400, 0));
      await tester.pumpAndSettle();
      expect(confirmacoes, 1);
    });

    testWidgets('soltar antes do fim não dispara e o polegar volta', (tester) async {
      await tester.pumpWidget(deslizar());
      final inicio = tester.getTopLeft(find.byKey(const Key('deslizar-polegar')));
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(120, 0));
      await tester.pumpAndSettle();
      expect(confirmacoes, 0);
      expect(tester.getTopLeft(find.byKey(const Key('deslizar-polegar'))), inicio);
    });

    testWidgets('tocar não dispara', (tester) async {
      await tester.pumpWidget(deslizar());
      await tester.tap(find.byKey(const Key('deslizar-polegar')));
      await tester.tap(find.text('Deslize para abrir'));
      await tester.pumpAndSettle();
      expect(confirmacoes, 0);
    });

    testWidgets('desabilitado não dispara', (tester) async {
      await tester.pumpWidget(deslizar(habilitado: false));
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(400, 0));
      await tester.pumpAndSettle();
      expect(confirmacoes, 0);
    });

    testWidgets('carregando mostra o indicador e não dispara de novo; ao terminar o polegar volta', (tester) async {
      await tester.pumpWidget(deslizar());
      final inicio = tester.getTopLeft(find.byKey(const Key('deslizar-polegar')));
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(400, 0));
      await tester.pump();
      await tester.pumpWidget(deslizar(carregando: true));
      await tester.pump();
      expect(find.byType(CircularProgressIndicator), findsOneWidget);
      expect(find.text('Abrindo…'), findsOneWidget);
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(-400, 0));
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(400, 0));
      await tester.pump();
      expect(confirmacoes, 1);
      await tester.pumpWidget(deslizar());
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(find.byKey(const Key('deslizar-polegar'))), inicio);
    });

    testWidgets('com leitor de tela vira botão "Abrir portão" com confirmação', (tester) async {
      await tester.pumpWidget(deslizar(leitor: true));
      expect(find.byKey(const Key('deslizar-polegar')), findsNothing);
      await tester.tap(find.text('Abrir portão'));
      await tester.pumpAndSettle();
      expect(find.text('Abrir o portão agora?'), findsOneWidget);
      await tester.tap(find.text('Cancelar'));
      await tester.pumpAndSettle();
      expect(confirmacoes, 0);

      await tester.tap(find.text('Abrir portão'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Abrir'));
      await tester.pumpAndSettle();
      expect(confirmacoes, 1);
    });

    testWidgets('modo cadastrar: "Deslize para abrir e cadastrar" e botão acessível próprio', (tester) async {
      await tester.pumpWidget(_app(DeslizarParaAbrir(
        habilitado: true,
        carregando: false,
        cadastrar: true,
        aoConfirmar: () => confirmacoes++,
      )));
      expect(find.text('Deslize para abrir e cadastrar'), findsOneWidget);
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(400, 0));
      await tester.pumpAndSettle();
      expect(confirmacoes, 1);

      await tester.pumpWidget(_app(
        DeslizarParaAbrir(habilitado: true, carregando: false, cadastrar: true, aoConfirmar: () => confirmacoes++),
        leitorDeTela: true,
      ));
      await tester.tap(find.text('Abrir e cadastrar'));
      await tester.pumpAndSettle();
      expect(find.text('Abrir o portão e cadastrar o visitante?'), findsOneWidget);
      await tester.tap(find.text('Abrir'));
      await tester.pumpAndSettle();
      expect(confirmacoes, 2);
    });

    testWidgets('controle de deslizar tem rótulo para o leitor de tela', (tester) async {
      final h = tester.ensureSemantics();
      await tester.pumpWidget(deslizar());
      expect(find.bySemanticsLabel(RegExp('Abrir portão')), findsOneWidget);
      h.dispose();
    });
  });

  group('FaixaVisitante', () {
    testWidgets('nome e motivo numa linha', (tester) async {
      await tester.pumpWidget(_app(const FaixaVisitante(nome: 'Érica Vilela', motivo: 'amigo do morador')));
      expect(find.text('Érica Vilela · amigo do morador'), findsOneWidget);
    });

    testWidgets('só o nome quando não há motivo', (tester) async {
      await tester.pumpWidget(_app(const FaixaVisitante(nome: 'Érica Vilela')));
      expect(find.text('Érica Vilela'), findsOneWidget);
    });
  });

  group('SeloEscuta', () {
    testWidgets('textos de cada estado', (tester) async {
      for (final (estado, texto) in [
        ('ouvindo', 'IA ouvindo'),
        ('indisponivel', 'Escuta indisponível'),
        ('encerrada', 'Escuta encerrada'),
      ]) {
        await tester.pumpWidget(_app(SeloEscuta(estado: estado)));
        expect(find.text(texto), findsOneWidget);
      }
    });
  });

  group('BlocoVisitanteOuvido', () {
    late TextEditingController nome;
    late bool consentimento;
    late int edicoes;

    setUp(() {
      nome = TextEditingController(text: 'Érica Vilela');
      consentimento = false;
      edicoes = 0;
    });

    Widget bloco(SugestaoVisitante s) => _app(StatefulBuilder(
          builder: (context, setState) => SingleChildScrollView(
            child: BlocoVisitanteOuvido(
              sugestao: s,
              nome: nome,
              aoEditarNome: () => edicoes++,
              consentimentoRosto: consentimento,
              aoMudarConsentimento: (v) => setState(() => consentimento = v),
            ),
          ),
        ));

    testWidgets('título, nome editável, CPF mascarado e consentimento desmarcado', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        cpfMascarado: '***.***.**8-52',
        temCpf: true,
      )));
      expect(find.text('VISITANTE (ouvido pela IA — confira)'), findsOneWidget);
      expect(find.text('CPF ***.***.**8-52'), findsOneWidget);
      expect(find.text('Visitante autorizou o rosto'), findsOneWidget);
      expect(find.text('Só marque se a pessoa tem 18 anos ou mais.'), findsOneWidget);
      expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isFalse);
      expect(find.byKey(const Key('visitante-foto')), findsNothing);
      expect(find.byKey(const Key('visitante-bloqueado')), findsNothing);

      await tester.enterText(find.byKey(const Key('visitante-nome')), 'Érica V.');
      expect(nome.text, 'Érica V.');
      expect(edicoes, 1);

      await tester.tap(find.text('Visitante autorizou o rosto'));
      await tester.pump();
      expect(consentimento, isTrue);
    });

    testWidgets('sem CPF não mostra a linha do CPF', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela')));
      expect(find.textContaining('CPF'), findsNothing);
    });

    testWidgets('cadastro achado mostra a foto; bloqueado mostra o aviso', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        cpfMascarado: '***.***.**8-52',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela', fotoUrl: 'https://s3/p.jpg'),
      )));
      expect(find.byKey(const Key('visitante-foto')), findsOneWidget);
      expect(find.textContaining('Já tem cadastro'), findsOneWidget);
      expect(find.byKey(const Key('visitante-bloqueado')), findsNothing);

      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela', bloqueado: true),
      )));
      expect(find.byKey(const Key('visitante-bloqueado')), findsOneWidget);
      expect(find.text('Visitante BLOQUEADO no condomínio'), findsOneWidget);
    });
  });

  test('textoDoVisitante junta o que existir', () {
    expect(textoDoVisitante(' Érica ', ' amigo '), 'Érica · amigo');
    expect(textoDoVisitante('Érica', ''), 'Érica');
    expect(textoDoVisitante(null, 'amigo'), isNull);
    expect(textoDoVisitante('  ', null), isNull);
  });
}
