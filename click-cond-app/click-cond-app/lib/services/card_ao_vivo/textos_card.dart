import 'package:intl/intl.dart';

/// Textos da notificação fixa do card ao vivo da portaria remota (Android).
///
/// `conteudo` é o JSON que o servidor manda (mesmas chaves do ContentState
/// da Live Activity no iPhone): fase, nome, tipo, unidade, chegouEm, expiraEm,
/// respondidoPor, voceRespondeu, pelaPortaria, horaResposta, horaEntrada.
/// Datas em epoch (segundos). Textos: seção 3 do spec
/// docs/superpowers/specs/2026-11-13-card-ao-vivo-portaria-remota-design.md.
class TextosCard {
  final String titulo;
  final String corpo;

  /// Aguardando ou liberado: notificação fixa (não sai no deslizar).
  final bool emAndamento;

  /// Só aguardando tem NEGAR/AUTORIZAR.
  final bool comBotoes;

  /// Delivery pedido pelo entregador no QR do portão, ainda sem resposta
  /// (chave `portao` do conteúdo, só na fase aguardando): o botão da esquerda
  /// vira VOU BUSCAR e o da direita, LIBERAR ENTRADA.
  final bool portao;

  /// Rótulo do botão da esquerda (segundo plano): NEGAR, RECUSAR ou VOU BUSCAR.
  final String rotuloEsquerdo;

  /// Rótulo do botão da direita (abre o app): AUTORIZAR ou LIBERAR ENTRADA.
  final String rotuloDireito;

  const TextosCard({
    required this.titulo,
    required this.corpo,
    required this.emAndamento,
    required this.comBotoes,
    this.portao = false,
    this.rotuloEsquerdo = 'NEGAR',
    this.rotuloDireito = 'AUTORIZAR',
  });
}

String horaDoEpoch(dynamic epochSeg) {
  final n = epochSeg is num ? epochSeg : num.tryParse('$epochSeg');
  if (n == null) return '';
  return DateFormat('HH:mm').format(DateTime.fromMillisecondsSinceEpoch((n * 1000).round()).toLocal());
}

/// Delivery (spec 2026-11-13-card-ao-vivo-delivery-design.md): `nome` é o
/// estabelecimento, `tipo` o entregador, `horaEntrada` a hora da entrega.
TextosCard _textosDelivery(Map<String, dynamic> c) {
  final fase = '${c['fase'] ?? ''}';
  final nome = '${c['nome'] ?? 'Delivery'}';
  final tipo = '${c['tipo'] ?? 'Entregador'}';
  final unidade = '${c['unidade'] ?? ''}';
  final linha = unidade.isEmpty ? tipo : '$tipo · $unidade';
  final motivo = (c['motivo'] ?? '').toString().trim();
  switch (fase) {
    case 'chegou':
      return TextosCard(titulo: '$nome · na portaria', corpo: linha, emAndamento: true, comBotoes: false);
    case 'aguardando':
      if (c['portao'] == true) {
        return TextosCard(
          titulo: '$nome · no portão',
          corpo: 'O entregador pede para entrar · $linha',
          emAndamento: true,
          comBotoes: true,
          portao: true,
          rotuloEsquerdo: 'VOU BUSCAR',
          rotuloDireito: 'LIBERAR ENTRADA',
        );
      }
      return TextosCard(
        titulo: '$nome · na portaria',
        corpo: 'A portaria aguarda sua autorização · $linha',
        emAndamento: true,
        comBotoes: true,
        rotuloEsquerdo: 'RECUSAR',
      );
    case 'autorizado':
      return TextosCard(
        titulo: '$nome · autorizado',
        corpo: c['voceRespondeu'] == true
            ? 'Você autorizou. A caminho da sua unidade.'
            : 'Autorizado pela portaria. A caminho da sua unidade.',
        emAndamento: true,
        comBotoes: false,
      );
    case 'retirar':
      return TextosCard(
        titulo: '$nome · retire na portaria',
        corpo: 'Sua entrega está na portaria. Retire quando puder.',
        emAndamento: true,
        comBotoes: false,
      );
    case 'entregue':
      return TextosCard(
        titulo: '$nome · entregue',
        corpo: 'Entregue às ${horaDoEpoch(c['horaEntrada'])}.',
        emAndamento: false,
        comBotoes: false,
      );
    case 'recusado':
      return TextosCard(
        titulo: '$nome · recusado',
        corpo: c['voceRespondeu'] == true
            ? 'Você recusou a entrega.'
            : 'Recusado pela portaria${motivo.isEmpty ? '.' : ': $motivo'}',
        emAndamento: false,
        comBotoes: false,
      );
    default:
      return TextosCard(titulo: 'Delivery', corpo: nome, emAndamento: false, comBotoes: false);
  }
}

TextosCard textosCard(Map<String, dynamic> c, {String origem = 'visitante'}) {
  if (origem == 'delivery') return _textosDelivery(c);
  // Pedido do portão (portaria virtual): o visitante está no portão; autorizado
  // abre o portão uma vez — não há entrada a acompanhar.
  final portao = origem == 'portao';
  final fase = '${c['fase'] ?? ''}';
  final nome = '${c['nome'] ?? 'Visitante'}';
  final tipo = '${c['tipo'] ?? 'Visitante'}';
  final unidade = '${c['unidade'] ?? ''}';
  final voce = c['voceRespondeu'] == true;
  final portaria = c['pelaPortaria'] == true;
  final quem = (c['respondidoPor'] ?? '').toString();
  final horaResposta = horaDoEpoch(c['horaResposta']);
  final linhaTipo = unidade.isEmpty ? tipo : '$tipo · $unidade';

  switch (fase) {
    case 'aguardando':
      return TextosCard(
        titulo: portao ? '$nome · no portão' : '$nome · na portaria',
        corpo: '$linhaTipo · responda até ${horaDoEpoch(c['expiraEm'])}',
        emAndamento: true,
        comBotoes: true,
      );
    case 'liberado':
      final autor = voce
          ? 'Você autorizou'
          : portaria
              ? 'Liberado pela portaria'
              : 'Autorizado por ${quem.isEmpty ? 'outro morador' : quem}';
      if (portao) {
        return TextosCard(
          titulo: '$nome · portão aberto',
          corpo: '$autor às $horaResposta. Portão aberto.',
          emAndamento: false,
          comBotoes: false,
        );
      }
      return TextosCard(
        titulo: '$nome · liberado',
        corpo: '$autor às $horaResposta. Aguardando a entrada.',
        emAndamento: true,
        comBotoes: false,
      );
    case 'entrou':
      return TextosCard(
        titulo: '$nome · no local',
        corpo: 'Entrou às ${horaDoEpoch(c['horaEntrada'])} · $tipo',
        emAndamento: false,
        comBotoes: false,
      );
    case 'negado':
      final autor = voce ? 'Você negou a entrada' : 'Negado por ${quem.isEmpty ? 'outro morador' : quem}';
      return TextosCard(
        titulo: '$nome · negado',
        corpo: '$autor às $horaResposta.',
        emAndamento: false,
        comBotoes: false,
      );
    case 'expirado':
      return TextosCard(
        titulo: '$nome · sem resposta',
        corpo: portao ? 'Sem resposta. O pedido expirou.' : 'Sem resposta. A portaria decide a entrada.',
        emAndamento: false,
        comBotoes: false,
      );
    default:
      return TextosCard(titulo: '$tipo na portaria', corpo: nome, emAndamento: false, comBotoes: false);
  }
}

/// O card toca (som e vibração) nesta fase? Portaria: só na chegada do
/// pedido (`aguardando`). Delivery: na chegada, no pedido de autorização e
/// quando é para descer à portaria (`retirar`), mas nunca pela resposta do
/// próprio morador (`voceRespondeu`): o "Autorizar" dele num aviso "Na
/// portaria" vira `retirar` e não deve tocar de volta.
bool cardToca(Map<String, dynamic> conteudo, {required String origem}) {
  final fase = '${conteudo['fase']}';
  if (origem != 'delivery') return fase == 'aguardando';
  if (conteudo['voceRespondeu'] == true) return false;
  return const ['chegou', 'aguardando', 'retirar'].contains(fase);
}
