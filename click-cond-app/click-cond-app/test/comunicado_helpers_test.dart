import 'dart:convert';

import 'package:click/pages/shared/comunicados/comunicado_helpers.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  group('mostraSeloNaoLido', () {
    test('lido == false mostra o selo', () => expect(mostraSeloNaoLido({'lido': false}), isTrue));
    test('lido == true não mostra', () => expect(mostraSeloNaoLido({'lido': true}), isFalse));
    test('campo ausente (API antiga ou staff) não mostra', () => expect(mostraSeloNaoLido({'id': 1}), isFalse));
    test('null não mostra', () => expect(mostraSeloNaoLido({'lido': null}), isFalse));
    test('item que não é mapa não mostra', () => expect(mostraSeloNaoLido(null), isFalse));
  });

  group('textoRecorte', () {
    test('usa destinos_resumo da API', () => expect(textoRecorte({'destinos_resumo': 'Blocos A, B'}), 'Blocos A, B'));
    test('tira as pontas', () => expect(textoRecorte({'destinos_resumo': '  Bloco A  '}), 'Bloco A'));
    test('ausente = vazio (como hoje)', () => expect(textoRecorte({'titulo': 'x'}), ''));
    test('não-texto = vazio', () => expect(textoRecorte({'destinos_resumo': 3}), ''));
  });

  group('anexosDaString', () {
    test('separa por ;', () {
      expect(anexosDaString('https://a/1.pdf?x=1; https://a/2.png'), ['https://a/1.pdf?x=1', 'https://a/2.png']);
    });
    test('ignora pedaços vazios', () => expect(anexosDaString(';https://a/1.pdf;;'), ['https://a/1.pdf']));
    test('null ou vazio = nenhum', () {
      expect(anexosDaString(null), isEmpty);
      expect(anexosDaString(''), isEmpty);
    });
    test('não-texto = nenhum', () => expect(anexosDaString(5), isEmpty));
  });

  group('nomeDoAnexo', () {
    test('último trecho sem a assinatura', () {
      expect(nomeDoAnexo('https://b.s3/comunicados/regulamento%20novo.pdf?X-Amz=1', 0), 'regulamento novo.pdf');
    });
    test('sem nome = Anexo N', () => expect(nomeDoAnexo('https://b.s3/', 1), 'Anexo 2'));
  });

  group('mostraBotaoCiencia', () {
    test('exige ciência e ainda não ciente', () {
      expect(mostraBotaoCiencia({'exige_ciencia': 1, 'ciente': false}), isTrue);
    });
    test('já ciente', () => expect(mostraBotaoCiencia({'exige_ciencia': 1, 'ciente': true}), isFalse));
    test('não exige', () => expect(mostraBotaoCiencia({'exige_ciencia': 0, 'ciente': false}), isFalse));
    test('ciente ausente (staff ou API antiga)', () => expect(mostraBotaoCiencia({'exige_ciencia': 1}), isFalse));
    test('exige_ciencia ausente', () => expect(mostraBotaoCiencia({'ciente': false}), isFalse));
    test('aceita true como exige', () => expect(mostraBotaoCiencia({'exige_ciencia': true, 'ciente': false}), isTrue));
  });

  group('textoLeitura', () {
    test('plural', () {
      expect(textoLeitura({'unidades_total': 10, 'unidades_leram': 3, 'unidades_cientes': 1}), 'Lido por 3 de 10 unidades');
    });
    test('singular', () {
      expect(textoLeitura({'unidades_total': 1, 'unidades_leram': 0, 'unidades_cientes': 0}), 'Lido por 0 de 1 unidade');
    });
    test('com ciência', () {
      expect(
        textoLeitura({'unidades_total': 10, 'unidades_leram': 3, 'unidades_cientes': 1}, comCiencia: true),
        'Lido por 3 de 10 unidades · 1 ciente',
      );
      expect(
        textoLeitura({'unidades_total': 10, 'unidades_leram': 3, 'unidades_cientes': 2}, comCiencia: true),
        'Lido por 3 de 10 unidades · 2 cientes',
      );
    });
    test('ausente = vazio', () => expect(textoLeitura(null), ''));
  });

  group('alvoDaApi', () {
    test('blocos e unidades', () {
      expect(alvoDaApi('blocos'), AlvoComunicado.blocos);
      expect(alvoDaApi('unidades'), AlvoComunicado.unidades);
    });
    test('ausente ou desconhecido = todos', () {
      expect(alvoDaApi(null), AlvoComunicado.todos);
      expect(alvoDaApi('xyz'), AlvoComunicado.todos);
    });
  });

  group('montarPayloadComunicado', () {
    test('todos: sem blocos nem unidades', () {
      final p = montarPayloadComunicado(
        titulo: ' Aviso ',
        descricao: 'Texto',
        alvo: AlvoComunicado.todos,
        blocos: ['A'],
        unidades: [1],
        exigeCiencia: false,
        docs: const [],
      );
      expect(p, {'id': -1, 'titulo': 'Aviso', 'descricao': 'Texto', 'alvo': 'todos', 'exige_ciencia': 0, 'docs': []});
    });
    test('blocos: só blocos', () {
      final p = montarPayloadComunicado(
        titulo: 'Aviso',
        descricao: '',
        alvo: AlvoComunicado.blocos,
        blocos: ['A', 'B'],
        unidades: [1, 2],
        exigeCiencia: true,
        docs: ['data:application/pdf;base64,JVBERi0='],
      );
      expect(p['alvo'], 'blocos');
      expect(p['blocos'], ['A', 'B']);
      expect(p.containsKey('unidades'), isFalse);
      expect(p['exige_ciencia'], 1);
      expect(p['docs'], ['data:application/pdf;base64,JVBERi0=']);
    });
    test('unidades: só unidades', () {
      final p = montarPayloadComunicado(
        titulo: 'Aviso',
        descricao: '',
        alvo: AlvoComunicado.unidades,
        blocos: ['A'],
        unidades: [7, 9],
        exigeCiencia: false,
        docs: const [],
      );
      expect(p['alvo'], 'unidades');
      expect(p['unidades'], [7, 9]);
      expect(p.containsKey('blocos'), isFalse);
    });
    test('edição sem mexer no recorte nem nos anexos não manda esses campos', () {
      final p = montarPayloadComunicado(
        id: 12,
        titulo: 'Aviso',
        descricao: '',
        alvo: AlvoComunicado.blocos,
        blocos: ['A'],
        unidades: const [],
        exigeCiencia: false,
        docs: const ['https://b/1.pdf'],
        incluirRecorte: false,
        incluirAnexos: false,
      );
      expect(p, {'id': 12, 'titulo': 'Aviso', 'descricao': '', 'exige_ciencia': 0});
    });
  });

  group('conferirDestinatarios', () {
    test('blocos sem escolha', () {
      expect(conferirDestinatarios(AlvoComunicado.blocos, const [], const []), 'Escolha pelo menos um bloco.');
    });
    test('unidades sem escolha', () {
      expect(conferirDestinatarios(AlvoComunicado.unidades, const [], const []), 'Escolha pelo menos uma unidade.');
    });
    test('todos passa', () => expect(conferirDestinatarios(AlvoComunicado.todos, const [], const []), isNull));
  });

  group('blocosOferecidos', () {
    test('sem "(sem bloco)" nem vazios', () {
      expect(blocosOferecidos(['A', '', '  ', null, 'B']), ['A', 'B']);
    });
    test('não-lista = nenhum', () => expect(blocosOferecidos(null), isEmpty));
  });

  group('conferirAnexosEscolhidos', () {
    const mb = 1024 * 1024;
    test('passa PDF e imagens dentro dos limites', () {
      expect(
        conferirAnexosEscolhidos([
          (nome: 'a.pdf', bytes: mb),
          (nome: 'b.JPG', bytes: mb),
          (nome: 'c.webp', bytes: mb),
        ], 0, 0),
        isNull,
      );
    });
    test('mais de 5 somando os que já estão', () {
      expect(conferirAnexosEscolhidos([(nome: 'a.pdf', bytes: 1), (nome: 'b.pdf', bytes: 1)], 4, 0),
          'Anexe no máximo 5 arquivos.');
    });
    test('tipo fora', () {
      expect(conferirAnexosEscolhidos([(nome: 'a.docx', bytes: 1)], 0, 0), 'Anexo deve ser PDF ou imagem.');
    });
    test('acima de 10 MB', () {
      expect(conferirAnexosEscolhidos([(nome: 'a.pdf', bytes: 10 * mb + 1)], 0, 0), 'Anexo acima de 10 MB.');
    });
    test('soma acima de 25 MB conta os novos já escolhidos', () {
      expect(conferirAnexosEscolhidos([(nome: 'a.pdf', bytes: 9 * mb)], 1, 17 * mb), 'Os anexos juntos passam de 25 MB.');
    });
  });

  group('mimeDoAnexo', () {
    test('por extensão', () {
      expect(mimeDoAnexo('x.pdf'), 'application/pdf');
      expect(mimeDoAnexo('x.jpeg'), 'image/jpeg');
      expect(mimeDoAnexo('x.PNG'), 'image/png');
      expect(mimeDoAnexo('x.webp'), 'image/webp');
      expect(mimeDoAnexo('x.gif'), isNull);
    });
  });

  test('mensagemLembrete', () {
    expect(mensagemLembrete(3), 'Lembrete enviado para 3 pessoa(s).');
    expect(mensagemLembrete(null), 'Lembrete enviado.');
  });

  group('tamanho conferido depois de ler (web sem tamanho antes)', () {
    test('um arquivo acima de 10 MB', () {
      expect(erroTamanhoLido(kMaxBytesAnexoComunicado + 1, 0), kMsgTamanhoAnexo);
      expect(erroTamanhoLido(kMaxBytesAnexoComunicado, 0), isNull);
    });
    test('soma acima de 25 MB', () {
      expect(erroTamanhoLido(9 * 1024 * 1024, 17 * 1024 * 1024), kMsgSomaAnexos);
      expect(erroTamanhoLido(8 * 1024 * 1024, 17 * 1024 * 1024), isNull);
    });
  });

  group('rotas', () {
    late http.Request req;
    tearDown(ApiClient.restaurarPadroes);

    void responder(int status, Object corpo) {
      ApiClient.tokenProvider = () => 't';
      ApiClient.client = MockClient((r) async {
        req = r;
        return http.Response(jsonEncode(corpo), status, headers: {'content-type': 'application/json; charset=utf-8'});
      });
    }

    test('lembrete devolve enviados', () async {
      responder(200, {'enviados': 4});
      final r = await apiLembreteComunicado(9);
      expect(r.ok, isTrue);
      expect(r.enviados, 4);
      expect(r.erro, isNull);
      expect(req.url.path, endsWith('/comunicados/lembrete'));
      expect(jsonDecode(req.body), {'id': 9});
    });

    test('lembrete 2xx sem JSON: enviado, sem número (não é falha de comunicação)', () async {
      ApiClient.tokenProvider = () => 't';
      ApiClient.client = MockClient((r) async => http.Response('', 204));
      final r = await apiLembreteComunicado(9);
      expect(r.ok, isTrue);
      expect(r.enviados, isNull);
      expect(r.erro, isNull);
    });

    test('lembrete recusado traz a mensagem da API', () async {
      responder(409, {'statusCode': 409, 'message': 'Já foi enviado um lembrete nas últimas 24 horas.'});
      final r = await apiLembreteComunicado(9);
      expect(r.ok, isFalse);
      expect(r.enviados, isNull);
      expect(r.erro, 'Já foi enviado um lembrete nas últimas 24 horas.');
    });

    test('ciência manda o id', () async {
      responder(200, {'ok': true});
      final r = await apiCienciaComunicado(5);
      expect(r.ok, isTrue);
      expect(req.url.path, endsWith('/comunicados/ciencia'));
      expect(jsonDecode(req.body), {'id': 5});
    });

    test('leituras', () async {
      responder(200, {
        'unidades_total': 2,
        'unidades_leram': 1,
        'unidades_cientes': 0,
        'leram': [
          {'id_apto': 1, 'unidade': 'A 101', 'leitor': 'Ana', 'lido_em': '01/12/2026 10:00', 'ciente_em': null}
        ],
        'faltam': [
          {'id_apto': 2, 'unidade': 'A 102'}
        ],
      });
      final r = await apiLeiturasComunicado(3);
      expect(r.erro, isNull);
      expect(r.dados!['faltam'], hasLength(1));
      expect(req.url.queryParameters['id'], '3');
    });

    test('destinos', () async {
      responder(200, {
        'blocos': ['A'],
        'unidades': [
          {'id_apto': 1, 'rotulo': 'A 101', 'bloco': 'A'}
        ],
      });
      final r = await apiDestinosComunicado();
      expect(r.erro, isNull);
      expect(r.blocos, ['A']);
      expect(r.unidades.single.idApto, 1);
      expect(r.unidades.single.rotulo, 'A 101');
      expect(req.url.path, endsWith('/comunicados/destinos'));
    });
  });

  group('marcar unidades', () {
    const unidades = [
      UnidadeDestino(idApto: 11, rotulo: 'Bloco A - 101', bloco: 'A'),
      UnidadeDestino(idApto: 12, rotulo: 'Bloco A - 102', bloco: ' a '),
      UnidadeDestino(idApto: 13, rotulo: 'Bloco B - 201', bloco: 'B'),
      UnidadeDestino(idApto: 14, rotulo: '301'),
    ];

    test('unidadesVisiveis: sem busca todas; com busca pelo rótulo, sem caixa', () {
      expect(unidadesVisiveis(unidades, '').length, 4);
      expect(unidadesVisiveis(unidades, '  bloco a ').map((u) => u.idApto), [11, 12]);
    });

    test('blocosDasUnidades: um por bloco (sem caixa/espaço), na ordem, sem unidade sem bloco', () {
      final g = blocosDasUnidades(unidades);
      expect(g.map((b) => b.bloco), ['A', 'B']);
      expect(g.first.ids, [11, 12]);
      expect(g.last.ids, [13]);
    });

    test('rótulo: "Marcar todas" sem busca, "Marcar as N visíveis" com busca', () {
      expect(rotuloMarcarTodas(4, comBusca: false), 'Marcar todas');
      expect(rotuloMarcarTodas(2, comBusca: true), 'Marcar as 2 visíveis');
      expect(rotuloMarcarTodas(1, comBusca: true), 'Marcar a 1 visível');
    });
  });
}
