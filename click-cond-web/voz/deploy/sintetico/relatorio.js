// Relatório markdown de uma execução do visitante sintético. Documento mascarado em todo lugar:
// só os 3 primeiros e os 2 últimos dígitos visíveis (cenario.js, mascarar*).
import { mascararArgs, mascararDocumento, mascararTexto } from './cenario.js';

const celula = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const json = (v) => (v === undefined ? '' : JSON.stringify(mascararArgs(v)));
const usd = (v) => (v == null ? 'sem preço' : `US$ ${v.toFixed(4)}`);

function custoTotal(r) {
  return (r.custo.nova_usd ?? 0) + (r.custo.polly_usd ?? 0);
}

const pct = (n, total) => (total ? `${Math.round((100 * n) / total)}%` : '-');
const media = (v) => (v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null);

/** Caminho do facial: uma linha por arquivo de cenário (as repetições juntas). */
function tabelaCaminho(resultados) {
  const grupos = new Map();
  for (const r of resultados) {
    if (!r.caminho) continue;
    const k = r.cenario.arquivo ?? r.cenario.nome;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  }
  if (!grupos.size) return [];
  const out = ['## Caminho do facial (por cenário)', ''];
  out.push('Nome: o 1º `nome_gravado` do cenário. Corte: voz do começo apagada pelo meio-duplex nas falas com reação rápida.', '');
  out.push('| Cenário | Rodadas | Janela | Nome exato | 1º nome intacto | Decapitado | API aceita | Falas rápidas cortadas | Corte médio | Reações atrasadas | Tsil p50 | Eco no motor | Interrupções |');
  out.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const [arquivo, rs] of grupos) {
    const nomes = rs.map((r) => r.expectativas.find((e) => e.dados && 'decapitado' in e.dados)?.dados).filter(Boolean);
    const conta = (k) => nomes.filter((d) => d[k]).length;
    const rapidas = rs.flatMap((r) => r.falas.filter((f) => f.rapida && Number.isFinite(f.corte_inicio_ms)));
    const cortadas = rapidas.filter((f) => f.corte_inicio_ms > 0);
    const tsil = rs.map((r) => r.tsil_ms?.p50).filter(Number.isFinite);
    const janelas = [...new Set(rs.map((r) => r.caminho.meio_duplex_ms))].join('/');
    const interrupcoes = rs.reduce((s, r) => s + (r.interrupcoes_ia ?? 0), 0);
    const atrasadas = rapidas.filter((f) => f.reacao_atrasada).length;
    const eco = rs.reduce((s, r) => s + (r.eco_no_motor?.passou_ms ?? 0), 0);
    out.push(`| ${celula(arquivo)} | ${rs.length} | ${janelas} ms | ${pct(conta('exato'), nomes.length)} | ${pct(conta('primeiro_ok'), nomes.length)} | ${pct(conta('decapitado'), nomes.length)} | ${pct(conta('api_aceita'), nomes.length)} | ${cortadas.length} de ${rapidas.length} | ${media(rapidas.map((f) => f.corte_inicio_ms)) ?? '-'} ms | ${atrasadas} | ${tsil.length ? `${media(tsil)} ms` : '-'} | ${eco} ms | ${interrupcoes} |`);
  }
  out.push('');
  return out;
}

export function montarRelatorio(resultados, { titulo = 'Visitante sintético', quando = new Date(), modelo = '', vozIa = '' } = {}) {
  const passaram = resultados.filter((r) => r.passou).length;
  const total = resultados.reduce((s, r) => s + custoTotal(r), 0);
  const out = [];
  out.push(`# ${titulo}`, '');
  out.push(`- Execução: ${quando.toISOString()}`);
  if (modelo) out.push(`- Modelo: ${modelo}${vozIa ? ` (voz ${vozIa})` : ''}`);
  out.push(`- Resultado: **${passaram} de ${resultados.length} PASSARAM**`);
  out.push(`- Custo estimado: ${usd(total)} (Nova Sonic pelos tokens de src/ia/custo.js + Polly neural a US$ 16 por milhão de caracteres)`);
  out.push('');
  out.push('| # | Cenário | Status | Fim | Duração | Ferramentas | Custo |');
  out.push('|---|---|---|---|---|---|---|');
  resultados.forEach((r, i) => {
    const nomes = r.ferramentas.map((f) => f.nome).join(', ') || '-';
    out.push(`| ${i + 1} | ${celula(r.cenario.nome)} | ${r.passou ? 'PASSOU' : '**FALHOU**'} | ${celula(r.motivo_fim ?? r.fim_por)} | ${r.duracao_s} s | ${celula(nomes)} | ${usd(custoTotal(r))} |`);
  });
  out.push('');
  out.push(...tabelaCaminho(resultados));

  resultados.forEach((r, i) => {
    out.push(`## ${i + 1}. ${r.cenario.nome} — ${r.passou ? 'PASSOU' : 'FALHOU'}`, '');
    if (r.cenario.descricao) out.push(`${r.cenario.descricao}`, '');
    out.push(`- Arquivo: \`${r.cenario.arquivo}\``);
    out.push(`- Fim: ${r.fim_por}${r.motivo_fim ? ` (motivo_fim do agente: ${r.motivo_fim})` : ''}; ${r.duracao_s} s`);
    const m = r.relatorio?.metricas;
    if (m) out.push(`- Turnos: ${m.turnos}; latência p50/p90/max: ${m.latencia_ms?.p50 ?? '-'}/${m.latencia_ms?.p90 ?? '-'}/${m.latencia_ms?.max ?? '-'} ms`);
    if (r.relatorio?.resumo) out.push(`- Resumo da IA: ${celula(mascararTexto(r.relatorio.resumo))} (classificação: ${r.relatorio.classificacao ?? '-'})`);
    out.push(`- Custo: Nova ${usd(r.custo.nova_usd)} (tokens: fala ${r.uso.falaEntrada}/${r.uso.falaSaida}, texto ${r.uso.textoEntrada}/${r.uso.textoSaida}); Polly ${usd(r.custo.polly_usd)} (${r.custo.polly_caracteres} caracteres)`);
    if (r.erro) out.push(`- **Erro:** ${celula(r.erro)}`);
    if (r.caminho) {
      const c = r.caminho;
      out.push(`- Caminho do facial: meio-duplex ${c.meio_duplex_ms} ms; reação ${c.reacao_ms.join('–')} ms quando "${c.reacao_quando}"; descida ${c.atraso_descida_ms} ± ${c.jitter_ms} ms; subida ${c.atraso_subida_ms} ms; eco ${c.eco_db == null ? 'nenhum' : `${c.eco_db} dB`} (cauda ${c.eco_cauda_ms} ms)`);
      out.push(`- Tsil (silêncio no fim do áudio da IA): p50 ${r.tsil_ms?.p50 ?? '-'} ms, máx ${r.tsil_ms?.max ?? '-'} ms (${r.tsil_ms?.n ?? 0} rajadas); interrupções da IA (limpar): ${r.interrupcoes_ia ?? 0}`);
      if (r.eco) out.push(`- Meio-duplex (estatisticasEco): caudas ${r.eco.caudas}, cortes ${r.eco.cortes}, esperas ${r.eco.esperas ?? 0}, cortado ${r.eco.cortado_ms} ms (máx ${r.eco.max_corte_ms} ms), energia na cauda ${r.eco.energia_cauda_ms} ms, janela ${r.eco.cauda_ms} ms; resgate ${r.eco.resgate ?? '-'}: ${r.eco.resgates ?? '-'} (${r.eco.resgatado_ms ?? 0} ms, começo mais cedo ${r.eco.resgate_inicio_min_ms ?? '-'} ms), eco até ${r.eco.eco_fim_max_ms ?? '-'} ms (além da guarda: ${r.eco.eco_alem_guarda ?? 0}), caudas inválidas ${r.eco.caudas_invalidas ?? 0}, guarda ${r.eco.guarda_ms ?? '-'} ms`);
      if (r.eco_no_motor) out.push(`- Eco do facial no motor: passou ${r.eco_no_motor.passou_ms} ms (máx RMS ${r.eco_no_motor.max_rms ?? '-'}), zerado ${r.eco_no_motor.zerado_ms} ms${r.eco_no_motor.resgatado_ms ? `; **eco resgatado ${r.eco_no_motor.resgatado_ms} ms**` : ''}`);
      if (r.eco_na_transcricao?.length) out.push(`- **Eco na transcrição** (o visitante "disse" a fala da IA): ${r.eco_na_transcricao.map((x) => `${x.t_s} s "${celula(mascararTexto(x.ouvido))}"`).join('; ')}`);
      if (r.reacoes_atrasadas) out.push(`- **${r.reacoes_atrasadas} reação(ões) rápida(s) atrasada(s) pelo executor** (efetiva mais de 60 ms acima do alvo: o corte medido sai menor que o real)`);
      if (r.temporizador) out.push(`- Temporizador do microfone: p95 do atraso ${r.temporizador.p95_atraso_ms ?? '-'} ms${r.temporizador.suspeito ? ' — **SUSPEITO** (cadência distorcida: rode com menos --paralelo)' : ''}`);
    }
    out.push('');

    out.push('### Expectativas', '');
    if (!r.expectativas.length) out.push('(nenhuma)');
    for (const e of r.expectativas) {
      const marca = e.ok ? 'ok' : e.opcional ? 'falhou (opcional)' : '**FALHOU**';
      out.push(`- [${marca}] ${celula(mascararTexto(e.descricao))}${e.detalhe ? ` — ${celula(mascararTexto(e.detalhe))}` : ''}`);
    }
    out.push('');

    out.push('### Chamadas de ferramenta', '');
    if (!r.ferramentas.length) out.push('(nenhuma)');
    else {
      out.push('| t (s) | Ferramenta | Argumentos | Resultado |', '|---|---|---|---|');
      for (const f of r.ferramentas) out.push(`| ${f.t_s} | ${f.nome} | \`${celula(json(f.args))}\` | \`${celula(json(f.resultado))}\` |`);
    }
    out.push('');

    if (r.pedidos.length) {
      out.push('### Pedidos na API falsa', '');
      out.push('| Unidade | Nome | Documento | Tipo | Empresa | Rosto (pedido / facial) | Estado | Bloqueado | Cadastrado |', '|---|---|---|---|---|---|---|---|---|');
      for (const p of r.pedidos) {
        out.push(`| ${celula(p.unidade)} | ${celula(p.nome)} | ${celula(p.documento ? mascararDocumento(p.documento) : '')} | ${p.tipo} | ${celula(p.empresa ?? '')} | ${p.consentimento_rosto ? 'sim' : 'não'} / ${p.rosto ? 'sim' : 'não'} | ${p.estado} | ${p.bloqueado ? 'sim' : 'não'} | ${p.cadastrado ? 'sim' : 'não'} |`);
      }
      out.push('');
    }

    if (r.fotos?.length) out.push(`tirar_foto na API falsa: ${r.fotos.join(' → ')}`, '');

    out.push('### Falas do roteiro (o que o Polly falou)', '');
    if (!r.falas.length) out.push('(nenhuma)');
    for (const f of r.falas) {
      if (f.silencio_ms != null) out.push(`- ${f.t_s} s — (silêncio de ${f.silencio_ms} ms)`);
      else {
        const extra = [f.voz, f.taxa, f.reacao ? `reação a /${f.reacao}/` : null, f.sem_resposta_da_ia ? 'IA não tinha terminado/respondido' : null].filter(Boolean).join(', ');
        const facial = f.ouvido !== undefined
          ? ` → ouvido: "${celula(mascararTexto(f.ouvido))}" · corte ${f.corte_inicio_ms ?? '-'} ms (total ${f.cortado_ms ?? '-'} ms) · reação ${f.reacao_efetiva_ms ?? '-'} ms${f.rapida ? ` (rápida, alvo ${f.reacao_alvo_ms ?? '-'} ms${f.reacao_atrasada ? ', **ATRASADA**' : ''})` : ''}${f.sintese_espera_ms ? ` · esperou ${f.sintese_espera_ms} ms pelo Polly` : ''}`
          : '';
        out.push(`- ${f.t_s} s — ${celula(mascararTexto(f.texto))}${facial} _(${celula(extra)})_`);
      }
    }
    out.push('');

    out.push('### Transcrição (como o Nova Sonic ouviu e falou)', '');
    const tr = r.relatorio?.transcricao ?? [];
    if (!tr.length) out.push('(vazia)');
    for (const f of tr) out.push(`- ${f.t_s} s **${f.papel}**: ${celula(mascararTexto(f.texto))}`);
    out.push('');
  });
  return out.join('\n');
}
