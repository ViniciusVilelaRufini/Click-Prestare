import 'dart:convert';

import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _dadosEntrada = {
  'id': 41,
  'token': 'tok.curto',
  'wss': 'wss://voz.prestarecondominios.com.br:8089/ws',
  'sip_uri': 'sip:entrar@voz.prestarecondominios.com.br',
  'ice': [
    {
      'urls': ['stun:voz.prestarecondominios.com.br:3478'],
    },
    {
      'urls': [
        'turn:voz.prestarecondominios.com.br:3478?transport=udp',
        'turn:voz.prestarecondominios.com.br:3478?transport=tcp',
      ],
      'username': '1700003600:7',
      'credential': 'abc=',
    },
  ],
};

void main() {
  late List<http.Request> pedidos;

  void responder(http.Response Function(http.Request r) fn) {
    pedidos = [];
    ApiClient.client = MockClient((r) async {
      pedidos.add(r);
      return fn(r);
    });
  }

  setUp(() {
    ApiClient.tokenProvider = () => 'sessao-morador';
  });

  tearDown(ApiClient.restaurarPadroes);

  group('DadosEntrada', () {
    test('lê o contrato com ICE de várias URLs', () {
      final d = DadosEntrada.fromJson(_dadosEntrada);
      expect(d.id, 41);
      expect(d.token, 'tok.curto');
      expect(d.wss, 'wss://voz.prestarecondominios.com.br:8089/ws');
      expect(d.sipUri, 'sip:entrar@voz.prestarecondominios.com.br');
      expect(d.ice, hasLength(2));
      expect(d.ice.first.urls, ['stun:voz.prestarecondominios.com.br:3478']);
      expect(d.ice.first.username, isNull);
      expect(d.ice.last.urls, hasLength(2));
      expect(d.ice.last.username, '1700003600:7');
      expect(d.ice.last.credential, 'abc=');
    });

    test('aceita urls como texto solto (forma do WebRTC)', () {
      final d = DadosEntrada.fromJson({
        ..._dadosEntrada,
        'ice': [
          {'urls': 'stun:voz.prestarecondominios.com.br:3478'},
        ],
      });
      expect(d.ice.single.urls, ['stun:voz.prestarecondominios.com.br:3478']);
    });
  });

  group('EstadoChamada', () {
    test('lê o contrato', () {
      final e = EstadoChamada.fromJson({
        'id': 41,
        'tipo': 'facial_unidade',
        'estado': 'chamando',
        'resultado': null,
        'unidade': 'Bloco A · Apto 106',
        'portao': 'Portão social',
        'foto_url': 'https://s3/foto.jpg',
        'atendida_por_mim': false,
      });
      expect(e.id, 41);
      expect(e.tipo, 'facial_unidade');
      expect(e.estado, 'chamando');
      expect(e.resultado, isNull);
      expect(e.unidade, 'Bloco A · Apto 106');
      expect(e.portao, 'Portão social');
      expect(e.fotoUrl, 'https://s3/foto.jpg');
      expect(e.atendidaPorMim, isFalse);
      expect(e.ehDoFacial, isTrue);
      expect(e.visitanteNome, isNull);
      expect(e.visitanteMotivo, isNull);
    });

    test('lê o visitante quando a API mandar (portaria virtual)', () {
      final e = EstadoChamada.fromJson({
        'id': 41,
        'tipo': 'facial_unidade',
        'estado': 'chamando',
        'unidade': 'Bloco A · Apto 106',
        'portao': 'Portão social',
        'visitante_nome': ' Érica Vilela ',
        'visitante_motivo': 'amigo do morador',
      });
      expect(e.visitanteNome, 'Érica Vilela');
      expect(e.visitanteMotivo, 'amigo do morador');
    });

    test('sem escuta nem sugestão (chamada de outro, API antiga): campos nulos', () {
      final e = EstadoChamada.fromJson({'id': 41, 'tipo': 'facial_unidade', 'estado': 'atendida'});
      expect(e.escuta, isNull);
      expect(e.sugestao, isNull);
      expect(e.condominio, isNull);
    });

    test('lê o condomínio da chamada (texto do "Enviar PIN")', () {
      final e = EstadoChamada.fromJson({'id': 41, 'tipo': 'facial_unidade', 'estado': 'atendida', 'condominio': ' Residencial Boa Vista '});
      expect(e.condominio, 'Residencial Boa Vista');
      expect(EstadoChamada.fromJson({'id': 41, 'tipo': 'facial_unidade', 'estado': 'atendida', 'condominio': '  '}).condominio, isNull);
    });

    test('lê a escuta da IA e a sugestão (nome, CPF mascarado, cadastro achado)', () {
      final e = EstadoChamada.fromJson({
        'id': 41,
        'tipo': 'facial_unidade',
        'estado': 'atendida',
        'escuta': 'ouvindo',
        'sugestao': {
          'nome': ' Érica Vilela ',
          'cpf_mascarado': '***.***.**8-52',
          'tem_cpf': true,
          'cadastro': {
            'encontrado': true,
            'nome': 'Érica Vilela',
            'foto_url': 'https://s3/pessoa.jpg',
            'bloqueado': false,
          },
        },
      });
      expect(e.escuta, 'ouvindo');
      final s = e.sugestao!;
      expect(s.nome, 'Érica Vilela');
      expect(s.cpfMascarado, '***.***.**8-52');
      expect(s.temCpf, isTrue);
      expect(s.cadastro!.encontrado, isTrue);
      expect(s.cadastro!.nome, 'Érica Vilela');
      expect(s.cadastro!.fotoUrl, 'https://s3/pessoa.jpg');
      expect(s.cadastro!.bloqueado, isFalse);
    });

    test('sugestão sem CPF e sem cadastro; escuta desconhecida vira null', () {
      final e = EstadoChamada.fromJson({
        'id': 41,
        'tipo': 'facial_unidade',
        'estado': 'atendida',
        'escuta': 'outra_coisa',
        'sugestao': {'nome': 'Érica', 'cpf_mascarado': null, 'tem_cpf': false, 'cadastro': null},
      });
      expect(e.escuta, isNull);
      expect(e.sugestao!.nome, 'Érica');
      expect(e.sugestao!.temCpf, isFalse);
      expect(e.sugestao!.cpfMascarado, isNull);
      expect(e.sugestao!.cadastro, isNull);
    });

    test('lê motivo, tipo, empresa, foto do rosto e cadastro.tem_rosto (melhorias 30/11)', () {
      final e = EstadoChamada.fromJson({
        'id': 41,
        'tipo': 'facial_unidade',
        'estado': 'atendida',
        'escuta': 'ouvindo',
        'sugestao': {
          'nome': 'Erica Vilela',
          'cpf_mascarado': '***.***.**8-52',
          'tem_cpf': true,
          'motivo': ' entregar um documento ',
          'tipo': 'visita',
          'empresa': null,
          'foto_rosto_url': 'https://s3/rosto.jpg',
          'cadastro': {'encontrado': true, 'nome': 'Érica Vilela', 'tem_rosto': true},
        },
      });
      final s = e.sugestao!;
      expect(s.motivo, 'entregar um documento');
      expect(s.tipo, 'visita');
      expect(s.ehEntrega, isFalse);
      expect(s.empresa, isNull);
      expect(s.fotoRostoUrl, 'https://s3/rosto.jpg');
      expect(s.cadastro!.temRosto, isTrue);
      // Cadastro achado: o nome sugerido é o do cadastro, não o ouvido.
      expect(s.nomeSugerido, 'Érica Vilela');
    });

    test('entrega sem nome; tipo desconhecido vira null; sem cadastro o nome sugerido é o ouvido', () {
      final entrega = SugestaoVisitante.fromJson({'nome': null, 'tipo': 'entrega', 'empresa': 'iFood'});
      expect(entrega.ehEntrega, isTrue);
      expect(entrega.empresa, 'iFood');
      expect(entrega.nomeSugerido, isNull);

      final outro = SugestaoVisitante.fromJson({'nome': 'Érica', 'tipo': 'xyz'});
      expect(outro.tipo, isNull);
      expect(outro.ehEntrega, isFalse);
      expect(outro.fotoRostoUrl, isNull);
      expect(outro.motivo, isNull);
      expect(outro.nomeSugerido, 'Érica');

      final semNomeNoCadastro = SugestaoVisitante.fromJson({
        'nome': 'Érica',
        'cadastro': {'encontrado': true, 'nome': null},
      });
      expect(semNomeNoCadastro.nomeSugerido, 'Érica');
      expect(semNomeNoCadastro.cadastro!.temRosto, isFalse);

      // CPF ouvido achou o cadastro, mas o nome não foi ouvido: vale o do cadastro.
      final soCadastro = SugestaoVisitante.fromJson({
        'nome': null,
        'cadastro': {'encontrado': true, 'nome': 'Érica Vilela'},
      });
      expect(soCadastro.nomeSugerido, 'Érica Vilela');
    });

    test('lê cadastro.visita_vigente (refinamentos 30/11): fim, sem fim, nenhuma', () {
      CadastroOuvido ler(Object? vv) =>
          CadastroOuvido.fromJson({'encontrado': true, 'nome': 'Érica Vilela', 'visita_vigente': vv});
      final comFim = ler({'ate': '2026-11-27T21:00:00.000Z'});
      expect(comFim.visitaVigente, isNotNull);
      expect(comFim.visitaVigente!.ate, DateTime.parse('2026-11-27T21:00:00.000Z'));
      final semFim = ler({'ate': null});
      expect(semFim.visitaVigente, isNotNull);
      expect(semFim.visitaVigente!.ate, isNull);
      expect(ler(null).visitaVigente, isNull);
      expect(CadastroOuvido.fromJson({'encontrado': true}).visitaVigente, isNull);
    });

    test('escuta indisponível e encerrada', () {
      for (final v in ['indisponivel', 'encerrada']) {
        expect(EstadoChamada.fromJson({'id': 1, 'tipo': 'facial_unidade', 'estado': 'atendida', 'escuta': v}).escuta, v);
      }
    });
  });

  group('InterfoneApi', () {
    test('disponivel lê {ativo}', () async {
      responder((_) => http.Response(jsonEncode({'ativo': true}), 200));
      expect(await InterfoneApi.disponivel(), isTrue);
      expect(pedidos.single.method, 'GET');
      expect(pedidos.single.url.path, '/api/interfone/disponivel');
      expect(pedidos.single.headers['Authorization'], 'sessao-morador');
    });

    test('disponivel é false em erro ou sem rede', () async {
      responder((_) => http.Response('{}', 500));
      expect(await InterfoneApi.disponivel(), isFalse);
      ApiClient.client = MockClient((_) async => throw http.ClientException('sem rede'));
      expect(await InterfoneApi.disponivel(), isFalse);
    });

    test('estado consulta a chamada', () async {
      responder((_) => http.Response(
          jsonEncode({
            'id': 41,
            'tipo': 'facial_unidade',
            'estado': 'atendida',
            'resultado': null,
            'unidade': 'Bloco A · Apto 106',
            'portao': 'Portão',
            'foto_url': null,
            'atendida_por_mim': true,
          }),
          200));
      final e = await InterfoneApi.estado(41);
      expect(e?.estado, 'atendida');
      expect(e?.atendidaPorMim, isTrue);
      expect(pedidos.single.url.path, '/api/interfone/chamadas/41');
    });

    test('estado é null em erro', () async {
      responder((_) => http.Response('{}', 404));
      expect(await InterfoneApi.estado(41), isNull);
    });

    test('atender devolve DadosEntrada', () async {
      responder((_) => http.Response(jsonEncode(_dadosEntrada), 201));
      final d = await InterfoneApi.atender(41);
      expect(d?.token, 'tok.curto');
      expect(pedidos.single.method, 'POST');
      expect(pedidos.single.url.path, '/api/interfone/chamadas/41/atender');
      // R-versao: a versão do interfone do aparelho vai no "atender" (a escuta só liga a partir da 4).
      expect(jsonDecode(pedidos.single.body), {'interfone_versao': 4});
      expect(kInterfoneVersaoApp, 4);
    });

    test('R-entrega: entrega_esperada vira entregaEsperada (o estabelecimento)', () {
      final s = SugestaoVisitante.fromJson({'tipo': 'entrega', 'empresa': 'iFood', 'entrega_esperada': {'estabelecimento': 'iFood'}});
      expect(s.entregaEsperada, 'iFood');
      expect(SugestaoVisitante.fromJson({'tipo': 'entrega'}).entregaEsperada, isNull);
    });

    test('atender com 409 devolve null e o motivo', () async {
      responder((_) => http.Response(jsonEncode({'motivo': 'ja_atendida'}), 409));
      expect(await InterfoneApi.atender(41), isNull);
      final r = await InterfoneApi.atenderComMotivo(41);
      expect(r.dados, isNull);
      expect(r.motivo, 'ja_atendida');
    });

    test('motivo do 409 também vem dentro de message (exceção do Nest)', () async {
      responder((_) => http.Response(
          jsonEncode({
            'statusCode': 409,
            'message': {'motivo': 'encerrada'},
          }),
          409));
      final r = await InterfoneApi.atenderComMotivo(41);
      expect(r.motivo, 'encerrada');
    });

    test('recusar faz POST', () async {
      responder((_) => http.Response(jsonEncode({'ok': true}), 201));
      expect(await InterfoneApi.recusar(41), isTrue);
      expect(pedidos.single.url.path, '/api/interfone/chamadas/41/recusar');
    });

    test('abrir devolve ok e motivo', () async {
      responder((_) => http.Response(jsonEncode({'ok': false, 'motivo': 'Agente offline'}), 201));
      final r = await InterfoneApi.abrir(41);
      expect(r.ok, isFalse);
      expect(r.motivo, 'Agente offline');
      expect(pedidos.single.url.path, '/api/interfone/chamadas/41/abrir');
    });

    test('cadastrarEAbrir manda nome, CPF ouvido e consentimento e lê a resposta', () async {
      responder((_) => http.Response(
          jsonEncode({'ok': true, 'aberto': true, 'id_visita': 900, 'pin': '4821'}), 201));
      final r = await InterfoneApi.cadastrarEAbrir(41,
          nome: ' Érica Vilela ', usarCpfOuvido: true, consentimentoRosto: false);
      expect(pedidos.single.method, 'POST');
      expect(pedidos.single.url.path, '/api/interfone/app/chamadas/41/cadastrar-e-abrir');
      expect(jsonDecode(pedidos.single.body), {
        'nome': 'Érica Vilela',
        'usar_cpf_ouvido': true,
        'consentimento_rosto': false,
      });
      expect(r.ok, isTrue);
      expect(r.aberto, isTrue);
      expect(r.idVisita, 900);
      expect(r.pin, '4821');
      expect(r.motivo, isNull);
    });

    test('cadastrarEAbrir recusado traz motivo e motivo_abrir', () async {
      responder((_) => http.Response(
          jsonEncode({'ok': true, 'aberto': false, 'motivo_abrir': 'aguarde', 'id_visita': 900}), 201));
      final r = await InterfoneApi.cadastrarEAbrir(41, nome: 'Érica', usarCpfOuvido: false, consentimentoRosto: false);
      expect(r.ok, isTrue);
      expect(r.aberto, isFalse);
      expect(r.motivoAbrir, 'aguarde');

      responder((_) => http.Response(jsonEncode({'ok': false, 'aberto': false, 'motivo': 'pessoa_bloqueada'}), 201));
      final b = await InterfoneApi.cadastrarEAbrir(41, nome: 'Érica', usarCpfOuvido: true, consentimentoRosto: false);
      expect(b.ok, isFalse);
      expect(b.motivo, 'pessoa_bloqueada');

      responder((_) => http.Response(jsonEncode({'message': {'motivo': 'cadastro_em_andamento'}}), 409));
      final c = await InterfoneApi.cadastrarEAbrir(41, nome: 'Érica', usarCpfOuvido: true, consentimentoRosto: false);
      expect(c.ok, isFalse);
      expect(c.aberto, isFalse);
      expect(c.motivo, 'cadastro_em_andamento');
    });

    test('cadastrarEAbrir manda o cpf_mascarado mostrado e lê cpf_descartado e rosto', () async {
      responder((_) => http.Response(
          jsonEncode({'ok': true, 'aberto': true, 'id_visita': 900, 'cpf_descartado': true, 'rosto': 'sem_foto'}), 201));
      final r = await InterfoneApi.cadastrarEAbrir(41,
          nome: 'Érica', usarCpfOuvido: true, consentimentoRosto: true, cpfMascarado: '***.***.**8-52');
      expect(jsonDecode(pedidos.single.body), {
        'nome': 'Érica',
        'usar_cpf_ouvido': true,
        'consentimento_rosto': true,
        'cpf_mascarado': '***.***.**8-52',
      });
      expect(r.cpfDescartado, isTrue);
      expect(r.rostoSemFoto, isTrue);
    });

    test('cadastrarEAbrir manda validade, tipo e motivo e lê validade_ate', () async {
      responder((_) => http.Response(
          jsonEncode({'ok': true, 'aberto': true, 'id_visita': 900, 'pin': '4821', 'validade_ate': '2026-12-06T23:59:59-03:00'}),
          201));
      final r = await InterfoneApi.cadastrarEAbrir(41,
          nome: 'Érica',
          usarCpfOuvido: false,
          consentimentoRosto: false,
          validade: 'semana',
          tipo: 'visita',
          motivo: 'entregar um documento');
      expect(jsonDecode(pedidos.single.body), {
        'nome': 'Érica',
        'usar_cpf_ouvido': false,
        'consentimento_rosto': false,
        'validade': 'semana',
        'tipo': 'visita',
        'motivo': 'entregar um documento',
      });
      expect(r.validadeAte, DateTime.parse('2026-12-06T23:59:59-03:00'));
    });

    test('validade_ate null (visita reaproveitada sem fim) é aceito e marcado; ausente ou inválido não', () {
      final semFim = ResultadoCadastroEAbrir.fromJson({'ok': true, 'aberto': true, 'pin': '1', 'validade_ate': null});
      expect(semFim.validadeAte, isNull);
      expect(semFim.validadeSemFim, isTrue);
      final ausente = ResultadoCadastroEAbrir.fromJson({'ok': true, 'aberto': true, 'pin': '1'});
      expect(ausente.validadeSemFim, isFalse);
      final lixo = ResultadoCadastroEAbrir.fromJson({'ok': true, 'aberto': true, 'validade_ate': 'amanhã'});
      expect(lixo.validadeAte, isNull);
      expect(lixo.validadeSemFim, isFalse);
    });

    test('cadastrarEAbrir da entrega manda nome vazio e tipo entrega, sem validade', () async {
      responder((_) => http.Response(jsonEncode({'ok': true, 'aberto': true}), 201));
      final r = await InterfoneApi.cadastrarEAbrir(41,
          nome: '', usarCpfOuvido: false, consentimentoRosto: false, tipo: 'entrega', motivo: 'entregar um pedido');
      expect(jsonDecode(pedidos.single.body), {
        'nome': '',
        'usar_cpf_ouvido': false,
        'consentimento_rosto': false,
        'tipo': 'entrega',
        'motivo': 'entregar um pedido',
      });
      expect(r.ok, isTrue);
      expect(r.validadeAte, isNull);
    });

    test('refinamentos 30/11: manda usar_visita_vigente (só quando true) e lê rosto e reaproveitada', () async {
      responder((_) => http.Response(
          jsonEncode({'ok': true, 'aberto': true, 'id_visita': 300, 'pin': '4242', 'rosto': 'cadastrado', 'reaproveitada': true}),
          201));
      final r = await InterfoneApi.cadastrarEAbrir(41,
          nome: 'Érica Vilela', usarCpfOuvido: true, consentimentoRosto: false, tipo: 'visita', usarVisitaVigente: true);
      expect(jsonDecode(pedidos.single.body), {
        'nome': 'Érica Vilela',
        'usar_cpf_ouvido': true,
        'consentimento_rosto': false,
        'tipo': 'visita',
        'usar_visita_vigente': true,
      });
      expect(r.rosto, 'cadastrado');
      expect(r.reaproveitada, isTrue);
      expect(r.rostoSemFoto, isFalse);
      responder((_) => http.Response(jsonEncode({'ok': true, 'aberto': true, 'rosto': 'enviado'}), 201));
      final b = await InterfoneApi.cadastrarEAbrir(41, nome: 'Érica', usarCpfOuvido: false, consentimentoRosto: true);
      expect((jsonDecode(pedidos.single.body) as Map).containsKey('usar_visita_vigente'), isFalse);
      expect(b.rosto, 'enviado');
      expect(b.reaproveitada, isFalse);
      // Valor desconhecido não vira rosto.
      expect(ResultadoCadastroEAbrir.fromJson({'ok': true, 'aberto': true, 'rosto': 'talvez'}).rosto, isNull);
    });

    test('cadastrarEAbrir sem rede não lança', () async {
      ApiClient.client = MockClient((_) async => throw http.ClientException('sem rede'));
      final r = await InterfoneApi.cadastrarEAbrir(41, nome: 'Érica', usarCpfOuvido: true, consentimentoRosto: true);
      expect(r.ok, isFalse);
      expect(r.aberto, isFalse);
      expect(r.motivo, 'sem conexão');
    });

    test('abrir sem rede não lança', () async {
      ApiClient.client = MockClient((_) async => throw http.ClientException('sem rede'));
      final r = await InterfoneApi.abrir(41);
      expect(r.ok, isFalse);
      expect(r.motivo, isNotNull);
    });

    test('ligarPortaria manda a unidade e lê DadosEntrada', () async {
      responder((_) => http.Response(jsonEncode(_dadosEntrada), 201));
      final d = await InterfoneApi.ligarPortaria(22);
      expect(d?.id, 41);
      expect(pedidos.single.url.path, '/api/interfone/ligar-portaria');
      expect(jsonDecode(pedidos.single.body), {'id_apartamento': 22});
    });

    test('ligarPortaria com 409 devolve null e motivo', () async {
      responder((_) => http.Response(jsonEncode({'motivo': 'portaria_indisponivel'}), 409));
      final r = await InterfoneApi.ligarPortariaComMotivo(22);
      expect(r.dados, isNull);
      expect(r.motivo, 'portaria_indisponivel');
    });

    test('historico lê a lista', () async {
      responder((_) => http.Response(
          jsonEncode([
            {
              'id': 9,
              'tipo': 'facial_unidade',
              'inicio': '2026-11-27T13:05:00.000Z',
              'resultado': 'atendida_morador',
              'atendida_por_nome': 'Ana',
              'foto_url': null,
              'porta_aberta': true,
            },
          ]),
          200));
      final itens = await InterfoneApi.historico(22);
      expect(itens, hasLength(1));
      expect(itens!.single.id, 9);
      expect(itens.single.inicio, DateTime.utc(2026, 11, 27, 13, 5));
      expect(itens.single.atendidaPorNome, 'Ana');
      expect(itens.single.portaAberta, isTrue);
      expect(pedidos.single.url.path, '/api/interfone/historico');
      expect(pedidos.single.url.queryParameters['id_apartamento'], '22');
    });

    test('historico é null em erro', () async {
      responder((_) => http.Response('{}', 403));
      expect(await InterfoneApi.historico(22), isNull);
    });

    test('preferencia lê e grava', () async {
      responder((r) => http.Response(jsonEncode({'receber': r.method == 'GET' ? false : true}), 200));
      expect(await InterfoneApi.preferencia(), isFalse);
      expect(await InterfoneApi.definirPreferencia(true), isTrue);
      expect(pedidos.last.method, 'PUT');
      expect(pedidos.last.url.path, '/api/interfone/preferencia');
      expect(jsonDecode(pedidos.last.body), {'receber': true});
    });

    test('preferencia é null em erro', () async {
      responder((_) => http.Response('{}', 500));
      expect(await InterfoneApi.preferencia(), isNull);
      expect(await InterfoneApi.definirPreferencia(false), isFalse);
    });
  });
}
