/**
 * setInterval que não dorme com a aba escondida: o navegador segura os timers da página (até 1 por minuto), mas não os
 * de um worker. Sem worker, cai no timer comum. Devolve a função que para.
 */
export function relogioVigia(cb: () => void, ms: number): () => void {
  let worker: Worker | null = null;
  let comum: ReturnType<typeof setInterval> | null = null;
  let url = '';
  const usarComum = () => {
    worker?.terminate();
    worker = null;
    comum ??= setInterval(cb, ms);
  };
  if (typeof Worker === 'undefined' || typeof URL.createObjectURL !== 'function') usarComum();
  else {
    try {
      url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${Number(ms)})`], { type: 'text/javascript' }));
      worker = new Worker(url);
      let ultimo = -Infinity;
      // Página travada acumula mensagens: não roda todas de uma vez.
      worker.onmessage = () => {
        const agora = performance.now();
        if (agora - ultimo < ms / 2) return;
        ultimo = agora;
        cb();
      };
      worker.onerror = usarComum;
    } catch {
      usarComum();
    }
  }
  return () => {
    worker?.terminate();
    if (comum) clearInterval(comum);
    if (url) URL.revokeObjectURL(url);
    worker = comum = null;
  };
}
