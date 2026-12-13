// Card ao vivo — Live Activity (tela de bloqueio e Ilha Dinâmica) da portaria
// remota e do delivery. Visual aprovado: docs/superpowers/specs/2026-11-13-card-ao-vivo-portaria-remota/,
// a prévia de 13/11 (iniciais, rótulo sob o número, barra de tempo e AUTORIZAR
// em amarelo, tema claro) e a prévia do delivery (card-preview/delivery.html).
//
// O conteúdo vem inteiro do servidor (push-to-start / update / end); o layout
// sai do atributo `origem` ("delivery" ou o pedido de visitante). Os botões só
// existem na fase "aguardando". A tela de bloqueio segue o tema escolhido no
// app (atributo `tema`); a Ilha Dinâmica é sempre preta.

import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct CardPortariaBundle: WidgetBundle {
  var body: some Widget {
    CardPortariaLiveActivity()
  }
}

/// Toque no card: abre a tela do pedido no app (lib/services/card_ao_vivo/link_card.dart).
/// Aguardando → Pendentes (autorizar/negar); se o pedido já saiu de lá
/// (respondido em outro aparelho), o app abre o visitante. Depois da resposta
/// → o visitante (detalhe) ou, em ENTROU, o evento da entrada. Delivery → a
/// tela do delivery em qualquer fase.
private let urlDelivery = URL(string: "clickprestare://delivery")

private func urlDoCard(_ a: CardPortariaAttributes, _ e: CardPortariaAttributes.ContentState) -> URL? {
  if a.ehDelivery { return urlDelivery }
  var c = URLComponents()
  c.scheme = "clickprestare"
  // Pedido do portão: a tela do pedido em qualquer fase (pendente responde; respondido mostra o resultado).
  if a.ehPortao {
    c.host = "portao"
    c.queryItems = [URLQueryItem(name: "id", value: a.idPedido)]
    return c.url ?? URL(string: "clickprestare://portao")
  }
  if e.fase == "aguardando" {
    c.host = "solicitacoes"
    c.queryItems = [URLQueryItem(name: "id", value: a.idPedido)]
  } else {
    c.host = "visitante"
    c.queryItems = [
      URLQueryItem(name: "id", value: a.idPedido),
      URLQueryItem(name: "origem", value: a.origem),
      URLQueryItem(name: "fase", value: e.fase),
    ]
  }
  return c.url ?? URL(string: "clickprestare://solicitacoes")
}

/// Delivery tem 2 h de vida (DELIVERY_MAX_SEG no servidor): o número à
/// direita conta PARA CIMA desde a chegada do entregador.
private let deliveryMaxSeg: TimeInterval = 7200

extension CardPortariaAttributes {
  var ehDelivery: Bool { origem == "delivery" }
  /// Pedido do portão (portaria virtual com IA / central): autorizado abre o portão uma vez.
  var ehPortao: Bool { origem == "portao" }
}

struct CardPortariaLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: CardPortariaAttributes.self) { context in
      let estado = estadoVisivel(context.state, vencido: context.isStale, delivery: context.attributes.ehDelivery)
      CardTelaBloqueio(attributes: context.attributes, estado: estado)
        .widgetURL(urlDoCard(context.attributes, estado))
    } dynamicIsland: { context in
      let delivery = context.attributes.ehDelivery
      let estado = estadoVisivel(context.state, vencido: context.isStale, delivery: delivery)
      // A ilha expandida tem teto de altura (~160 pt no total): pessoa nas
      // regiões de cima (foto | nome | número) para sobrar espaço embaixo
      // para a barra e os botões.
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          AvatarPessoa(nome: estado.nome, foto: context.attributes.foto ?? estado.foto, tamanho: 36)
            .padding(.leading, 4)
            .environment(\.paleta, .ilha)
        }
        DynamicIslandExpandedRegion(.trailing) {
          NumeroDireita(estado: estado, delivery: delivery, portao: context.attributes.ehPortao, tamanho: 24, comRotulo: false)
            .padding(.trailing, 4)
            .environment(\.paleta, .ilha)
        }
        DynamicIslandExpandedRegion(.center) {
          IlhaNome(estado: estado)
            .environment(\.paleta, .ilha)
        }
        DynamicIslandExpandedRegion(.bottom) {
          IlhaExpandida(attributes: context.attributes, estado: estado)
            .environment(\.paleta, .ilha)
        }
      } compactLeading: {
        LogoPrestare(tamanho: 18)
          .environment(\.paleta, .ilha)
      } compactTrailing: {
        CompactoDireita(estado: estado, delivery: delivery)
          .environment(\.paleta, .ilha)
      } minimal: {
        LogoPrestare(tamanho: 16)
          .environment(\.paleta, .ilha)
      }
      .widgetURL(urlDoCard(context.attributes, estado))
      .keylineTint(Paleta.ilha.marca)
    }
  }
}

/// Card AGUARDANDO da portaria que passou do prazo (o iOS marca como "stale"
/// pelo stale-date do push) aparece como EXPIRADO mesmo se o push do servidor
/// não chegar — app fechado à força, sem rede. O delivery não tem prazo.
func estadoVisivel(_ e: CardPortariaAttributes.ContentState, vencido: Bool, delivery: Bool) -> CardPortariaAttributes.ContentState {
  guard vencido, !delivery, e.fase == "aguardando" else { return e }
  var s = e
  s.fase = "expirado"
  return s
}

/// "Visitante · Bloco A · Apto 106" / "Carlos · iFood · Bloco A · Apto 106".
func linhaPessoa(_ e: CardPortariaAttributes.ContentState) -> String {
  e.unidade.isEmpty ? e.tipo : "\(e.tipo) · \(e.unidade)"
}

/// Tempo desde a chegada do entregador, contando para cima.
struct TempoNaPortaria: View {
  let estado: CardPortariaAttributes.ContentState
  let tamanho: CGFloat
  @Environment(\.paleta) private var p

  var body: some View {
    Text(timerInterval: estado.dataChegada...estado.dataChegada.addingTimeInterval(deliveryMaxSeg), countsDown: false)
      .font(Fonte.numero(tamanho))
      .monospacedDigit()
      .foregroundColor(p.ink)
      .multilineTextAlignment(.trailing)
      .frame(maxWidth: tamanho * 2.4, alignment: .trailing)
  }
}

/// Número grande à direita com o rótulo embaixo.
/// Portaria: contagem (aguardando), hora da resposta, da entrada, 0:00 (expirado).
/// Delivery: tempo na portaria (chegou/aguardando), hora da autorização, da
/// chegada (retirar), da entrega ou da recusa.
struct NumeroDireita: View {
  let estado: CardPortariaAttributes.ContentState
  var delivery = false
  var portao = false
  var tamanho: CGFloat = 36
  var comRotulo = true
  @Environment(\.paleta) private var p

  var body: some View {
    VStack(alignment: .trailing, spacing: 2) {
      numero
      if comRotulo, let r = rotulo {
        Rotulo(texto: r, tamanho: 9)
      }
    }
  }

  private var rotulo: String? {
    if delivery {
      switch estado.fase {
      case "chegou", "aguardando": return "Na portaria"
      case "autorizado": return "Autorizado"
      case "retirar": return "Aguardando você"
      case "entregue": return "Entregue"
      case "recusado": return "Recusado"
      default: return nil
      }
    }
    switch estado.fase {
    case "aguardando": return "Para responder"
    case "liberado": return portao ? "Portão aberto" : "Autorizado"
    case "entrou": return "Entrou"
    case "negado": return "Negado"
    case "expirado": return "Sem resposta"
    default: return nil
    }
  }

  private func hora(_ data: Date?) -> some View {
    Text(horaCurta(data))
      .font(Fonte.numero(tamanho))
      .foregroundColor(p.ink)
  }

  @ViewBuilder private var numero: some View {
    if delivery {
      switch estado.fase {
      case "chegou", "aguardando": TempoNaPortaria(estado: estado, tamanho: tamanho)
      case "autorizado", "recusado": hora(estado.dataResposta)
      case "retirar": hora(estado.dataChegada)
      case "entregue": hora(estado.dataEntrada)
      default: EmptyView()
      }
    } else {
      switch estado.fase {
      case "aguardando":
        Text(timerInterval: estado.dataChegada...max(estado.dataChegada, estado.dataExpira), countsDown: true)
          .font(Fonte.numero(tamanho))
          .monospacedDigit()
          .foregroundColor(p.ink)
          .multilineTextAlignment(.trailing)
          .frame(maxWidth: tamanho * 2.4, alignment: .trailing)
      case "liberado", "negado": hora(estado.dataResposta)
      case "entrou": hora(estado.dataEntrada)
      case "expirado":
        Text("0:00")
          .font(Fonte.numero(tamanho))
          .foregroundColor(p.inkSubtle)
      default:
        EmptyView()
      }
    }
  }
}

/// Ilha compacta, à direita: a contagem (ou o tempo na portaria) ou a fase.
struct CompactoDireita: View {
  let estado: CardPortariaAttributes.ContentState
  var delivery = false
  @Environment(\.paleta) private var p

  var body: some View {
    if delivery && (estado.fase == "chegou" || estado.fase == "aguardando") {
      TempoNaPortaria(estado: estado, tamanho: 17)
        .frame(maxWidth: 44)
    } else if !delivery && estado.fase == "aguardando" {
      Text(timerInterval: estado.dataChegada...max(estado.dataChegada, estado.dataExpira), countsDown: true)
        .font(Fonte.numero(17))
        .monospacedDigit()
        .foregroundColor(p.ink)
        .frame(maxWidth: 44)
    } else {
      HStack(spacing: 4) {
        Ponto(cor: InfoFase(estado.fase, p).cor)
        Rotulo(texto: InfoFase(estado.fase, p).rotulo, cor: p.ink, tamanho: 10)
      }
    }
  }
}

/// Botões da fase "aguardando". Delivery pedido no QR do portão
/// (`estado.portao`): VOU BUSCAR no lugar de RECUSAR (recusar fica na tela do
/// app) e LIBERAR ENTRADA no de AUTORIZAR, com as mesmas medidas e cores.
struct Botoes: View {
  let attributes: CardPortariaAttributes
  let estado: CardPortariaAttributes.ContentState

  var body: some View {
    let portao = attributes.ehDelivery && estado.noPortao
    HStack(spacing: 8) {
      if portao {
        Button(intent: VouBuscarCardIntent(idCartao: attributes.idCartao, idPedido: attributes.idPedido, origem: attributes.origem)) {
          BotaoCard(titulo: "Vou buscar", simbolo: "figure.walk", solido: false)
        }
        .buttonStyle(.plain)
      } else {
        Button(intent: NegarCardIntent(idCartao: attributes.idCartao, idPedido: attributes.idPedido, origem: attributes.origem)) {
          BotaoCard(titulo: attributes.ehDelivery ? "Recusar" : "Negar", simbolo: "xmark", solido: false)
        }
        .buttonStyle(.plain)
      }
      Button(intent: AutorizarCardIntent(idCartao: attributes.idCartao, idPedido: attributes.idPedido, origem: attributes.origem)) {
        BotaoCard(titulo: portao ? "Liberar entrada" : "Autorizar", simbolo: "checkmark", solido: true)
      }
      .buttonStyle(.plain)
    }
  }
}

/// Nome e "Visitante · Bloco A · Apto 106".
struct NomeEUnidade: View {
  let estado: CardPortariaAttributes.ContentState
  var tamanhoNome: CGFloat = 16
  var tamanhoLinha: CGFloat = 13
  @Environment(\.paleta) private var p

  var body: some View {
    VStack(alignment: .leading, spacing: 1) {
      Text(estado.nome)
        .font(Fonte.nome(tamanhoNome))
        .foregroundColor(p.ink)
        .lineLimit(1)
      Text(linhaPessoa(estado))
        .font(Fonte.texto(tamanhoLinha))
        .foregroundColor(p.inkMuted)
        .lineLimit(1)
        .minimumScaleFactor(0.85)
    }
  }
}

/// Tela de bloqueio na paleta do tema do app.
struct CardTelaBloqueio: View {
  let attributes: CardPortariaAttributes
  let estado: CardPortariaAttributes.ContentState
  @Environment(\.colorScheme) private var esquema

  var body: some View {
    let p = Paleta.para(tema: attributes.tema, esquema: esquema)
    TelaBloqueio(attributes: attributes, estado: estado)
      .environment(\.paleta, p)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
      // Fundo desenhado aqui (e não só pelo tint), para o tema do app valer
      // mesmo quando o aparelho está no tema oposto.
      .background(p.superficie)
      .activityBackgroundTint(p.superficie)
      .activitySystemActionForegroundColor(p.ink)
  }
}

/// Tela de bloqueio (e banner em iPhones sem Ilha Dinâmica).
///
/// Topo no padrão dos Últimos eventos do console: foto em degradê encostada na
/// borda esquerda e degradê na cor da fase; o texto começa sobre a parte
/// apagada da foto.
///
/// O iOS dá no máximo ~160 pt de altura à Live Activity e CORTA o que passar
/// (o 1.2.43 perdeu o topo e os botões). Orçamento da fase mais alta
/// (aguardando da portaria): topo 12 + cabeçalho 18 + 10 + pessoa 42 + 10,
/// barra 4 + 10 + botões 36 + 12 = 154 pt. As fases com etapas (topo 92 +
/// divisor 1 + 8 + 20 + 6 + 16 + 12 = 155 pt) também cabem. Mexeu em tamanho
/// ou espaço, refaça a conta.
struct TelaBloqueio: View {
  let attributes: CardPortariaAttributes
  let estado: CardPortariaAttributes.ContentState
  @Environment(\.paleta) private var p

  var body: some View {
    let delivery = attributes.ehDelivery
    let tom = InfoFase(estado.fase, p).cor
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 10) {
        HStack(spacing: 8) {
          LogoPrestare(tamanho: 18)
          Rotulo(texto: delivery ? "Delivery" : (attributes.ehPortao ? "Portaria virtual" : "Portaria remota"), tamanho: 11)
          Spacer(minLength: 8)
          TagFase(fase: estado.fase)
        }
        .frame(height: 18)

        HStack(alignment: .center, spacing: 8) {
          NomeEUnidade(estado: estado)
          Spacer(minLength: 0)
          NumeroDireita(estado: estado, delivery: delivery, portao: attributes.ehPortao, tamanho: 30)
        }
        .frame(minHeight: 42)
      }
      .padding(.leading, recuoTextoCard)
      .padding(.trailing, 16)
      .padding(.top, 12)
      .padding(.bottom, 10)
      .frame(maxWidth: .infinity, alignment: .leading)
      .background(alignment: .leading) {
        ZStack(alignment: .leading) {
          TintoFase(tom: tom)
          FotoDegrade(nome: estado.nome, foto: attributes.foto ?? estado.foto, tom: tom)
            .aspectRatio(1, contentMode: .fit)
        }
      }

      VStack(alignment: .leading, spacing: 0) {
        if let etapas = etapasDoCard(fase: estado.fase, delivery: delivery, portao: attributes.ehPortao) {
          Rectangle().fill(p.divisor).frame(height: 1).padding(.horizontal, -16).padding(.bottom, 8)
          Etapas(nomes: etapas.nomes, feitas: etapas.feitas)
          LinhaStatus(estado: estado, delivery: delivery, portao: attributes.ehPortao).padding(.top, 6)
        } else if estado.fase == "aguardando" {
          // A barra encosta na base do topo, como o filete das linhas do console.
          if !delivery {
            BarraTempo(estado: estado)
          }
          Botoes(attributes: attributes, estado: estado).padding(.top, 10)
        } else {
          Rectangle().fill(p.divisor).frame(height: 1).padding(.horizontal, -16).padding(.bottom, 8)
          LinhaStatus(estado: estado, delivery: delivery, portao: attributes.ehPortao)
        }
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 12)
    }
  }
}

/// Ilha Dinâmica expandida, centro: nome e unidade.
struct IlhaNome: View {
  let estado: CardPortariaAttributes.ContentState

  var body: some View {
    NomeEUnidade(estado: estado, tamanhoNome: 15, tamanhoLinha: 12)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// Ilha Dinâmica expandida, parte de baixo: barra e botões (ou a fase).
struct IlhaExpandida: View {
  let attributes: CardPortariaAttributes
  let estado: CardPortariaAttributes.ContentState
  @Environment(\.paleta) private var p

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if estado.fase == "aguardando" {
        if !attributes.ehDelivery {
          BarraTempo(estado: estado)
        }
        Botoes(attributes: attributes, estado: estado)
      } else {
        HStack(spacing: 6) {
          Ponto(cor: InfoFase(estado.fase, p).cor)
          Rotulo(texto: InfoFase(estado.fase, p).rotulo, tamanho: 10)
        }
        LinhaStatus(estado: estado, delivery: attributes.ehDelivery, portao: attributes.ehPortao)
      }
    }
    .padding(.horizontal, 4)
    .padding(.bottom, 4)
  }
}
