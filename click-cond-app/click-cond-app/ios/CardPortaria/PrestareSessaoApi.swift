// Sessão do app no keychain e chamada à API do Prestare em Swift puro.
//
// Compilado no app E na extensão CardPortaria (scripts/criar_alvo_card.rb):
// os botões do card ao vivo (CardIntents.swift), a ponte do card
// (CardAoVivoBridge.swift) e as ações do alarme de plantão
// (AlarmePlantao.swift) chamam a API sem subir o Flutter. A sessão é gravada
// pela ponte com o Flutter (canal prestare/card_ao_vivo, definirSessao).
//
// Só Foundation e Security: a extensão compila com
// APPLICATION_EXTENSION_API_ONLY (nada de UIApplication aqui).

import Foundation
import Security

// MARK: - Sessão (keychain)

enum CardSessao {
  private static let servico = "br.com.clickprestare.card"
  private static let conta = "sessao"

  struct Dados: Codable {
    let token: String
    let baseUrl: String
  }

  /// Acessível depois do 1º desbloqueio desde o boot: o NEGAR funciona com a
  /// tela bloqueada. Só neste aparelho (não vai para backup/iCloud).
  static func salvar(token: String, baseUrl: String) {
    guard let valor = try? JSONEncoder().encode(Dados(token: token, baseUrl: baseUrl)) else { return }
    apagar()
    let item: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: servico,
      kSecAttrAccount as String: conta,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
      kSecValueData as String: valor,
    ]
    SecItemAdd(item as CFDictionary, nil)
  }

  static func ler() -> Dados? {
    let consulta: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: servico,
      kSecAttrAccount as String: conta,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var resultado: AnyObject?
    guard SecItemCopyMatching(consulta as CFDictionary, &resultado) == errSecSuccess,
          let dados = resultado as? Data
    else { return nil }
    return try? JSONDecoder().decode(Dados.self, from: dados)
  }

  static func apagar() {
    let consulta: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: servico,
      kSecAttrAccount as String: conta,
    ]
    SecItemDelete(consulta as CFDictionary)
  }
}

// MARK: - API

enum CardApi {
  enum Erro: Error {
    case semSessao
    case http(Int, String?)
  }

  /// POST na API do Prestare com a sessão do app. Devolve o status HTTP.
  @discardableResult
  static func post(_ caminho: String, corpo: [String: Any]) async throws -> Int {
    try await enviar("POST", caminho, corpo: corpo)
  }

  /// Chamada à API do Prestare com a sessão do app. Devolve o status HTTP;
  /// resposta fora de 2xx vira Erro.http com o `message` do corpo.
  @discardableResult
  static func enviar(_ metodo: String, _ caminho: String, corpo: [String: Any]) async throws -> Int {
    let (status, json) = try await chamar(metodo, caminho, corpo: corpo)
    guard (200..<300).contains(status) else {
      throw Erro.http(status, json?["message"] as? String)
    }
    return status
  }

  /// Como `enviar`, mas devolve o status e o corpo JSON de qualquer resposta
  /// (o alarme de plantão lê o `ciente_nome` do 409). Só lança sem sessão,
  /// sem rede ou com corpo que não vira JSON na ida.
  static func chamar(_ metodo: String, _ caminho: String, corpo: [String: Any]) async throws -> (status: Int, json: [String: Any]?) {
    guard let sessao = CardSessao.ler(), let url = URL(string: sessao.baseUrl + caminho) else {
      throw Erro.semSessao
    }
    var req = URLRequest(url: url, timeoutInterval: 15)
    req.httpMethod = metodo
    // Mesmo formato do app Flutter: o token vai cru no Authorization.
    req.setValue(sessao.token, forHTTPHeaderField: "Authorization")
    req.setValue("application/json", forHTTPHeaderField: "Content-Type")
    req.httpBody = try JSONSerialization.data(withJSONObject: corpo)
    let (dados, resposta) = try await URLSession.shared.data(for: req)
    let status = (resposta as? HTTPURLResponse)?.statusCode ?? 0
    let json = (try? JSONSerialization.jsonObject(with: dados)) as? [String: Any]
    return (status, json)
  }
}
