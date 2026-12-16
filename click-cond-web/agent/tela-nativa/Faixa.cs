// prestare-tela.exe — a faixa sempre por cima ("Suporte da Prestare (Ana) está vendo esta tela" + Encerrar)
// e o destaque (círculo pulsando 3 s que deixa o clique passar).
//
// A faixa é a primeira coisa do modo --captura: só no Shown dela a captura e a entrada são liberadas
// (Programa.PodeCapturar) e o "faixa_visivel" vai ao Node. Encerrar (botão ou Ctrl+Shift+F12, RegisterHotKey)
// desliga captura e entrada AQUI, antes de qualquer rede, arma a saída em 2 s num relógio fora do thread da UI
// e só então avisa o Node ("encerrar", escrito num thread do pool: o stdout cheio não trava a faixa). Fechar a
// faixa de qualquer jeito encerra o processo.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;

namespace PrestareTela
{
    internal sealed class Faixa : Form
    {
        private readonly Label texto;
        private readonly Button encerrar;
        private readonly Timer reafirmar;
        private readonly float escala;
        private string operadora = "";
        private bool controle;
        private bool conectando = true;
        private bool encerrando;
        private bool atalho;
        private Destaque destaque;
        private const int ID_ATALHO = 0x5054; // "PT"
        // Referência estática: o GC não pode coletar o relógio de saída.
        private static System.Threading.Timer saidaForcada;

        public Faixa()
        {
            using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) escala = g.DpiX / 96f;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(15, 23, 42);
            ForeColor = Color.White;
            Font = new Font("Segoe UI", 10f, FontStyle.Regular);
            Text = "Suporte da Prestare";
            ControlBox = false;
            MinimizeBox = false;
            MaximizeBox = false;

            int altura = Px(40);
            int largura = Px(760);
            Rectangle tela = Screen.PrimaryScreen.Bounds;
            Bounds = new Rectangle(tela.X + (tela.Width - largura) / 2, tela.Y, largura, altura);

            Panel tarja = new Panel();
            tarja.Dock = DockStyle.Left;
            tarja.Width = Px(6);
            tarja.BackColor = Color.FromArgb(245, 158, 11);

            encerrar = new Button();
            encerrar.Text = "Encerrar";
            encerrar.Dock = DockStyle.Right;
            encerrar.Width = Px(110);
            encerrar.FlatStyle = FlatStyle.Flat;
            encerrar.FlatAppearance.BorderSize = 0;
            encerrar.BackColor = Color.FromArgb(220, 38, 38);
            encerrar.ForeColor = Color.White;
            encerrar.Font = new Font("Segoe UI", 10f, FontStyle.Bold);
            encerrar.TabStop = false;
            encerrar.Click += delegate { Encerrar(); };

            texto = new Label();
            texto.Dock = DockStyle.Fill;
            texto.TextAlign = ContentAlignment.MiddleLeft;
            texto.Padding = new Padding(Px(10), 0, Px(6), 0);
            texto.AutoEllipsis = true;

            Controls.Add(texto);
            Controls.Add(encerrar);
            Controls.Add(tarja);
            AtualizarTexto();

            reafirmar = new Timer();
            reafirmar.Interval = 1000;
            reafirmar.Tick += delegate { NoTopo(); };
        }

        private int Px(int v)
        {
            return (int)Math.Round(v * escala);
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // Não rouba o foco do porteiro e não aparece no Alt+Tab.
                cp.ExStyle |= Win.WS_EX_TOOLWINDOW | Win.WS_EX_NOACTIVATE | Win.WS_EX_TOPMOST;
                return cp;
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            // Ctrl+Shift+F12 encerra de qualquer janela (a faixa não recebe foco). Ocupado por outro programa:
            // a faixa não promete o atalho.
            atalho = Win.RegisterHotKey(Handle, ID_ATALHO, Win.MOD_CONTROL | Win.MOD_SHIFT | Win.MOD_NOREPEAT, Win.VK_F12);
            AtualizarTexto();
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            if (atalho) Win.UnregisterHotKey(Handle, ID_ATALHO);
            atalho = false;
            base.OnHandleDestroyed(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == Win.WM_HOTKEY && m.WParam.ToInt64() == ID_ATALHO)
            {
                Encerrar();
                return;
            }
            base.WndProc(ref m);
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            NoTopo();
            reafirmar.Start();
            if (encerrando) return;
            Programa.LiberarCaptura();
            Protocolo.Evento("faixa_visivel");
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            Programa.PararCaptura();
            base.OnFormClosing(e);
        }

        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            Programa.PararCaptura();
            base.OnFormClosed(e);
            Environment.Exit(0);
        }

        private void NoTopo()
        {
            Recolocar(Handle, Width, Height, 0);
        }

        /// <summary>Por cima de tudo, no topo e ao centro do monitor principal, no tamanho dado. Chamado pela UI
        /// (reafirmar) e pelo tique de 1 s do Programa (outro thread, com SWP_ASYNCWINDOWPOS): arrastada para fora
        /// da tela por outro programa, ela volta.</summary>
        public static void Recolocar(IntPtr h, int largura, int altura, uint extra)
        {
            if (h == IntPtr.Zero || largura <= 0 || altura <= 0) return;
            Rectangle tela = Screen.PrimaryScreen.Bounds;
            int x = tela.X + (tela.Width - largura) / 2;
            Win.SetWindowPos(h, Win.HWND_TOPMOST, x, tela.Y, largura, altura, Win.SWP_NOACTIVATE | extra);
        }

        /// <summary>Botão Encerrar ou Ctrl+Shift+F12: desliga captura e entrada já, sai em até 2 s e avisa o Node
        /// sem bloquear este thread.</summary>
        private void Encerrar()
        {
            if (encerrando) return;
            encerrando = true;
            Programa.PararCaptura();
            // Antes de escrever: se o stdout travar (Node parado), a saída em 2 s não depende deste thread.
            saidaForcada = new System.Threading.Timer(delegate { Environment.Exit(0); }, null, 2000, System.Threading.Timeout.Infinite);
            encerrar.Enabled = false;
            encerrar.Text = "Encerrando…";
            texto.Text = "Encerrando o suporte da Prestare…";
            System.Threading.ThreadPool.QueueUserWorkItem(delegate { Protocolo.Evento("encerrar"); });
        }

        public void Atualizar(string novaOperadora, bool novoControle, bool novoConectando)
        {
            if (novaOperadora != null) operadora = Protocolo.Cortar(novaOperadora, 40);
            controle = novoControle;
            conectando = novoConectando;
            AtualizarTexto();
        }

        private void AtualizarTexto()
        {
            if (encerrando) return;
            string dica = atalho ? " · Ctrl+Shift+F12 encerra" : "";
            if (conectando)
            {
                texto.Text = "Conectando o suporte da Prestare…" + dica;
                return;
            }
            string quem = operadora.Length > 0 ? "Suporte da Prestare (" + operadora + ")" : "Suporte da Prestare";
            texto.Text = quem + (controle ? " está controlando esta tela" : " está vendo esta tela") + dica;
        }

        public void Destacar(double fx, double fy)
        {
            if (!Programa.PodeCapturar) return;
            if (destaque == null || destaque.IsDisposed) destaque = new Destaque(escala);
            destaque.Mostrar(fx, fy);
        }
    }

    /// <summary>Círculo pulsando por 3 s numa janela transparente que deixa o clique passar.</summary>
    internal sealed class Destaque : Form
    {
        private readonly Timer passo;
        private readonly int lado;
        private DateTime inicio;

        public Destaque(float escala)
        {
            lado = (int)Math.Round(96 * escala);
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.Magenta;
            TransparencyKey = Color.Magenta;
            Size = new Size(lado, lado);
            DoubleBuffered = true;
            passo = new Timer();
            passo.Interval = 50;
            passo.Tick += delegate
            {
                if ((DateTime.UtcNow - inicio).TotalMilliseconds >= 3000)
                {
                    passo.Stop();
                    Hide();
                    return;
                }
                Invalidate();
            };
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= Win.WS_EX_LAYERED | Win.WS_EX_TRANSPARENT | Win.WS_EX_TOOLWINDOW | Win.WS_EX_NOACTIVATE | Win.WS_EX_TOPMOST;
                return cp;
            }
        }

        public void Mostrar(double fx, double fy)
        {
            Rectangle tela = Screen.PrimaryScreen.Bounds;
            int x = tela.X + (int)Math.Round(fx * (tela.Width - 1)) - lado / 2;
            int y = tela.Y + (int)Math.Round(fy * (tela.Height - 1)) - lado / 2;
            Location = new Point(x, y);
            inicio = DateTime.UtcNow;
            if (!Visible) Show();
            Win.SetWindowPos(Handle, Win.HWND_TOPMOST, x, y, lado, lado, Win.SWP_NOACTIVATE | Win.SWP_SHOWWINDOW);
            passo.Start();
            Invalidate();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            double t = (DateTime.UtcNow - inicio).TotalMilliseconds / 1000.0;
            double fase = (t * 1.5) % 1.0;
            float r = (float)(lado * (0.18 + 0.3 * fase));
            float meio = lado / 2f;
            e.Graphics.SmoothingMode = SmoothingMode.None; // borda serrilhada: o anti-alias misturaria com a cor-chave
            using (Pen anel = new Pen(Color.FromArgb(245, 158, 11), Math.Max(3f, lado / 16f)))
            {
                e.Graphics.DrawEllipse(anel, meio - r, meio - r, 2 * r, 2 * r);
            }
            using (Brush centro = new SolidBrush(Color.FromArgb(220, 38, 38)))
            {
                float c = lado / 12f;
                e.Graphics.FillEllipse(centro, meio - c, meio - c, 2 * c, 2 * c);
            }
        }
    }
}
