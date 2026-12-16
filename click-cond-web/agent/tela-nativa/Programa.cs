// prestare-tela.exe — ajudante nativo da tela inteira do PC (forma B do acesso remoto da Prestare).
//
//   prestare-tela.exe --lancador   tarefa de logon: mantém o click-agent-tela.exe --tela escondido nesta sessão
//   prestare-tela.exe --captura    faixa + captura + entrada, falando com o Node por stdin/stdout (Protocolo.cs)
//   prestare-tela.exe --autoteste  uma captura em memória e uma linha JSON; sai com 0
//
// Invariante: sem faixa, sem captura. PodeCapturar só vira true no Shown da faixa e volta a false no Encerrar
// (botão ou Ctrl+Shift+F12), no fechamento, no {"sair":true} e quando a faixa fica invisível, minimizada ou
// transparente (conferido a cada 1 s, quando ela também volta ao topo e ao centro do monitor principal). Fim do
// stdin (o Node morreu) encerra o processo. Os ganchos da entrada local (LocalPrimeiro.cs)
// ficam no thread da UI, servidos pelo laço de mensagens do Application.Run.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace PrestareTela
{
    internal static class Programa
    {
        private static volatile bool podeCapturar;
        private static Faixa faixa;
        private static Captura captura;
        private static readonly object travaCaptura = new object();
        private static readonly AutoResetEvent pedido = new AutoResetEvent(false);
        private static volatile bool pedidoPendente;
        private static volatile bool pedidoCompleto;
        private static System.Threading.Timer relogioCursor;
        private static int tiques;
        private static int noTique;
        private static IntPtr hwndFaixa = IntPtr.Zero;
        private static int larguraFaixa;
        private static int alturaFaixa;
        /// <summary>Abaixo disso (de 255) a faixa conta como escondida. A nossa nunca é WS_EX_LAYERED: quem pôs
        /// foi outro programa.</summary>
        private const byte ALFA_MINIMO = 64;
        private static int avisouInvisivel;

        public static bool PodeCapturar { get { return podeCapturar; } }

        public static bool Bloqueada { get { return captura != null && captura.Bloqueada; } }

        public static void LiberarCaptura()
        {
            podeCapturar = true;
        }

        public static void PararCaptura()
        {
            podeCapturar = false;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            Win.SetProcessDPIAware();
            string modo = args.Length > 0 ? args[0] : "";
            if (modo == "--lancador") return Lancador.Rodar();
            if (modo == "--autoteste") return Captura.Autoteste();
            if (modo == "--captura") return Capturar();
            return 2;
        }

        private static int Capturar()
        {
            Protocolo.Iniciar();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            captura = new Captura();
            faixa = new Faixa();
            faixa.HandleCreated += delegate
            {
                // o tique (outro thread) só lê o HWND e o tamanho guardados aqui, nunca as propriedades do Form
                larguraFaixa = faixa.Width;
                alturaFaixa = faixa.Height;
                hwndFaixa = faixa.Handle;
                Thread leitor = new Thread(LerEntrada);
                leitor.IsBackground = true;
                leitor.Start();
            };
            Thread capturador = new Thread(LacoDeCaptura);
            capturador.IsBackground = true;
            capturador.Start();
            relogioCursor = new System.Threading.Timer(TiqueDoCursor, null, 200, 200);
            LocalPrimeiro.Ligar();
            try
            {
                Application.Run(faixa);
            }
            finally
            {
                LocalPrimeiro.Desligar();
            }
            return 0;
        }

        // ------------------------------------------------------------ stdin

        private static void LerEntrada()
        {
            JavaScriptSerializer js = Protocolo.NovoJson();
            try
            {
                using (StreamReader r = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false)))
                {
                    string linha;
                    while ((linha = r.ReadLine()) != null)
                    {
                        if (linha.Length == 0 || linha.Length > 64 * 1024) continue;
                        Dictionary<string, object> m;
                        try
                        {
                            m = js.DeserializeObject(linha) as Dictionary<string, object>;
                        }
                        catch (Exception)
                        {
                            continue;
                        }
                        if (m != null) Tratar(m);
                    }
                }
            }
            catch (Exception)
            {
                // stdin quebrado = Node morreu
            }
            Sair();
        }

        private static void Tratar(Dictionary<string, object> m)
        {
            if (Protocolo.Verdade(Protocolo.Campo(m, "sair")))
            {
                Sair();
                return;
            }
            Dictionary<string, object> f = Protocolo.Objeto(Protocolo.Campo(m, "faixa"));
            if (f != null)
            {
                string operadora = Protocolo.Texto(Protocolo.Campo(f, "operadora"));
                bool controle = Protocolo.Verdade(Protocolo.Campo(f, "controle"));
                bool conectando = Protocolo.Verdade(Protocolo.Campo(f, "conectando"));
                NaFaixa(delegate { faixa.Atualizar(operadora, controle, conectando); });
            }
            Dictionary<string, object> q = Protocolo.Objeto(Protocolo.Campo(m, "quadro"));
            if (q != null)
            {
                if (Protocolo.Verdade(Protocolo.Campo(q, "completo"))) pedidoCompleto = true;
                pedidoPendente = true;
                pedido.Set();
            }
            Dictionary<string, object> e = Protocolo.Objeto(Protocolo.Campo(m, "entrada"));
            if (e != null)
            {
                try { Entrada.Executar(e); }
                catch (Exception ex) { Protocolo.Erro("falha na entrada: " + ex.Message); }
            }
            Dictionary<string, object> d = Protocolo.Objeto(Protocolo.Campo(m, "destacar"));
            if (d != null)
            {
                double? x = Protocolo.Fracao(Protocolo.Campo(d, "x"));
                double? y = Protocolo.Fracao(Protocolo.Campo(d, "y"));
                if (x.HasValue && y.HasValue && podeCapturar)
                {
                    double fx = x.Value, fy = y.Value;
                    NaFaixa(delegate { faixa.Destacar(fx, fy); });
                }
            }
        }

        private static void NaFaixa(MethodInvoker acao)
        {
            try
            {
                if (faixa != null && faixa.IsHandleCreated && !faixa.IsDisposed) faixa.BeginInvoke(acao);
            }
            catch (Exception) { }
        }

        private static void Sair()
        {
            podeCapturar = false;
            Environment.Exit(0);
        }

        // ------------------------------------------------------------ captura e cursor

        private static void LacoDeCaptura()
        {
            while (true)
            {
                pedido.WaitOne();
                while (pedidoPendente)
                {
                    pedidoPendente = false;
                    bool completo = pedidoCompleto;
                    pedidoCompleto = false;
                    lock (travaCaptura)
                    {
                        try { captura.Quadro(completo); }
                        catch (Exception ex) { Protocolo.Erro("falha na captura: " + ex.Message); }
                    }
                }
            }
        }

        /// <summary>Invisível, minimizada ou WS_EX_LAYERED com alfa baixo (ou ilegível): o porteiro não vê a faixa.</summary>
        private static bool FaixaEscondida(IntPtr h)
        {
            if (!Win.IsWindowVisible(h) || Win.IsIconic(h)) return true;
            int ex = Win.GetWindowLong(h, Win.GWL_EXSTYLE);
            if ((ex & Win.WS_EX_LAYERED) == 0) return false;
            uint chave, flags;
            byte alfa;
            if (!Win.GetLayeredWindowAttributes(h, out chave, out alfa, out flags)) return true;
            return (flags & Win.LWA_ALPHA) != 0 && alfa < ALFA_MINIMO;
        }

        private static void TiqueDoCursor(object _)
        {
            if (!podeCapturar) return;
            // O Timer do .NET pode sobrepor tiques lentos: um por vez.
            if (Interlocked.CompareExchange(ref noTique, 1, 0) != 0) return;
            try
            {
                // A cada 1 s confere a área de trabalho também fora dos pedidos de quadro.
                if (++tiques % 5 == 0)
                {
                    // Faixa escondida, minimizada ou transparente (por outro programa, por exemplo): sem faixa,
                    // sem captura nem entrada. Visível, volta ao topo e ao centro do monitor principal.
                    IntPtr h = hwndFaixa;
                    if (h != IntPtr.Zero && FaixaEscondida(h))
                    {
                        PararCaptura();
                        if (Interlocked.Exchange(ref avisouInvisivel, 1) == 0) Protocolo.Evento("encerrar");
                        return;
                    }
                    if (h != IntPtr.Zero) Faixa.Recolocar(h, larguraFaixa, alturaFaixa, Win.SWP_ASYNCWINDOWPOS);
                    bool normal = Win.AreaNormal();
                    lock (travaCaptura) captura.MarcarBloqueio(!normal);
                }
                if (!Bloqueada) captura.Cursor();
            }
            catch (Exception) { }
            finally
            {
                Interlocked.Exchange(ref noTique, 0);
            }
        }
    }
}
