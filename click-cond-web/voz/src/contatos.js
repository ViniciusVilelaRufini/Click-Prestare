// Vigia dos contatos SIP (C23, 12/12). A senha da conta fac<id>/mon<id> vale de qualquer IP: quem a
// tiver (ex-instalador, quem leu a configuração do aparelho na rede do condomínio) registra de casa e,
// com remove_existing, tira o registro do aparelho real — as ligações "para o portão" passam a tocar
// nele. Prender a conta a um IP quebraria o condomínio com IP dinâmico, então aqui só se percebe: o
// Asterisk avisa cada contato criado/removido/alcançável (ContactStatusChange, com o URI já reescrito
// para o IP de origem pelo rewrite_contact) e uma conta que passa a registrar de outro IP vira "troca",
// que vai à API junto dos registros (auditoria do condomínio). Nada é bloqueado.

// Contas reais: fac1 (o pjsip gerado usa fac<id>, sem hífen). Exigir o hífen descartava o facial e ele
// nunca aparecia como registrado no console (bancada 30/11). A API aceita os dois (fac-?).
const CONTA = /^(fac|mon)-?\d{1,10}$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6 = /^[0-9a-f:]{2,39}$/i;

/** IP do URI de um contato ("sip:fac1@200.1.2.3:5062;transport=udp" → "200.1.2.3"); nome/lixo = null. */
export function ipDoContato(uri) {
  const m = /@(\[[^\]]+\]|[^:;>\s]+)/.exec(String(uri ?? ''));
  if (!m) return null;
  const host = m[1].replace(/^\[|\]$/g, '');
  return IPV4.test(host) || (host.includes(':') && IPV6.test(host)) ? host : null;
}

/**
 * `contato({ conta, uri, estado })` a cada evento; `tirarTrocas()` devolve (e esvazia) as trocas desde a
 * última leitura; `devolver(trocas)` põe de volta as que não chegaram à API. O primeiro IP visto de uma
 * conta (o serviço acabou de subir) só é aprendido. A fila guarda as `maxTrocas` mais recentes.
 */
export function criarVigiaContatos({ log = console, maxTrocas = 50 } = {}) {
  const ultimoIp = new Map(); // conta → IP do último contato visto (inclusive o removido)
  let trocas = [];

  const guardar = (lista) => {
    trocas = [...trocas, ...lista].slice(-maxTrocas);
  };

  return {
    contato({ conta, uri, estado } = {}) {
      if (!CONTA.test(String(conta ?? ''))) return;
      const ip = ipDoContato(uri);
      if (!ip) return;
      const antes = ultimoIp.get(conta);
      ultimoIp.set(conta, ip);
      // Removido só ensina o IP (é o contato antigo saindo); a troca aparece no contato que entra.
      if (!antes || antes === ip || estado === 'Removed') return;
      log.warn(`[contatos] ${conta} passou a registrar de ${ip} (antes ${antes}); se o condomínio não trocou de internet, confira quem tem a senha`);
      guardar([{ conta, de: antes, para: ip }]);
    },
    tirarTrocas() {
      const lidas = trocas;
      trocas = [];
      return lidas;
    },
    devolver(lista) {
      if (Array.isArray(lista) && lista.length) trocas = [...lista, ...trocas].slice(-maxTrocas);
    },
  };
}

/**
 * A cada minuto (index.js): diz à API quais contas estão registradas e manda junto as trocas de IP
 * vistas desde a última vez. Falhou o envio, as trocas voltam para a próxima.
 */
export function criarInformeRegistros({ ari, api, vigia, conectada, log = console }) {
  return async function informarRegistros() {
    if (!conectada()) return;
    let trocas = [];
    try {
      const contas = (await ari.endpointsPjsip())
        .filter((e) => CONTA.test(e.conta))
        .map((e) => ({ conta: e.conta, registrado: e.estado === 'online' }));
      trocas = vigia.tirarTrocas();
      await api.registros(contas, trocas);
    } catch (e) {
      vigia.devolver(trocas);
      log.warn(`[registros] não informei a API: ${e.message}`);
    }
  };
}
