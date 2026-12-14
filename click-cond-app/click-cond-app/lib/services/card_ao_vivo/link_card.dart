/// Toque no card ao vivo. O destino depende da fase do card:
/// - aguardando: Pendentes, onde se autoriza ou nega (com o id: se o pedido
///   já saiu de lá, a tela abre o visitante);
/// - entrou: o evento da entrada no Histórico de acessos (foto do facial);
/// - liberado, negado, expirado: o detalhe do visitante em Visitantes;
/// - delivery: a tela do delivery (mostra a entrega em qualquer fase);
/// - pedido do portão (portaria virtual): a tela do pedido em qualquer fase
///   (pendente, responde; respondido, mostra o resultado).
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
  if (origem == 'portao') return _pedidoPortao(idPedido?.toString());
  return _portaria(id: idPedido?.toString(), origem: origem, fase: fase);
}

ToqueCard _pedidoPortao(String? id) =>
    (tipo: 'interfone_pedido', dados: {if (id != null && id.isNotEmpty) 'id': id});

/// Card do iPhone: o widget abre o app por `clickprestare://solicitacoes?id=`
/// (aguardando), `clickprestare://visitante?id=&origem=&fase=` (depois da
/// resposta), `clickprestare://portao?id=` (pedido do portão) ou
/// `clickprestare://delivery`. null se o link não é do card.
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
    case 'portao':
      return _pedidoPortao(q['id']);
    default:
      return null;
  }
}

/// O que o push do card faz com o app aberto (Android).
enum AcaoCardAberto { dialogoVisitante, fecharDialogo, telaPedido, nenhuma }

/// Revisão final (14/12): o card do pedido do portão traz o id de Interfone_Pedidos — nunca vai ao diálogo
/// de visitante (que responde /visitantes/{id}); em AGUARDANDO abre a tela do pedido. Delivery fica na
/// notificação fixa.
AcaoCardAberto acaoDoCardEmPrimeiroPlano({required String origem, required String fase}) {
  if (origem == 'delivery') return AcaoCardAberto.nenhuma;
  if (origem == 'portao') return fase == 'aguardando' ? AcaoCardAberto.telaPedido : AcaoCardAberto.nenhuma;
  if (fase == 'aguardando') return AcaoCardAberto.dialogoVisitante;
  const finais = {'liberado', 'negado', 'expirado', 'entrou', 'encerrado'};
  return finais.contains(fase) ? AcaoCardAberto.fecharDialogo : AcaoCardAberto.nenhuma;
}

/// Texto do AUTORIZAR do card do portão recusado pela API (nunca o código cru).
String mensagemDoAutorizarPeloCard(String? motivo) {
  switch (motivo) {
    case 'pedido_assumido':
      return 'Outro morador assumiu a conversa.';
    case 'pedido_expirado':
      return 'O pedido expirou.';
    case 'pedido_respondido':
      return 'O pedido já foi respondido.';
    default:
      return 'Não foi possível autorizar.';
  }
}
