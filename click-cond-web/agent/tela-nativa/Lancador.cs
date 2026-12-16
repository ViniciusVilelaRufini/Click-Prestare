// prestare-tela.exe --lancador — sobe pela tarefa "PrestareTela" (logon de qualquer usuário) e mantém o
// ajudante Node (click-agent-tela.exe --tela, ao lado) rodando escondido nesta sessão do Windows.
//
// - um lançador por sessão (mutex Local\);
// - religa 5 s depois de o ajudante sair; 5 quedas seguidas em menos de 30 s cada → espera 60 s;
// - código de saída 3 do ajudante = a Prestare desligou a tela inteira neste condomínio: o lançador sai
//   (até o próximo logon, quando a tarefa já não existe mais);
// - sai quando a sessão termina (logoff ou desligar).
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace PrestareTela
{
    internal static class Lancador
    {
        public const int CODIGO_REMOVIDO = 3;
        private const int ESPERA_MS = 5000;
        private const int ESPERA_LONGA_MS = 60000;
        private const int QUEDA_RAPIDA_MS = 30000;
        private const int QUEDAS_PARA_ESPERA_LONGA = 5;

        private static volatile bool saindo;
        private static Process filho;
        private static readonly ManualResetEvent acordar = new ManualResetEvent(false);

        public static int Rodar()
        {
            bool novo;
            Mutex mutex = new Mutex(true, "Local\\PrestareTelaLancador", out novo);
            if (!novo) return 0; // já há um lançador nesta sessão
            try
            {
                SystemEvents.SessionEnding += delegate { Sair(); };
                Thread laco = new Thread(Laco);
                laco.IsBackground = true;
                laco.Start();
                // Laço de mensagens (o SessionEnding precisa dele); o contexto vazio não mostra janela.
                Application.Run(new ApplicationContext());
                return 0;
            }
            finally
            {
                try { mutex.ReleaseMutex(); }
                catch (Exception) { }
            }
        }

        private static void Sair()
        {
            saindo = true;
            acordar.Set();
            try { Application.Exit(); }
            catch (Exception) { }
        }

        private static void Laco()
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            string exe = Path.Combine(dir, "click-agent-tela.exe");
            int quedasRapidas = 0;
            while (!saindo)
            {
                int espera = ESPERA_MS;
                DateTime inicio = DateTime.UtcNow;
                int codigo = -1;
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo(exe, "--tela");
                    psi.UseShellExecute = false;
                    psi.CreateNoWindow = true;
                    psi.WorkingDirectory = dir;
                    psi.EnvironmentVariables["NODE_USE_SYSTEM_CA"] = "1";
                    filho = Process.Start(psi);
                    filho.WaitForExit();
                    codigo = filho.ExitCode;
                }
                catch (Exception)
                {
                    // exe ausente (o agente ainda vai copiar) ou bloqueado: tenta de novo mais tarde
                }
                finally
                {
                    if (filho != null) filho.Dispose();
                    filho = null;
                }
                if (codigo == CODIGO_REMOVIDO)
                {
                    Sair();
                    return;
                }
                if ((DateTime.UtcNow - inicio).TotalMilliseconds < QUEDA_RAPIDA_MS) quedasRapidas++;
                else quedasRapidas = 0;
                if (quedasRapidas >= QUEDAS_PARA_ESPERA_LONGA)
                {
                    espera = ESPERA_LONGA_MS;
                    quedasRapidas = 0;
                }
                acordar.WaitOne(espera);
            }
        }
    }
}
