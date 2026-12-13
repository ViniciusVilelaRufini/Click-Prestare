import 'package:click/services/card_ao_vivo/textos_card.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const chegou = 1794580080; // 13/11/2026
  final base = <String, dynamic>{
    'nome': 'Vinicius Vilela',
    'tipo': 'Visitante',
    'unidade': 'Bloco A · Apto 106',
    'chegouEm': chegou,
    'expiraEm': chegou + 180,
    'respondidoPor': null,
    'voceRespondeu': false,
    'pelaPortaria': false,
    'horaResposta': chegou + 60,
    'horaEntrada': chegou + 300,
  };
  Map<String, dynamic> com(Map<String, dynamic> m) => {...base, ...m};

  test('aguardando: fixa, com botões e hora limite', () {
    final t = textosCard(com({'fase': 'aguardando'}));
    expect(t.titulo, 'Vinicius Vilela · na portaria');
    expect(t.corpo, 'Visitante · Bloco A · Apto 106 · responda até ${horaDoEpoch(chegou + 180)}');
    expect(t.emAndamento, isTrue);
    expect(t.comBotoes, isTrue);
  });

  test('liberado por mim, por outro e pela portaria', () {
    final hora = horaDoEpoch(chegou + 60);
    expect(textosCard(com({'fase': 'liberado', 'voceRespondeu': true})).corpo,
        'Você autorizou às $hora. Aguardando a entrada.');
    expect(textosCard(com({'fase': 'liberado', 'respondidoPor': 'Marina'})).corpo,
        'Autorizado por Marina às $hora. Aguardando a entrada.');
    expect(textosCard(com({'fase': 'liberado', 'pelaPortaria': true})).corpo,
        'Liberado pela portaria às $hora. Aguardando a entrada.');
    final t = textosCard(com({'fase': 'liberado'}));
    expect(t.emAndamento, isTrue);
    expect(t.comBotoes, isFalse);
  });

  test('entrou', () {
    final t = textosCard(com({'fase': 'entrou'}));
    expect(t.titulo, 'Vinicius Vilela · no local');
    expect(t.corpo, 'Entrou às ${horaDoEpoch(chegou + 300)} · Visitante');
    expect(t.emAndamento, isFalse);
  });

  test('negado por mim e por outro', () {
    final hora = horaDoEpoch(chegou + 60);
    expect(textosCard(com({'fase': 'negado', 'voceRespondeu': true})).corpo, 'Você negou a entrada às $hora.');
    expect(textosCard(com({'fase': 'negado', 'respondidoPor': 'Marina'})).corpo, 'Negado por Marina às $hora.');
  });

  test('expirado', () {
    final t = textosCard(com({'fase': 'expirado'}));
    expect(t.titulo, 'Vinicius Vilela · sem resposta');
    expect(t.corpo, 'Sem resposta. A portaria decide a entrada.');
    expect(t.comBotoes, isFalse);
  });

  test('prestador sem unidade', () {
    final t = textosCard(com({'fase': 'aguardando', 'tipo': 'Prestador', 'unidade': ''}));
    expect(t.corpo.startsWith('Prestador · responda até'), isTrue);
  });

  group('delivery', () {
    final d = <String, dynamic>{
      ...base,
      'nome': 'Burger King',
      'tipo': 'Carlos · iFood',
      'expiraEm': chegou + 7200,
      'horaResposta': null,
    };
    TextosCard t(Map<String, dynamic> m) => textosCard({...d, ...m}, origem: 'delivery');

    test('chegou: fixa, sem botões, entregador e unidade', () {
      final x = t({'fase': 'chegou'});
      expect(x.titulo, 'Burger King · na portaria');
      expect(x.corpo, 'Carlos · iFood · Bloco A · Apto 106');
      expect(x.emAndamento, isTrue);
      expect(x.comBotoes, isFalse);
    });

    test('aguardando: com botões e o pedido da portaria', () {
      final x = t({'fase': 'aguardando'});
      expect(x.comBotoes, isTrue);
      expect(x.emAndamento, isTrue);
      expect(x.corpo, contains('aguarda sua autorização'));
    });

    test('autorizado: você ou a portaria', () {
      expect(t({'fase': 'autorizado', 'voceRespondeu': true}).corpo, 'Você autorizou. A caminho da sua unidade.');
      expect(t({'fase': 'autorizado', 'pelaPortaria': true}).corpo, 'Autorizado pela portaria. A caminho da sua unidade.');
    });

    test('retirar: título pede para descer', () {
      final x = t({'fase': 'retirar'});
      expect(x.titulo, 'Burger King · retire na portaria');
      expect(x.emAndamento, isTrue);
    });

    test('entregue sai do fixo; recusado mostra o motivo', () {
      expect(t({'fase': 'entregue'}).emAndamento, isFalse);
      expect(t({'fase': 'entregue'}).corpo, 'Entregue às ${horaDoEpoch(chegou + 300)}.');
      final r = t({'fase': 'recusado', 'motivo': 'Sem documento'});
      expect(r.corpo, contains('Sem documento'));
      expect(r.emAndamento, isFalse);
      expect(t({'fase': 'recusado', 'voceRespondeu': true}).corpo, 'Você recusou a entrega.');
    });

    test('aguardando sem a chave portao: RECUSAR e AUTORIZAR, como hoje', () {
      final x = t({'fase': 'aguardando'});
      expect(x.portao, isFalse);
      expect(x.rotuloEsquerdo, 'RECUSAR');
      expect(x.rotuloDireito, 'AUTORIZAR');
    });

    test('entregador no portão (portao: true): VOU BUSCAR e LIBERAR ENTRADA', () {
      final x = t({'fase': 'aguardando', 'portao': true});
      expect(x.portao, isTrue);
      expect(x.comBotoes, isTrue);
      expect(x.emAndamento, isTrue);
      expect(x.rotuloEsquerdo, 'VOU BUSCAR');
      expect(x.rotuloDireito, 'LIBERAR ENTRADA');
      expect(x.titulo, 'Burger King · no portão');
      expect(x.corpo, 'O entregador pede para entrar · Carlos · iFood · Bloco A · Apto 106');
    });

    test('portao fora da fase aguardando não muda nada', () {
      final x = t({'fase': 'autorizado', 'portao': true, 'voceRespondeu': true});
      expect(x.portao, isFalse);
      expect(x.comBotoes, isFalse);
      expect(x.corpo, 'Você autorizou. A caminho da sua unidade.');
    });

    test('portao false ou nulo vale como ausente', () {
      expect(t({'fase': 'aguardando', 'portao': false}).rotuloEsquerdo, 'RECUSAR');
      expect(t({'fase': 'aguardando', 'portao': null}).rotuloDireito, 'AUTORIZAR');
    });
  });

  test('portaria remota continua NEGAR e AUTORIZAR, mesmo com portao', () {
    final x = textosCard(com({'fase': 'aguardando', 'portao': true}));
    expect(x.portao, isFalse);
    expect(x.rotuloEsquerdo, 'NEGAR');
    expect(x.rotuloDireito, 'AUTORIZAR');
  });

  group('cardToca', () {
    test('portaria: só aguardando', () {
      expect(cardToca({'fase': 'aguardando'}, origem: 'portaria'), isTrue);
      expect(cardToca({'fase': 'liberado'}, origem: 'portaria'), isFalse);
      expect(cardToca({'fase': 'entrou'}, origem: ''), isFalse);
    });

    test('delivery: chegou, aguardando e retirar tocam; as demais não', () {
      for (final f in ['chegou', 'aguardando', 'retirar']) {
        expect(cardToca({'fase': f, 'voceRespondeu': false}, origem: 'delivery'), isTrue, reason: f);
      }
      for (final f in ['autorizado', 'entregue', 'recusado', 'cancelado']) {
        expect(cardToca({'fase': f}, origem: 'delivery'), isFalse, reason: f);
      }
    });

    test('delivery: resposta do próprio morador não toca (Autorizar em aviso "Na portaria" → retirar)', () {
      expect(cardToca({'fase': 'retirar', 'voceRespondeu': true}, origem: 'delivery'), isFalse);
      // Retirar decidido pela portaria ou por outro morador segue tocando.
      expect(cardToca({'fase': 'retirar', 'voceRespondeu': false, 'pelaPortaria': true}, origem: 'delivery'), isTrue);
    });
  });

  group('pedido do portão (portaria virtual)', () {
    test('aguardando: no portão, com NEGAR/AUTORIZAR e hora limite', () {
      final t = textosCard(com({'fase': 'aguardando', 'tipo': 'Entrega'}), origem: 'portao');
      expect(t.titulo, 'Vinicius Vilela · no portão');
      expect(t.corpo, 'Entrega · Bloco A · Apto 106 · responda até ${horaDoEpoch(chegou + 180)}');
      expect(t.comBotoes, isTrue);
      expect(t.rotuloEsquerdo, 'NEGAR');
      expect(t.rotuloDireito, 'AUTORIZAR');
      expect(cardToca({'fase': 'aguardando'}, origem: 'portao'), isTrue);
    });

    test('autorizado: "Portão aberto", sai no deslizar (não espera entrada)', () {
      final hora = horaDoEpoch(chegou + 60);
      final t = textosCard(com({'fase': 'liberado', 'voceRespondeu': true}), origem: 'portao');
      expect(t.titulo, 'Vinicius Vilela · portão aberto');
      expect(t.corpo, 'Você autorizou às $hora. Portão aberto.');
      expect(t.emAndamento, isFalse);
      expect(t.comBotoes, isFalse);
      expect(textosCard(com({'fase': 'liberado', 'respondidoPor': 'Marina'}), origem: 'portao').corpo,
          'Autorizado por Marina às $hora. Portão aberto.');
    });

    test('expirado: o pedido expirou (não é a portaria que decide)', () {
      expect(textosCard(com({'fase': 'expirado'}), origem: 'portao').corpo, 'Sem resposta. O pedido expirou.');
    });
  });
}
