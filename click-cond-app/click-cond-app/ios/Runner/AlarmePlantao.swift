// Alarme de plantão no iPhone — ações CIENTE e NÃO POSSO da notificação.
//
// O servidor manda o alarme por APNs (via FCM) com category PLANTAO_ALARME,
// apns-collapse-id plantao-<id> (vira o identificador da notificação no
// aparelho), som alarme_plantao.caf e os campos type = plantao_alarme e id.
//
// As duas ações rodam aqui em Swift, com o app acordado em segundo plano e
// sem subir o Flutter, chamando a API com a sessão do keychain (CardSessao,
// PrestareSessaoApi.swift), como os botões do card ao vivo. O toque no corpo
// da notificação NÃO passa por aqui: segue para o firebase_messaging
// (onMessageOpenedApp) e o Flutter abre a tela do alarme.
//
// CIENTE exige desbloquear o aparelho (.authenticationRequired, decisão D3)
// e não abre o app. NÃO POSSO só passa o alarme adiante, sem desbloqueio.
// Depois da resposta, a notificação do alarme é trocada por um aviso passivo
// (sem som) com o mesmo identificador; o "fim" que o servidor manda aos
// outros usa o mesmo collapse-id e cai no mesmo lugar.

import Foundation
import UserNotifications

enum AlarmePlantao {
  static let categoria = "PLANTAO_ALARME"
  static let acaoCiente = "CIENTE"
  static let acaoNaoPosso = "NAO_POSSO"

  /// Soma a categoria às que já existem: setNotificationCategories troca o
  /// conjunto inteiro (o flutter_callkit_incoming registra a dele assim também).
  static func registrarCategoria() {
    let ciente = UNNotificationAction(
      identifier: acaoCiente,
      title: "Ciente — vou verificar",
      options: [.authenticationRequired]
    )
    let naoPosso = UNNotificationAction(identifier: acaoNaoPosso, title: "Não posso agora", options: [])
    let alarme = UNNotificationCategory(
      identifier: categoria,
      actions: [ciente, naoPosso],
      intentIdentifiers: [],
      options: []
    )
    let centro = UNUserNotificationCenter.current()
    centro.getNotificationCategories { atuais in
      var todas = atuais.filter { $0.identifier != AlarmePlantao.categoria }
      todas.insert(alarme)
      centro.setNotificationCategories(todas)
    }
  }

  /// Trata CIENTE e NÃO POSSO desta categoria e devolve true; o resto (outra
  /// categoria, toque no corpo, dispensa) devolve false e segue para o super.
  /// `concluir` é chamado na thread principal depois da API e do aviso.
  static func tratar(_ resposta: UNNotificationResponse, concluir: @escaping () -> Void) -> Bool {
    let pedido = resposta.notification.request
    let conteudo = pedido.content
    let acao = resposta.actionIdentifier
    guard conteudo.categoryIdentifier == categoria,
          acao == acaoCiente || acao == acaoNaoPosso
    else { return false }

    guard let id = idDoAlarme(conteudo.userInfo) else {
      concluir()
      return true
    }
    let original = Original(
      identificador: pedido.identifier,
      // Na nova tentativa (aviso local de falha), o título do alarme vem guardado.
      titulo: (conteudo.userInfo["titulo_alarme"] as? String) ?? conteudo.title,
      grupo: conteudo.threadIdentifier
    )
    let ciente = acao == acaoCiente
    Task {
      let aviso = await AlarmePlantao.responder(ciente: ciente, id: id)
      await AlarmePlantao.mostrar(aviso, id: id, original: original)
      DispatchQueue.main.async { concluir() }
    }
    return true
  }

  // MARK: - API

  /// O que sobra da notificação do alarme para montar o aviso que a troca.
  struct Original {
    let identificador: String
    let titulo: String
    let grupo: String
  }

  /// Aviso que substitui o alarme. `repetir` = falhou sem chegar à API: o
  /// aviso volta com as ações para tentar de novo.
  struct Aviso: Equatable {
    let titulo: String
    let corpo: String
    let passivo: Bool
    let repetir: Bool
  }

  /// O id vem como texto no payload ("123"); aceita número por garantia.
  static func idDoAlarme(_ dados: [AnyHashable: Any]) -> String? {
    let bruto = dados["id"]
    let texto: String?
    if let s = bruto as? String {
      texto = s
    } else if let n = bruto as? NSNumber {
      texto = n.stringValue
    } else {
      texto = nil
    }
    guard let t = texto?.trimmingCharacters(in: .whitespaces), let n = Int(t), n > 0 else { return nil }
    return String(n)
  }

  private static func responder(ciente: Bool, id: String) async -> Aviso {
    let caminho = "/plantao/alarmes/\(id)/" + (ciente ? "ciente" : "nao-posso")
    do {
      let (status, json) = try await CardApi.chamar("POST", caminho, corpo: [:])
      return aviso(ciente: ciente, status: status, json: json)
    } catch CardApi.Erro.semSessao {
      return aviso(ciente: ciente, status: 401, json: nil)
    } catch {
      return semRede(ciente: ciente)
    }
  }

  /// Respostas da spec (5.4/5.7): Ciente 200, 409 ja_ciente (+ nome), 410;
  /// Não posso 200, 409 quando já não é a vez; 401 pede para entrar no app.
  static func aviso(ciente: Bool, status: Int, json: [String: Any]?) -> Aviso {
    let nome = (json?["ciente_nome"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let quem = nome.isEmpty ? "Outro responsável" : nome
    let motivo = json?["motivo"] as? String
    switch status {
    case 200..<300:
      return ciente
        ? Aviso(titulo: "Você está cuidando", corpo: "Os outros responsáveis foram avisados.", passivo: true, repetir: false)
        : Aviso(titulo: "Alarme passado adiante", corpo: "O próximo responsável está sendo chamado.", passivo: true, repetir: false)
    case 409:
      if ciente || motivo == "ja_ciente" || !nome.isEmpty {
        return Aviso(titulo: "\(quem) já está cuidando", corpo: "Ninguém mais precisa confirmar.", passivo: true, repetir: false)
      }
      return Aviso(titulo: "O alarme já passou para outra pessoa", corpo: "O próximo responsável está sendo chamado.", passivo: true, repetir: false)
    case 410:
      return Aviso(titulo: "Alarme encerrado", corpo: "Ninguém mais precisa confirmar.", passivo: true, repetir: false)
    case 401:
      return Aviso(
        titulo: "Entre no app para confirmar",
        corpo: ciente ? "O Ciente não foi registrado. Abra o Prestare e entre de novo." : "Abra o Prestare e entre de novo.",
        passivo: false,
        repetir: false
      )
    default:
      let mensagem = (json?["message"] as? String) ?? "Não foi possível responder (erro \(status))."
      return Aviso(titulo: ciente ? "Ciente não registrado" : "Não foi possível passar adiante", corpo: mensagem, passivo: false, repetir: false)
    }
  }

  static func semRede(ciente: Bool) -> Aviso {
    Aviso(
      titulo: ciente ? "Ciente não chegou ao servidor" : "\"Não posso\" não chegou ao servidor",
      corpo: "Sem conexão. Tente de novo por aqui ou abra o app.",
      passivo: false,
      repetir: true
    )
  }

  // MARK: - Aviso local

  /// Troca a notificação do alarme (mesmo identificador) pelo aviso. Sem som:
  /// o alarme já tocou. Na falha de rede, o aviso volta com a categoria e o
  /// id, para o CIENTE/NÃO POSSO poderem ser tentados de novo.
  private static func mostrar(_ aviso: Aviso, id: String, original: Original) async {
    let conteudo = UNMutableNotificationContent()
    conteudo.title = aviso.titulo
    conteudo.body = original.titulo.isEmpty ? aviso.corpo : "\(original.titulo)\n\(aviso.corpo)"
    conteudo.sound = nil
    conteudo.interruptionLevel = aviso.passivo ? .passive : .active
    conteudo.relevanceScore = aviso.passivo ? 0 : 1
    if !original.grupo.isEmpty { conteudo.threadIdentifier = original.grupo }
    if aviso.repetir {
      conteudo.categoryIdentifier = categoria
      conteudo.userInfo = ["type": "plantao_alarme", "id": id, "titulo_alarme": original.titulo]
    } else {
      conteudo.userInfo = ["type": "plantao_alarme_aviso", "id": id]
    }
    let identificador = original.identificador.isEmpty ? "plantao-\(id)" : original.identificador
    let centro = UNUserNotificationCenter.current()
    centro.removeDeliveredNotifications(withIdentifiers: [identificador])
    let pedido = UNNotificationRequest(identifier: identificador, content: conteudo, trigger: nil)
    try? await centro.add(pedido)
  }
}
