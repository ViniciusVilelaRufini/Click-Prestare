// prestare-tela.exe — captura do monitor principal sob demanda (o Node pede, o C# não empurra).
//
// - escala para largura e altura até 1280;
// - hash por blocos de 64x64 (FNV-1a sobre LockBits) e só o retângulo sujo único (envelope dos blocos que
//   mudaram) em JPEG qualidade 55 (40 se passar de 600 KB);
// - completo a cada 10 s, quando pedido e depois de a tela voltar do bloqueio;
// - sem mudança: "igual" (nada vai à rede);
// - área de trabalho de entrada que não é "Default" (bloqueio, UAC, Ctrl+Alt+Del) ou falha na captura:
//   "bloqueada" e nenhum quadro.
// Cada pedido de quadro tem exatamente uma resposta: quadro, igual ou erro.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace PrestareTela
{
    internal sealed class Captura
    {
        public const int MAX_LADO = 1280;
        private const int BLOCO = 64;
        private const long QUALIDADE = 55;
        private const long QUALIDADE_GRANDE = 40;
        private const long QUALIDADE_ULTIMA = 25;
        private const int LIMITE_PRIMEIRO = 600 * 1024;
        private const int LIMITE_QUADRO = 1000 * 1024;
        private const int COMPLETO_A_CADA_MS = 10000;

        private uint[] hashes;
        private int hLarg;
        private int hAlt;
        private int seq;
        private DateTime ultimoCompleto = DateTime.MinValue;
        private bool bloqueada;
        private byte[] bytes;

        private static ImageCodecInfo codecJpeg;

        public bool Bloqueada { get { return bloqueada; } }

        public static Rectangle Tela()
        {
            return System.Windows.Forms.Screen.PrimaryScreen.Bounds;
        }

        public static Size Escalado(Size real)
        {
            double f = Math.Min(1.0, Math.Min((double)MAX_LADO / real.Width, (double)MAX_LADO / real.Height));
            int l = Math.Max(1, Math.Min(MAX_LADO, (int)Math.Round(real.Width * f)));
            int a = Math.Max(1, Math.Min(MAX_LADO, (int)Math.Round(real.Height * f)));
            return new Size(l, a);
        }

        /// <summary>Copia o monitor principal já escalado. null = não deu (área protegida, sessão sem tela).</summary>
        public static Bitmap Copiar()
        {
            Rectangle r = Tela();
            if (r.Width <= 0 || r.Height <= 0) return null;
            Size alvo = Escalado(r.Size);
            Bitmap cheio = new Bitmap(r.Width, r.Height, PixelFormat.Format32bppRgb);
            try
            {
                using (Graphics g = Graphics.FromImage(cheio))
                {
                    g.CopyFromScreen(r.X, r.Y, 0, 0, r.Size, CopyPixelOperation.SourceCopy);
                }
                if (alvo.Width == r.Width && alvo.Height == r.Height)
                {
                    Bitmap devolver = cheio;
                    cheio = null;
                    return devolver;
                }
                Bitmap menor = new Bitmap(alvo.Width, alvo.Height, PixelFormat.Format32bppRgb);
                using (Graphics g = Graphics.FromImage(menor))
                {
                    g.InterpolationMode = InterpolationMode.Bilinear;
                    g.PixelOffsetMode = PixelOffsetMode.Half;
                    g.DrawImage(cheio, 0, 0, alvo.Width, alvo.Height);
                }
                return menor;
            }
            catch (Exception)
            {
                return null;
            }
            finally
            {
                if (cheio != null) cheio.Dispose();
            }
        }

        public static byte[] Jpeg(Bitmap bmp, Rectangle area, long qualidade)
        {
            if (codecJpeg == null)
            {
                foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders())
                {
                    if (c.MimeType == "image/jpeg") codecJpeg = c;
                }
            }
            using (Bitmap parte = bmp.Clone(area, PixelFormat.Format24bppRgb))
            using (MemoryStream ms = new MemoryStream())
            using (EncoderParameters ps = new EncoderParameters(1))
            {
                ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, qualidade);
                parte.Save(ms, codecJpeg, ps);
                return ms.ToArray();
            }
        }

        /// <summary>Atualiza o estado de bloqueio e avisa o Node só quando muda. Ao voltar, o próximo é completo.</summary>
        public void MarcarBloqueio(bool valor)
        {
            if (valor == bloqueada) return;
            bloqueada = valor;
            if (!valor) hashes = null;
            Dictionary<string, object> c = new Dictionary<string, object>();
            c["t"] = "bloqueada";
            c["valor"] = valor;
            Protocolo.Escrever(c, null);
        }

        /// <summary>Atende um pedido de quadro. Só roda com a faixa visível (checado aqui e antes de escrever).</summary>
        public void Quadro(bool completo)
        {
            if (!Programa.PodeCapturar)
            {
                Protocolo.Evento("igual");
                return;
            }
            if (!Win.AreaNormal())
            {
                MarcarBloqueio(true);
                Protocolo.Evento("igual");
                return;
            }
            Bitmap bmp = Copiar();
            if (bmp == null)
            {
                MarcarBloqueio(true);
                Protocolo.Evento("igual");
                return;
            }
            try
            {
                MarcarBloqueio(false);
                int larg = bmp.Width;
                int alt = bmp.Height;
                uint[] novos = Hashes(bmp);
                bool cheio = completo || hashes == null || hLarg != larg || hAlt != alt
                    || (DateTime.UtcNow - ultimoCompleto).TotalMilliseconds >= COMPLETO_A_CADA_MS;
                Rectangle area;
                if (cheio)
                {
                    area = new Rectangle(0, 0, larg, alt);
                }
                else
                {
                    area = Sujo(novos, larg, alt);
                    if (area.Width <= 0 || area.Height <= 0)
                    {
                        hashes = novos;
                        Protocolo.Evento("igual");
                        return;
                    }
                }
                byte[] jpeg = Jpeg(bmp, area, QUALIDADE);
                if (jpeg.Length > LIMITE_PRIMEIRO) jpeg = Jpeg(bmp, area, QUALIDADE_GRANDE);
                if (jpeg.Length > LIMITE_QUADRO) jpeg = Jpeg(bmp, area, QUALIDADE_ULTIMA);
                if (jpeg.Length > LIMITE_QUADRO)
                {
                    hashes = null;
                    Protocolo.Erro("quadro grande demais");
                    return;
                }
                // Encerrar pode ter vindo durante a captura: nada sai depois do clique.
                if (!Programa.PodeCapturar)
                {
                    Protocolo.Evento("igual");
                    return;
                }
                hashes = novos;
                hLarg = larg;
                hAlt = alt;
                if (cheio) ultimoCompleto = DateTime.UtcNow;
                seq++;
                Dictionary<string, object> c = new Dictionary<string, object>();
                c["t"] = "quadro";
                c["seq"] = seq;
                c["x"] = area.X;
                c["y"] = area.Y;
                c["w"] = area.Width;
                c["h"] = area.Height;
                c["larg"] = larg;
                c["alt"] = alt;
                c["completo"] = cheio;
                Protocolo.Escrever(c, jpeg);
            }
            catch (Exception e)
            {
                hashes = null;
                Protocolo.Erro("falha na captura: " + e.Message);
            }
            finally
            {
                bmp.Dispose();
            }
        }

        private uint[] Hashes(Bitmap bmp)
        {
            int larg = bmp.Width;
            int alt = bmp.Height;
            int bl = (larg + BLOCO - 1) / BLOCO;
            int ba = (alt + BLOCO - 1) / BLOCO;
            uint[] h = new uint[bl * ba];
            for (int i = 0; i < h.Length; i++) h[i] = 2166136261;
            BitmapData dados = bmp.LockBits(new Rectangle(0, 0, larg, alt), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
            try
            {
                int stride = Math.Abs(dados.Stride);
                int total = stride * alt;
                if (bytes == null || bytes.Length != total) bytes = new byte[total];
                Marshal.Copy(dados.Scan0, bytes, 0, total);
                for (int y = 0; y < alt; y++)
                {
                    int linha = y * stride;
                    int by = y / BLOCO;
                    for (int bx = 0; bx < bl; bx++)
                    {
                        int ini = linha + bx * BLOCO * 4;
                        int fim = linha + Math.Min(larg, (bx + 1) * BLOCO) * 4;
                        uint v = h[by * bl + bx];
                        for (int p = ini; p < fim; p++)
                        {
                            v ^= bytes[p];
                            v *= 16777619;
                        }
                        h[by * bl + bx] = v;
                    }
                }
            }
            finally
            {
                bmp.UnlockBits(dados);
            }
            return h;
        }

        private Rectangle Sujo(uint[] novos, int larg, int alt)
        {
            int bl = (larg + BLOCO - 1) / BLOCO;
            int x0 = int.MaxValue, y0 = int.MaxValue, x1 = -1, y1 = -1;
            for (int i = 0; i < novos.Length; i++)
            {
                if (novos[i] == hashes[i]) continue;
                int bx = i % bl;
                int by = i / bl;
                if (bx < x0) x0 = bx;
                if (by < y0) y0 = by;
                if (bx > x1) x1 = bx;
                if (by > y1) y1 = by;
            }
            if (x1 < 0) return Rectangle.Empty;
            int x = x0 * BLOCO;
            int y = y0 * BLOCO;
            int w = Math.Min(larg, (x1 + 1) * BLOCO) - x;
            int h = Math.Min(alt, (y1 + 1) * BLOCO) - y;
            return new Rectangle(x, y, w, h);
        }

        // ------------------------------------------------------------ cursor

        private int cx = -1;
        private int cy = -1;
        private string cProcesso;
        private string cTitulo;
        private uint ultimoPid;
        private string ultimoNome;

        /// <summary>Posição do cursor (fração do monitor principal) e a janela sob ele; escreve só quando muda.</summary>
        public void Cursor()
        {
            PONTO p;
            if (!Win.GetCursorPos(out p)) return;
            Rectangle r = Tela();
            IntPtr janela = Win.GetAncestor(Win.WindowFromPoint(p), Win.GA_ROOT);
            string processo = "";
            string titulo = "";
            if (janela != IntPtr.Zero)
            {
                uint pid;
                Win.GetWindowThreadProcessId(janela, out pid);
                processo = NomeDoProcesso(pid);
                StringBuilder sb = new StringBuilder(256);
                Win.GetWindowText(janela, sb, sb.Capacity);
                titulo = Protocolo.Cortar(sb.ToString(), 60);
            }
            if (p.X == cx && p.Y == cy && processo == cProcesso && titulo == cTitulo) return;
            cx = p.X;
            cy = p.Y;
            cProcesso = processo;
            cTitulo = titulo;
            double fx = Math.Max(0, Math.Min(1, (double)(p.X - r.X) / Math.Max(1, r.Width - 1)));
            double fy = Math.Max(0, Math.Min(1, (double)(p.Y - r.Y) / Math.Max(1, r.Height - 1)));
            Dictionary<string, object> c = new Dictionary<string, object>();
            c["t"] = "cursor";
            c["x"] = Math.Round(fx, 4);
            c["y"] = Math.Round(fy, 4);
            if (processo.Length > 0) c["processo"] = processo;
            if (titulo.Length > 0) c["titulo"] = titulo;
            Protocolo.Escrever(c, null);
        }

        private string NomeDoProcesso(uint pid)
        {
            if (pid == 0) return "";
            if (pid == ultimoPid && ultimoNome != null) return ultimoNome;
            string nome = "";
            try
            {
                using (Process pr = Process.GetProcessById((int)pid))
                {
                    nome = Protocolo.Cortar(pr.ProcessName + ".exe", 60);
                }
            }
            catch (Exception)
            {
                nome = "";
            }
            ultimoPid = pid;
            ultimoNome = nome;
            return nome;
        }

        // ------------------------------------------------------------ autoteste

        /// <summary>--autoteste: uma captura em memória e uma linha JSON no stdout. Sempre sai com 0.</summary>
        public static int Autoteste()
        {
            string linha;
            Bitmap bmp = null;
            try
            {
                if (Win.AreaNormal()) bmp = Copiar();
                if (bmp == null)
                {
                    linha = "{\"ok\":false,\"motivo\":\"sem_area_de_trabalho\"}";
                }
                else
                {
                    byte[] jpeg = Jpeg(bmp, new Rectangle(0, 0, bmp.Width, bmp.Height), QUALIDADE);
                    linha = "{\"ok\":true,\"larg\":" + bmp.Width + ",\"alt\":" + bmp.Height + ",\"bytes\":" + jpeg.Length + "}";
                }
            }
            catch (Exception)
            {
                linha = "{\"ok\":false,\"motivo\":\"sem_area_de_trabalho\"}";
            }
            finally
            {
                if (bmp != null) bmp.Dispose();
            }
            try
            {
                Stream s = Console.OpenStandardOutput();
                byte[] b = Encoding.UTF8.GetBytes(linha + "\n");
                s.Write(b, 0, b.Length);
                s.Flush();
            }
            catch (Exception) { }
            return 0;
        }
    }
}
