// Card ao vivo da portaria remota — botões NEGAR / AUTORIZAR e acesso à API.
//
// Compilado no app E na extensão: a extensão precisa do tipo para desenhar
// o Button(intent:), mas o iOS executa um LiveActivityIntent no PROCESSO DO
// APP (acordado em segundo plano, sem subir o Flutter). Por isso a sessão
// vem do keychain do app (CardSessao), gravada pela ponte com o Flutter.
// CardSessao e CardApi moraram aqui; hoje estão em PrestareSessaoApi.swift
// (também compilado nos dois alvos), usado ainda pelo alarme de plantão.
//
// NEGAR não pede desbloqueio. AUTORIZAR exige (decisão do usuário):
// authenticationPolicy = .requiresAuthentication. No delivery do portão,
// VOU BUSCAR segue o NEGAR (sem desbloqueio) e LIBERAR ENTRADA usa o
// AutorizarCardIntent.

import ActivityKit
import AppIntents
import Foundation

// MARK: - Atualização local do card

@available(iOS 16.2, *)
enum CardLocal {
  /// Mostra a resposta na hora, sem esperar o push do servidor.
  static func responder(idCartao: String, fase: String) async {
    for activity in Activity<CardPortariaAttributes>.activities where activity.attributes.idCartao == idCartao {
      let estado = activity.content.state.respondido(fase: fase)
      let conteudo = ActivityContent(state: estado, staleDate: nil)
      // Pedido do portão autorizado: o portão abre uma vez — "Portão aberto" e some, como o negado.
      let encerra = fase == "negado" || fase == "recusado" || (activity.attributes.origem == "portao" && fase == "liberado")
      if encerra {
        await activity.end(conteudo, dismissalPolicy: .after(Date().addingTimeInterval(120)))
      } else {
        await activity.update(conteudo)
      }
    }
  }

  /// O servidor recusou (pedido já respondido por outro morador/portaria, ou
  /// vencido): o card sai da tela em vez de ficar parado em AGUARDANDO.
  static func encerrar(idCartao: String) async {
    for activity in Activity<CardPortariaAttributes>.activities where activity.attributes.idCartao == idCartao {
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }
}

/// Resposta do botão. 400 = pedido que já não aceita resposta; 409 = a
/// portaria mudou o delivery antes (o card sai da tela em vez de ficar parado).
@available(iOS 17.0, *)
private func responder(_ metodo: String, _ caminho: String, corpo: [String: Any], idCartao: String, fase: String) async throws {
  do {
    try await CardApi.enviar(metodo, caminho, corpo: corpo)
    await CardLocal.responder(idCartao: idCartao, fase: fase)
  } catch CardApi.Erro.http(let status, _) where status == 400 || status == 409 {
    await CardLocal.encerrar(idCartao: idCartao)
  }
}

// MARK: - Botões

@available(iOS 17.0, *)
struct NegarCardIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Negar"
  static let isDiscoverable = false

  @Parameter(title: "Cartão") var idCartao: String
  @Parameter(title: "Pedido") var idPedido: String
  /// visitante | visita | delivery | portao
  @Parameter(title: "Origem") var origem: String

  init() {}

  init(idCartao: String, idPedido: String, origem: String = "visitante") {
    self.idCartao = idCartao
    self.idPedido = idPedido
    self.origem = origem
  }

  func perform() async throws -> some IntentResult {
    if origem == "portao" {
      // Pedido do portão (portaria virtual): mesma rota da tela do pedido no app.
      try await responder("POST", "/interfone/pedidos/\(idPedido)/responder", corpo: ["decisao": "negar"], idCartao: idCartao, fase: "negado")
    } else if origem == "delivery" {
      // Mesmo motivo da tela do app (o servidor exige motivo na recusa).
      try await responder("PATCH", "/delivery/\(idPedido)", corpo: ["status": "RECUSADA", "motivo": "Recusada pelo morador."], idCartao: idCartao, fase: "recusado")
    } else {
      try await responder("POST", "/visitantes/\(idPedido)/negar", corpo: [:], idCartao: idCartao, fase: "negado")
    }
    return .result()
  }
}

@available(iOS 17.0, *)
struct AutorizarCardIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Autorizar"
  static let isDiscoverable = false
  /// Liberar a portaria para um estranho exige o dono do aparelho.
  static let authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @Parameter(title: "Cartão") var idCartao: String
  @Parameter(title: "Pedido") var idPedido: String
  /// visitante | visita | delivery | portao
  @Parameter(title: "Origem") var origem: String

  init() {}

  init(idCartao: String, idPedido: String, origem: String = "visitante") {
    self.idCartao = idCartao
    self.idPedido = idPedido
    self.origem = origem
  }

  func perform() async throws -> some IntentResult {
    if origem == "portao" {
      // Abre o portão uma vez e, no pedido da portaria virtual que cadastra, cadastra o visitante
      // até 23:59 — igual ao Autorizar da tela do pedido (decisão do dono: direto, com desbloqueio).
      try await responder("POST", "/interfone/pedidos/\(idPedido)/responder", corpo: ["decisao": "autorizar"], idCartao: idCartao, fase: "liberado")
    } else if origem == "delivery" {
      try await responder("PATCH", "/delivery/\(idPedido)", corpo: ["status": "AUTORIZADA"], idCartao: idCartao, fase: "autorizado")
    } else {
      try await responder("POST", "/visitantes/\(idPedido)/autorizar", corpo: ["darEntrada": false], idCartao: idCartao, fase: "liberado")
    }
    return .result()
  }
}

/// Delivery pedido pelo entregador no QR do portão: "vou buscar". O portão
/// não abre (o morador desce), então não pede desbloqueio, como NEGAR.
@available(iOS 17.0, *)
struct VouBuscarCardIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Vou buscar"
  static let isDiscoverable = false

  @Parameter(title: "Cartão") var idCartao: String
  @Parameter(title: "Pedido") var idPedido: String
  /// Sempre delivery (o botão só existe no card do portão).
  @Parameter(title: "Origem") var origem: String

  init() {}

  init(idCartao: String, idPedido: String, origem: String = "delivery") {
    self.idCartao = idCartao
    self.idPedido = idPedido
    self.origem = origem
  }

  func perform() async throws -> some IntentResult {
    // Só o delivery tem "vou buscar"; em outra origem o botão não faz nada.
    guard origem == "delivery" else { return .result() }
    try await responder("PATCH", "/delivery/\(idPedido)", corpo: ["status": "RETIRADA_NA_PORTARIA"], idCartao: idCartao, fase: "retirar")
    return .result()
  }
}
