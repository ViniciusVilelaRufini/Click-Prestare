// Relatório markdown de uma execução do visitante sintético. Documento mascarado em todo lugar:
// só os 3 primeiros e os 2 últimos dígitos visíveis (cenario.js, mascarar*).
import { mascararArgs, mascararDocumento, mascararTexto } from './cenario.js';

const celula = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const json = (v) => (v === undefined ? '' : JSON.stringify(mascararArgs(v)));
const usd = (v) => (v == null ? 'sem preço' : `US$ ${v.toFixed(4)}`);

function custoTotal(r) {
  return (r.custo.nova_usd ?? 0) + (r.custo.polly_usd ?? 0);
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
    out.push('');

    out.push('### Expectativas', '');
    if (!r.expectativas.length) out.push('(nenhuma)');
    for (const e of r.expectativas) {
      const marca = e.ok ? 'ok' : e.opcional ? 'falhou (opcional)' : '**FALHOU**';
      out.push(`- [${marca}] ${celula(mascararTexto(e.descricao))}${e.detalhe ? ` — ${celula(e.detalhe)}` : ''}`);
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
        out.push(`- ${f.t_s} s — ${celula(mascararTexto(f.texto))} _(${celula(extra)})_`);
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
