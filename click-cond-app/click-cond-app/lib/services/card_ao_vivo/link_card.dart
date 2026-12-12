/// Toque no card ao vivo. O destino depende da fase do card:
/// - aguardando: Pendentes, onde se autoriza ou nega (com o id: se o pedido
///   já saiu de lá, a tela abre o visitante);
/// - entrou: o evento da entrada no Histórico de acessos (foto do facial);
/// - liberado, negado, expirado: o detalhe do visitante em Visitantes;
/// - delivery: a tela do delivery (mostra a entrega em qualquer fase).
///
/// Tipo e dados no formato que `FirebaseService.abrirTela` entende
/// (ver `destinoDoPush`).
typedef ToqueCard = ({String tipo, Map<String, dynamic> dados});

ToqueCard _portaria({required String? id, required String? origem, required String? fase}) {
  final comId = <String, dynamic>{if (id != null && id.isNotEmpty) 'id': id};
  if (fase == null || fase.isEmpty || fase == 'aguardando') {
    return (tipo: 'autorizacao_visitante', dados: comId);
  }
  if (fase == 'entrou') {
    return (tipo: 'visitante_entrada', dados: {...comId, if (origem != null && origem.isNotEmpty) 'origem': origem});
  }
  return (tipo: 'visitante_detalhe', dados: comId);
}

/// Card do Android: decide pelo payload da notificação.
ToqueCard toqueNoCard({required String origem, required int? idPedido, required String? fase}) {
  if (origem == 'delivery') return (tipo: 'delivery', dados: const {});
  return _portaria(id: idPedido?.toString(), origem: origem, fase: fase);
}

/// Card do iPhone: o widget abre o app por `clickprestare://solicitacoes?id=`
/// (aguardando), `clickprestare://visitante?id=&origem=&fase=` (depois da
/// resposta) ou `clickprestare://delivery`. null se o link não é do card.
ToqueCard? toqueDoLinkCard(Uri uri) {
  if (uri.scheme != 'clickprestare') return null;
  final q = uri.queryParameters;
  switch (uri.host) {
    case 'solicitacoes':
      return _portaria(id: q['id'], origem: null, fase: 'aguardando');
    case 'visitante':
      // Sem fase (link antigo): o detalhe do visitante.
      return _portaria(id: q['id'], origem: q['origem'], fase: q['fase'] ?? 'liberado');
    case 'delivery':
      return (tipo: 'delivery', dados: const {});
    default:
      return null;
  }
}
