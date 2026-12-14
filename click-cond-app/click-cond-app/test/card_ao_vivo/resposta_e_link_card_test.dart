import 'dart:convert';

import 'package:click/pages/shared/notificacoes/historico_acessos_page.dart';
import 'package:click/pages/shared/visitantes/pendentes_visitante.dart';
import 'package:click/services/card_ao_vivo/card_android.dart';
import 'package:click/services/card_ao_vivo/link_card.dart';
import 'package:click/services/destino_push.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  test('RECUSAR recusado pelo servidor: só 400/409 fecham o card; sem rede ou 401 ele fica', () {
    expect(respostaRecusadaFechaCard(400), isTrue);
    expect(respostaRecusadaFechaCard(409), isTrue);
    expect(respostaRecusadaFechaCard(null), isFalse); // sem rede / timeout
    expect(respostaRecusadaFechaCard(401), isFalse);
    expect(respostaRecusadaFechaCard(500), isFalse);
  });

  // A2: NEGAR da portaria recusado pelo servidor deixava o card parado na
  // tela (o delivery já fechava).
  group('NEGAR da portaria pelo card', () {
    tearDown(ApiClient.restaurarPadroes);

    Future<({bool aceito, bool fecharCard, bool sessaoVencida})> negarCom(int status) {
      ApiClient.tokenProvider = () => 'sessao';
      ApiClient.client = MockClient((req) async {
        expect(req.url.path, endsWith('/visitantes/77/negar'));
        return http.Response(status < 300 ? '{}' : jsonEncode({'message': 'Pedido já respondido.'}), status);
      });
      return negarPortariaDoCard(77);
    }

    test('aceito: mostra negado, não fecha', () async {
      expect(await negarCom(200), (aceito: true, fecharCard: false, sessaoVencida: false));
      expect(await negarCom(201), (aceito: true, fecharCard: false, sessaoVencida: false));
    });

    test('recusado com 400 ou 409: fecha o card', () async {
      expect(await negarCom(409), (aceito: false, fecharCard: true, sessaoVencida: false));
      expect(await negarCom(400), (aceito: false, fecharCard: true, sessaoVencida: false));
    });

    test('500, 401 ou sem rede: o card fica para tentar de novo', () async {
      expect(await negarCom(500), (aceito: false, fecharCard: false, sessaoVencida: false));
      // 401: o card fica e pede para abrir o app (F17), sem deslogar.
      expect(await negarCom(401), (aceito: false, fecharCard: false, sessaoVencida: true));
      ApiClient.client = MockClient((_) async => throw Exception('sem rede'));
      expect(await negarPortariaDoCard(77), (aceito: false, fecharCard: false, sessaoVencida: false));
    });
  });

  group('botões de segundo plano do delivery', () {
    tearDown(ApiClient.restaurarPadroes);

    test('NEGAR (RECUSAR) e VOU BUSCAR rodam em segundo plano; AUTORIZAR abre o app', () {
      expect(CardAndroid.acaoVouBuscar, 'vou_buscar');
      expect(acaoDeSegundoPlano(CardAndroid.acaoNegar), isTrue);
      expect(acaoDeSegundoPlano(CardAndroid.acaoVouBuscar), isTrue);
      expect(acaoDeSegundoPlano(CardAndroid.acaoAutorizar), isFalse);
      expect(acaoDeSegundoPlano(null), isFalse);
    });

    test('vou_buscar chama a API de "vou buscar" com o id do pedido', () async {
      late http.Request request;
      ApiClient.tokenProvider = () => 'sessao';
      ApiClient.client = MockClient((captured) async {
        request = captured;
        return http.Response(jsonEncode({'id': 55, 'status': 'RETIRADA_NA_PORTARIA'}), 200);
      });

      final r = await respostaDeliveryDoCard(CardAndroid.acaoVouBuscar, 55);

      expect(r.success, isTrue);
      expect(request.method, 'PATCH');
      expect(request.url.path, '/api/delivery/55');
      expect(jsonDecode(request.body), {'status': 'RETIRADA_NA_PORTARIA'});
    });

    test('negar no delivery continua recusando com motivo', () async {
      late http.Request request;
      ApiClient.tokenProvider = () => 'sessao';
      ApiClient.client = MockClient((captured) async {
        request = captured;
        return http.Response(jsonEncode({'id': 55, 'status': 'RECUSADA'}), 200);
      });

      await respostaDeliveryDoCard(CardAndroid.acaoNegar, 55);

      expect(request.url.path, '/api/delivery/55');
      expect(jsonDecode(request.body), {'status': 'RECUSADA', 'motivo': 'Recusada pelo morador.'});
    });

    test('fase mostrada na hora depois do botão', () {
      expect(faseDepoisDoBotao(CardAndroid.acaoVouBuscar), 'retirar');
      expect(faseDepoisDoBotao(CardAndroid.acaoNegar), 'recusado');
    });
  });

  test('toque no card do iPhone abre a tela certa', () {
    expect(toqueDoLinkCard(Uri.parse('clickprestare://solicitacoes'))!.tipo, 'autorizacao_visitante');
    expect(toqueDoLinkCard(Uri.parse('clickprestare://delivery'))!.tipo, 'delivery');
    expect(toqueDoLinkCard(Uri.parse('clickprestare://redefinir-senha?token=x')), isNull);
    expect(toqueDoLinkCard(Uri.parse('https://delivery')), isNull);
  });

  test('aguardando leva o id: Pendentes troca pelo visitante se o pedido já saiu', () {
    final t = toqueDoLinkCard(Uri.parse('clickprestare://solicitacoes?id=812'))!;
    expect(t.tipo, 'autorizacao_visitante');
    final d = destinoDoPush(t.tipo, t.dados)!;
    expect(d.tela, TelaPush.pendentes);
    expect(d.id, 812);
  });

  // Depois de autorizar, o toque abria Pendentes (já sem o pedido) e parecia
  // só abrir o app: agora vai ao visitante ou, em ENTROU, ao evento.
  test('card do iPhone já respondido abre o detalhe do visitante', () {
    for (final fase in ['liberado', 'negado', 'expirado']) {
      final t = toqueDoLinkCard(Uri.parse('clickprestare://visitante?id=812&origem=visita&fase=$fase'))!;
      expect(t.tipo, 'visitante_detalhe', reason: fase);
      final d = destinoDoPush(t.tipo, t.dados)!;
      expect(d.tela, TelaPush.visitante, reason: fase);
      expect(d.id, 812, reason: fase);
    }
    // Link sem fase (versão anterior do card): o detalhe.
    expect(toqueDoLinkCard(Uri.parse('clickprestare://visitante?id=812'))!.tipo, 'visitante_detalhe');
    // Sem id: abre Visitantes sem detalhe.
    final semId = toqueDoLinkCard(Uri.parse('clickprestare://visitante'))!;
    expect(destinoDoPush(semId.tipo, semId.dados)!.id, isNull);
  });

  test('card do iPhone em ENTROU abre o evento da entrada', () {
    final t = toqueDoLinkCard(Uri.parse('clickprestare://visitante?id=812&origem=visita&fase=entrou'))!;
    expect(t.tipo, 'visitante_entrada');
    final d = destinoDoPush(t.tipo, t.dados)!;
    expect(d.tela, TelaPush.entradaVisitante);
    expect(d.id, 812);
    expect(d.origem, 'visita');
  });

  test('toque no card do Android segue a fase', () {
    final aguardando = toqueNoCard(origem: 'visitante', idPedido: 5, fase: 'aguardando');
    expect(aguardando.tipo, 'autorizacao_visitante');
    expect(aguardando.dados, {'id': '5'});
    expect(toqueNoCard(origem: 'visita', idPedido: 5, fase: null).tipo, 'autorizacao_visitante');
    for (final fase in ['liberado', 'negado', 'expirado']) {
      final t = toqueNoCard(origem: 'visita', idPedido: 5, fase: fase);
      expect(t.tipo, 'visitante_detalhe', reason: fase);
      expect(t.dados, {'id': '5'}, reason: fase);
    }
    final entrou = toqueNoCard(origem: 'visitante', idPedido: 5, fase: 'entrou');
    expect(entrou.tipo, 'visitante_entrada');
    expect(entrou.dados, {'id': '5', 'origem': 'visitante'});
    expect(toqueNoCard(origem: 'delivery', idPedido: 9, fase: 'entregue').tipo, 'delivery');
    expect(toqueNoCard(origem: 'delivery', idPedido: 9, fase: 'chegou').tipo, 'delivery');
  });

  test('card do pedido do portão abre a tela do pedido em qualquer fase (iPhone e Android)', () {
    final t = toqueDoLinkCard(Uri.parse('clickprestare://portao?id=40'))!;
    expect(t.tipo, 'interfone_pedido');
    expect(t.dados, {'id': '40'});
    for (final fase in ['aguardando', 'liberado', 'negado', 'expirado']) {
      final a = toqueNoCard(origem: 'portao', idPedido: 40, fase: fase);
      expect(a.tipo, 'interfone_pedido', reason: fase);
      expect(a.dados, {'id': '40'}, reason: fase);
    }
  });

  group('NEGAR do pedido do portão pelo card (Android, segundo plano)', () {
    tearDown(ApiClient.restaurarPadroes);

    Future<({bool aceito, bool fecharCard, bool sessaoVencida})> negarCom(int status) {
      ApiClient.tokenProvider = () => 'sessao';
      ApiClient.client = MockClient((req) async {
        expect(req.url.path, endsWith('/interfone/pedidos/40/responder'));
        expect(jsonDecode(req.body), {'decisao': 'negar'});
        return http.Response(status < 300 ? '{}' : jsonEncode({'message': 'pedido_respondido'}), status);
      });
      return negarPedidoPortaoDoCard(40);
    }

    test('aceito mostra negado; 409 (já respondido/vencido) fecha; 401 não desloga', () async {
      expect(await negarCom(200), (aceito: true, fecharCard: false, sessaoVencida: false));
      expect(await negarCom(409), (aceito: false, fecharCard: true, sessaoVencida: false));
      expect(await negarCom(401), (aceito: false, fecharCard: false, sessaoVencida: true));
      ApiClient.client = MockClient((_) async => throw Exception('sem rede'));
      expect(await negarPedidoPortaoDoCard(40), (aceito: false, fecharCard: false, sessaoVencida: false));
    });
  });

  group('entrada do pedido no histórico', () {
    final eventos = [
      {'id': 1, 'evento': 'saida', 'id_visita': 812, 'timestamp': '2026-12-12T20:10:00Z'},
      {'id': 2, 'evento': 'entrada', 'id_visita': 812, 'timestamp': '2026-12-12T19:47:00Z'},
      {'id': 3, 'evento': 'entrada', 'id_visita': 812, 'timestamp': '2026-12-11T09:00:00Z'},
      {'id': 4, 'evento': 'entrada', 'id_visita': 99, 'id_visitante': 812, 'timestamp': '2026-12-12T21:00:00Z'},
    ];

    test('visita: a entrada mais recente pelo id_visita (saída não conta)', () {
      expect(entradaDoPedido(eventos, 812, origem: 'visita')!['id'], 2);
    });

    test('visitante (legado): procura no id_visitante', () {
      expect(entradaDoPedido(eventos, 812, origem: 'visitante')!['id'], 4);
    });

    test('sem a entrada na lista: null (a tela abre o visitante)', () {
      expect(entradaDoPedido(eventos, 7, origem: 'visita'), isNull);
      expect(entradaDoPedido(const [], 812, origem: 'visita'), isNull);
    });
  });

  test('Pendentes sabe quando o pedido tocado já saiu da lista', () {
    final lista = [
      {'id': 10},
      {'id': '11'},
    ];
    expect(pedidoSaiuDosPendentes(10, lista), isFalse);
    expect(pedidoSaiuDosPendentes(11, lista), isFalse);
    expect(pedidoSaiuDosPendentes(12, lista), isTrue);
    expect(pedidoSaiuDosPendentes(12, const []), isTrue);
    // Sem id (aberto pelo menu): nunca troca de tela.
    expect(pedidoSaiuDosPendentes(null, const []), isFalse);
  });

  // Revisão final (14/12): o card do pedido do portão com o app aberto (Android) não abre o diálogo de
  // visitante (o id é de Interfone_Pedidos, não de visitante): abre a tela do pedido.
  test('card com o app aberto: visitante abre o diálogo; portão abre a tela do pedido; delivery nada', () {
    expect(acaoDoCardEmPrimeiroPlano(origem: 'visitante', fase: 'aguardando'), AcaoCardAberto.dialogoVisitante);
    expect(acaoDoCardEmPrimeiroPlano(origem: 'visita', fase: 'aguardando'), AcaoCardAberto.dialogoVisitante);
    expect(acaoDoCardEmPrimeiroPlano(origem: 'visitante', fase: 'negado'), AcaoCardAberto.fecharDialogo);
    expect(acaoDoCardEmPrimeiroPlano(origem: 'portao', fase: 'aguardando'), AcaoCardAberto.telaPedido);
    expect(acaoDoCardEmPrimeiroPlano(origem: 'portao', fase: 'liberado'), AcaoCardAberto.nenhuma);
    expect(acaoDoCardEmPrimeiroPlano(origem: 'delivery', fase: 'aguardando'), AcaoCardAberto.nenhuma);
  });

  test('AUTORIZAR pelo card do portão recusado: texto legível, nunca o código', () {
    expect(mensagemDoAutorizarPeloCard('pedido_assumido'), 'Outro morador assumiu a conversa.');
    expect(mensagemDoAutorizarPeloCard('pedido_expirado'), 'O pedido expirou.');
    expect(mensagemDoAutorizarPeloCard('pedido_respondido'), 'O pedido já foi respondido.');
    expect(mensagemDoAutorizarPeloCard(null), 'Não foi possível autorizar.');
    expect(mensagemDoAutorizarPeloCard('qualquer_codigo'), 'Não foi possível autorizar.');
  });
}
