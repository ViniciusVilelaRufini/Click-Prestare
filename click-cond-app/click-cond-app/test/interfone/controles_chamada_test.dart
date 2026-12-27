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
        final d = tester.widget<AnimatedContainer>(find.byKey(const Key('b-circulo'))).decoration as BoxDecoration;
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
      final d = tester.widget<AnimatedContainer>(find.byKey(const Key('b-circulo'))).decoration as BoxDecoration;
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

    testWidgets('modo entrega: "Deslize para abrir para a entrega" e botão acessível próprio', (tester) async {
      await tester.pumpWidget(_app(DeslizarParaAbrir(
        habilitado: true,
        carregando: false,
        entrega: true,
        aoConfirmar: () => confirmacoes++,
      )));
      expect(find.text('Deslize para abrir para a entrega'), findsOneWidget);
      await tester.drag(find.byKey(const Key('deslizar-polegar')), const Offset(400, 0));
      await tester.pumpAndSettle();
      expect(confirmacoes, 1);

      await tester.pumpWidget(_app(
        DeslizarParaAbrir(habilitado: true, carregando: false, entrega: true, aoConfirmar: () => confirmacoes++),
        leitorDeTela: true,
      ));
      await tester.tap(find.text('Abrir para a entrega'));
      await tester.pumpAndSettle();
      expect(find.text('Abrir o portão para a entrega?'), findsOneWidget);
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
    late String validade;

    setUp(() {
      nome = TextEditingController(text: 'Érica Vilela');
      consentimento = false;
      edicoes = 0;
      validade = 'hoje';
    });

    Widget bloco(SugestaoVisitante s) => _app(StatefulBuilder(
          builder: (context, setState) => SingleChildScrollView(
            child: BlocoVisitanteOuvido(
              sugestao: s,
              nome: nome,
              aoEditarNome: () => edicoes++,
              consentimentoRosto: consentimento,
              aoMudarConsentimento: (v) => setState(() => consentimento = v),
              validade: validade,
              aoMudarValidade: (v) => setState(() => validade = v),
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

    testWidgets('cadastro achado mostra a foto; bloqueio nunca é mostrado ao morador (R-cpf3)', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        cpfMascarado: '***.***.**8-52',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela', fotoUrl: 'https://s3/p.jpg'),
      )));
      expect(find.byKey(const Key('visitante-foto')), findsOneWidget);
      expect(find.text('Já cadastrado: Érica Vilela'), findsOneWidget);
      expect(find.byKey(const Key('visitante-nome')), findsNothing);
      expect(find.byKey(const Key('visitante-bloqueado')), findsNothing);

      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela', bloqueado: true),
      )));
      expect(find.byKey(const Key('visitante-bloqueado')), findsNothing);
      expect(find.textContaining('BLOQUEADO'), findsNothing);
    });

    testWidgets('cadastro achado com nome diferente do ouvido: mostra "Ouvido: …"', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Erika Vilella',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela'),
      )));
      expect(find.text('Ouvido: Erika Vilella'), findsOneWidget);
      expect(find.text('Já cadastrado: Érica Vilela'), findsOneWidget);

      // Igual ao cadastro (sem diferença de caixa/espaço): nada a mostrar.
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'érica vilela ',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela'),
      )));
      expect(find.textContaining('Ouvido:'), findsNothing);

      // Acentos, caixa e espaços extras não contam.
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: '  ERICA   vilela',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela'),
      )));
      expect(find.textContaining('Ouvido:'), findsNothing);
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Joao Conceicao',
        temCpf: true,
        cadastro: CadastroOuvido(encontrado: true, nome: 'João Conceição'),
      )));
      expect(find.textContaining('Ouvido:'), findsNothing);

      // Sem cadastro achado também não.
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Erika Vilella')));
      expect(find.textContaining('Ouvido:'), findsNothing);
    });

    testWidgets('cadastro com rosto: "Rosto já cadastrado" no lugar da caixa', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        temCpf: true,
        fotoRostoUrl: 'https://s3/rosto.jpg',
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela', temRosto: true),
      )));
      expect(find.text('Rosto já cadastrado'), findsOneWidget);
      expect(find.byType(Checkbox), findsNothing);
      expect(find.text('Visitante autorizou o rosto'), findsNothing);
      expect(find.byKey(const Key('visitante-foto-rosto')), findsNothing);
    });

    testWidgets('sem rosto: caixa com a miniatura da foto que vai ao facial', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(
        nome: 'Érica Vilela',
        fotoRostoUrl: 'https://s3/rosto.jpg',
        cadastro: CadastroOuvido(encontrado: true, nome: 'Érica Vilela'),
      )));
      expect(find.text('Visitante autorizou o rosto'), findsOneWidget);
      expect(find.byKey(const Key('visitante-foto-rosto')), findsOneWidget);
      expect(find.text('A foto será tirada ao cadastrar.'), findsNothing);
      expect(find.text('Rosto já cadastrado'), findsNothing);
    });

    testWidgets('sem foto disponível: a caixa avisa que a foto será tirada ao cadastrar', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela')));
      expect(find.text('Visitante autorizou o rosto'), findsOneWidget);
      expect(find.byKey(const Key('visitante-foto-rosto')), findsNothing);
      expect(find.text('A foto será tirada ao cadastrar.'), findsOneWidget);
    });

    testWidgets('motivo ouvido aparece no bloco', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela', motivo: 'entregar um documento')));
      expect(find.text('Motivo: entregar um documento'), findsOneWidget);

      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela')));
      expect(find.textContaining('Motivo:'), findsNothing);
    });

    testWidgets('validade: três opções, "Só hoje" por padrão, e troca', (tester) async {
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela')));
      expect(find.text('Só hoje'), findsOneWidget);
      expect(find.text('Esta semana'), findsOneWidget);
      expect(find.text('Sempre que vier'), findsOneWidget);
      bool marcada(String chave) => tester.widget<OpcaoValidade>(find.byKey(Key('validade-$chave'))).selecionada;
      expect(marcada('hoje'), isTrue);
      expect(marcada('semana'), isFalse);

      await tester.ensureVisible(find.text('Esta semana'));
      await tester.tap(find.text('Esta semana'));
      await tester.pump();
      expect(validade, 'semana');
      expect(marcada('semana'), isTrue);
      expect(marcada('hoje'), isFalse);

      await tester.tap(find.text('Sempre que vier'));
      await tester.pump();
      expect(validade, 'sempre');
    });

    testWidgets('validade: o leitor de tela diz qual está escolhida', (tester) async {
      final h = tester.ensureSemantics();
      await tester.pumpWidget(bloco(const SugestaoVisitante(nome: 'Érica Vilela')));
      expect(
        tester.getSemantics(find.byKey(const Key('validade-hoje'))),
        isSemantics(label: 'Só hoje', isButton: true, isSelected: true),
      );
      expect(
        tester.getSemantics(find.byKey(const Key('validade-semana'))),
        isSemantics(label: 'Esta semana', isButton: true, isSelected: false),
      );
      h.dispose();
    });
  });

  group('BlocoEntregaOuvida', () {
    testWidgets('ENTREGA · empresa, sem nome, CPF, rosto ou validade', (tester) async {
      await tester.pumpWidget(_app(const BlocoEntregaOuvida(
        sugestao: SugestaoVisitante(
          tipo: 'entrega',
          empresa: 'iFood',
          motivo: 'entregar um pedido',
          temCpf: true,
          cpfMascarado: '***.***.**8-52',
        ),
      )));
      expect(find.text('ENTREGA · iFood'), findsOneWidget);
      expect(find.text('Motivo: entregar um pedido'), findsOneWidget);
      expect(find.byType(TextField), findsNothing);
      expect(find.byType(Checkbox), findsNothing);
      expect(find.textContaining('CPF'), findsNothing);
      expect(find.text('Só hoje'), findsNothing);
    });

    testWidgets('"Não é entrega" aparece com o retorno e avisa quem chamou', (tester) async {
      var toques = 0;
      await tester.pumpWidget(_app(BlocoEntregaOuvida(
        sugestao: const SugestaoVisitante(tipo: 'entrega', empresa: 'iFood'),
        aoNaoEhEntrega: () => toques++,
      )));
      await tester.tap(find.text('Não é entrega'));
      expect(toques, 1);

      await tester.pumpWidget(_app(const BlocoEntregaOuvida(sugestao: SugestaoVisitante(tipo: 'entrega'))));
      expect(find.text('Não é entrega'), findsNothing);
    });

    testWidgets('R-entrega: "Esperava uma entrega?" com "Sim, esperava"; some depois de confirmado', (tester) async {
      var toques = 0;
      await tester.pumpWidget(_app(BlocoEntregaOuvida(
        sugestao: const SugestaoVisitante(tipo: 'entrega', empresa: 'iFood'),
        aoConfirmarEsperava: () => toques++,
      )));
      expect(find.text('Esperava uma entrega?'), findsOneWidget);
      await tester.tap(find.byKey(const Key('entrega-esperava')));
      expect(toques, 1);
      await tester.pumpWidget(_app(BlocoEntregaOuvida(
        sugestao: const SugestaoVisitante(tipo: 'entrega', empresa: 'iFood'),
        esperavaConfirmado: true,
        aoConfirmarEsperava: () => toques++,
      )));
      expect(find.text('Esperava uma entrega?'), findsNothing);
    });

    testWidgets('R-entrega: pedido do módulo Delivery esperado aparece no bloco', (tester) async {
      await tester.pumpWidget(_app(const BlocoEntregaOuvida(
        sugestao: SugestaoVisitante(tipo: 'entrega', empresa: 'iFood', entregaEsperada: 'iFood'),
      )));
      expect(find.text('Pedido esperado no Delivery: iFood'), findsOneWidget);
      await tester.pumpWidget(_app(const BlocoEntregaOuvida(sugestao: SugestaoVisitante(tipo: 'entrega', empresa: 'iFood'))));
      expect(find.byKey(const Key('entrega-esperada')), findsNothing);
    });

    testWidgets('sem empresa: ENTREGA · entregador', (tester) async {
      await tester.pumpWidget(_app(const BlocoEntregaOuvida(sugestao: SugestaoVisitante(tipo: 'entrega'))));
      expect(find.text('ENTREGA · entregador'), findsOneWidget);
    });
  });

  group('textoDaValidade', () {
    test('com data (ou sem resposta da API): hoje até 23:59, até dd/mm, por 1 ano', () {
      expect(textoDaValidade(validade: 'hoje'), 'hoje até 23:59');
      expect(textoDaValidade(validade: 'semana', validadeAte: DateTime(2026, 12, 6, 23, 59)), 'até 06/12');
      // Sem validade_ate: 23:59 de hoje + 6 (7 dias contando hoje).
      expect(textoDaValidade(validade: 'semana', agora: DateTime(2026, 12, 28, 9)), 'até 03/01');
      expect(textoDaValidade(validade: 'sempre'), 'por 1 ano');
    });

    test('"Só hoje" com validade_ate: o fim real que a API mandou (visita vigente reaproveitada)', () {
      final agora = DateTime(2026, 12, 1, 10);
      expect(textoDaValidade(validade: 'hoje', validadeAte: DateTime(2026, 12, 1, 18, 30), agora: agora), 'hoje até 18:30');
      expect(textoDaValidade(validade: 'hoje', validadeAte: DateTime(2026, 12, 1, 23, 59, 59), agora: agora), 'hoje até 23:59');
      // A vigente reaproveitada vai além de hoje: a data.
      expect(textoDaValidade(validade: 'hoje', validadeAte: DateTime(2026, 12, 3, 23, 59, 59), agora: agora), 'até 03/12');
      expect(
        textoDoPin(condominio: 'Boa Vista', pin: '4821', validade: 'hoje', validadeAte: DateTime(2026, 12, 1, 18, 30), agora: agora),
        'Seu código de acesso ao Boa Vista é 4821. Vale hoje até 18:30. Digite no leitor do portão.',
      );
    });
  });

  group('textoDaValidade sem data (API devolveu validade_ate null)', () {
    test('mostra só a validade escolhida', () {
      expect(textoDaValidade(validade: 'hoje', semData: true), 'hoje');
      expect(textoDaValidade(validade: 'semana', semData: true), 'esta semana');
      expect(textoDaValidade(validade: 'sempre', semData: true), 'sempre que vier');
    });

    test('no texto do PIN', () {
      expect(
        textoDoPin(condominio: 'Boa Vista', pin: '4821', validade: 'sempre', semData: true),
        'Seu código de acesso ao Boa Vista é 4821. Vale sempre que vier. Digite no leitor do portão.',
      );
    });
  });

  group('textoDoPin', () {
    test('só hoje', () {
      expect(
        textoDoPin(condominio: 'Residencial Boa Vista', pin: '4821', validade: 'hoje'),
        'Seu código de acesso ao Residencial Boa Vista é 4821. Vale hoje até 23:59. Digite no leitor do portão.',
      );
    });

    test('esta semana: até dd/mm (do validade_ate, no fuso do aparelho)', () {
      final ate = DateTime(2026, 12, 6, 23, 59, 59);
      expect(
        textoDoPin(condominio: 'Residencial Boa Vista', pin: '4821', validade: 'semana', validadeAte: ate),
        'Seu código de acesso ao Residencial Boa Vista é 4821. Vale até 06/12. Digite no leitor do portão.',
      );
    });

    test('esta semana sem validade_ate: conta o 7º dia a partir de hoje', () {
      final hoje = DateTime(2026, 11, 30, 10);
      expect(
        textoDoPin(condominio: 'Boa Vista', pin: '1', validade: 'semana', agora: hoje),
        'Seu código de acesso ao Boa Vista é 1. Vale até 06/12. Digite no leitor do portão.',
      );
    });

    test('sempre que vier: por 1 ano; sem nome do condomínio vira "condomínio"', () {
      expect(
        textoDoPin(condominio: '  ', pin: '4821', validade: 'sempre'),
        'Seu código de acesso ao condomínio é 4821. Vale por 1 ano. Digite no leitor do portão.',
      );
    });

    test('com instrução da API: troca o "Digite no leitor do portão."', () {
      expect(
        textoDoPin(
          condominio: 'Boa Vista',
          pin: '482155',
          validade: 'hoje',
          instrucao: 'No facial do Portão, toque no teclado e digite 482155.',
        ),
        'Seu código de acesso ao Boa Vista é 482155. Vale hoje até 23:59. No facial do Portão, toque no teclado e digite 482155.',
      );
    });

    test('instrução vazia ou nula mantém o texto de hoje (API antiga)', () {
      for (final i in [null, '  ']) {
        expect(
          textoDoPin(condominio: 'Boa Vista', pin: '4821', validade: 'hoje', instrucao: i),
          'Seu código de acesso ao Boa Vista é 4821. Vale hoje até 23:59. Digite no leitor do portão.',
        );
      }
    });

    test('nunca leva CPF (só PIN)', () {
      final t = textoDoPin(condominio: 'Boa Vista', pin: '4821', validade: 'hoje');
      expect(t.contains('CPF'), isFalse);
    });
  });

  test('textoDoVisitante junta o que existir', () {
    expect(textoDoVisitante(' Érica ', ' amigo '), 'Érica · amigo');
    expect(textoDoVisitante('Érica', ''), 'Érica');
    expect(textoDoVisitante(null, 'amigo'), isNull);
    expect(textoDoVisitante('  ', null), isNull);
  });
}
