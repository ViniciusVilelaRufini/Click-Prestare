// prestare-tela.exe — mouse e teclado da operadora (SendInput), só com a faixa visível e fora de área protegida.
//
// Comandos (já limpos pela API e conferidos de novo aqui):
//   mover {x,y} | clicar {x,y,botao,duplo,mods?} | rolar {x,y,delta} | tecla {tecla,mods?} | texto {texto}
// x,y são frações do monitor principal; teclas por lista fechada de KeyboardEvent.code; texto por
// KEYEVENTF_UNICODE. Rolar: delta em "dentes" da roda, positivo = para baixo (como o deltaY do navegador).
// O ajudante roda sem elevação: janelas de administrador não recebem a entrada (UIPI), o que é desejado.
// Entrada local tem prioridade (LocalPrimeiro.cs): com mouse ou teclado físico há menos de 1 s, o comando cai.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace PrestareTela
{
    internal static class Entrada
    {
        private struct Tecla
        {
            public ushort Vk;
            public bool Estendida;
            public Tecla(ushort vk, bool estendida)
            {
                Vk = vk;
                Estendida = estendida;
            }
        }

        private static readonly Dictionary<string, Tecla> teclas = MontarTeclas();
        private static readonly Dictionary<string, Tecla> mods = MontarMods();

        private static Dictionary<string, Tecla> MontarTeclas()
        {
            Dictionary<string, Tecla> t = new Dictionary<string, Tecla>(StringComparer.Ordinal);
            for (char c = 'A'; c <= 'Z'; c++) t["Key" + c] = new Tecla((ushort)c, false);
            for (char c = '0'; c <= '9'; c++) t["Digit" + c] = new Tecla((ushort)c, false);
            for (int i = 1; i <= 12; i++) t["F" + i] = new Tecla((ushort)(0x70 + i - 1), false);
            t["Enter"] = new Tecla(0x0D, false);
            t["Tab"] = new Tecla(0x09, false);
            t["Escape"] = new Tecla(0x1B, false);
            t["Backspace"] = new Tecla(0x08, false);
            t["Delete"] = new Tecla(0x2E, true);
            t["Insert"] = new Tecla(0x2D, true);
            t["ArrowUp"] = new Tecla(0x26, true);
            t["ArrowDown"] = new Tecla(0x28, true);
            t["ArrowLeft"] = new Tecla(0x25, true);
            t["ArrowRight"] = new Tecla(0x27, true);
            t["Home"] = new Tecla(0x24, true);
            t["End"] = new Tecla(0x23, true);
            t["PageUp"] = new Tecla(0x21, true);
            t["PageDown"] = new Tecla(0x22, true);
            t["Space"] = new Tecla(0x20, false);
            t["ControlLeft"] = new Tecla(0xA2, false);
            t["ControlRight"] = new Tecla(0xA3, true);
            t["AltLeft"] = new Tecla(0xA4, false);
            t["AltRight"] = new Tecla(0xA5, true);
            t["ShiftLeft"] = new Tecla(0xA0, false);
            t["ShiftRight"] = new Tecla(0xA1, false);
            t["MetaLeft"] = new Tecla(0x5B, true);
            t["MetaRight"] = new Tecla(0x5C, true);
            return t;
        }

        private static Dictionary<string, Tecla> MontarMods()
        {
            Dictionary<string, Tecla> m = new Dictionary<string, Tecla>(StringComparer.Ordinal);
            m["ctrl"] = new Tecla(0xA2, false);
            m["alt"] = new Tecla(0xA4, false);
            m["shift"] = new Tecla(0xA0, false);
            m["win"] = new Tecla(0x5B, true);
            return m;
        }

        /// <summary>Quantas teclas a tabela conhece (o teste confere os 71 códigos da API).</summary>
        public static int TotalDeTeclas { get { return teclas.Count; } }

        public static void Executar(Dictionary<string, object> c)
        {
            if (c == null || !Programa.PodeCapturar || Programa.Bloqueada) return;
            string tipo = Protocolo.Texto(Protocolo.Campo(c, "tipo"));
            if (tipo == null) return;
            if (LocalPrimeiro.Descartar(tipo)) return;
            switch (tipo)
            {
                case "mover":
                    {
                        double? x = Protocolo.Fracao(Protocolo.Campo(c, "x"));
                        double? y = Protocolo.Fracao(Protocolo.Campo(c, "y"));
                        if (!x.HasValue || !y.HasValue) return;
                        Enviar(new INPUT[] { Mover(x.Value, y.Value) });
                        return;
                    }
                case "clicar":
                    Clicar(c);
                    return;
                case "rolar":
                    {
                        double? x = Protocolo.Fracao(Protocolo.Campo(c, "x"));
                        double? y = Protocolo.Fracao(Protocolo.Campo(c, "y"));
                        double? d = Protocolo.Numero(Protocolo.Campo(c, "delta"));
                        if (!x.HasValue || !y.HasValue || !d.HasValue || Math.Abs(d.Value) > 20) return;
                        INPUT roda = new INPUT();
                        roda.type = Win.INPUT_MOUSE;
                        roda.u.mi.dwFlags = Win.MOUSEEVENTF_WHEEL;
                        roda.u.mi.mouseData = unchecked((uint)(int)Math.Round(-d.Value * 120));
                        Enviar(new INPUT[] { Mover(x.Value, y.Value), roda });
                        return;
                    }
                case "tecla":
                    {
                        string nome = Protocolo.Texto(Protocolo.Campo(c, "tecla"));
                        Tecla t;
                        if (nome == null || !teclas.TryGetValue(nome, out t)) return;
                        List<Tecla> ms;
                        if (!Mods(c, out ms)) return;
                        List<INPUT> lista = new List<INPUT>();
                        foreach (Tecla m in ms) lista.Add(Teclado(m, false));
                        lista.Add(Teclado(t, false));
                        lista.Add(Teclado(t, true));
                        for (int i = ms.Count - 1; i >= 0; i--) lista.Add(Teclado(ms[i], true));
                        Enviar(lista.ToArray());
                        return;
                    }
                case "texto":
                    {
                        string texto = Protocolo.Texto(Protocolo.Campo(c, "texto"));
                        if (texto == null || texto.Length < 1 || texto.Length > 200) return;
                        List<INPUT> lista = new List<INPUT>();
                        foreach (char ch in texto)
                        {
                            if (ch == '\r') continue;
                            if (ch == '\n' || ch == '\t')
                            {
                                Tecla t = new Tecla(ch == '\n' ? (ushort)0x0D : (ushort)0x09, false);
                                lista.Add(Teclado(t, false));
                                lista.Add(Teclado(t, true));
                                continue;
                            }
                            if (char.IsControl(ch)) continue;
                            lista.Add(Unicode(ch, false));
                            lista.Add(Unicode(ch, true));
                        }
                        if (lista.Count > 0) Enviar(lista.ToArray());
                        return;
                    }
            }
        }

        private static void Clicar(Dictionary<string, object> c)
        {
            double? x = Protocolo.Fracao(Protocolo.Campo(c, "x"));
            double? y = Protocolo.Fracao(Protocolo.Campo(c, "y"));
            if (!x.HasValue || !y.HasValue) return;
            string botao = Protocolo.Texto(Protocolo.Campo(c, "botao"));
            if (botao == null) botao = "esquerdo";
            uint baixo, cima;
            if (botao == "esquerdo") { baixo = Win.MOUSEEVENTF_LEFTDOWN; cima = Win.MOUSEEVENTF_LEFTUP; }
            else if (botao == "direito") { baixo = Win.MOUSEEVENTF_RIGHTDOWN; cima = Win.MOUSEEVENTF_RIGHTUP; }
            else if (botao == "meio") { baixo = Win.MOUSEEVENTF_MIDDLEDOWN; cima = Win.MOUSEEVENTF_MIDDLEUP; }
            else return;
            List<Tecla> ms;
            if (!Mods(c, out ms)) return;
            int vezes = Protocolo.Verdade(Protocolo.Campo(c, "duplo")) ? 2 : 1;
            List<INPUT> lista = new List<INPUT>();
            lista.Add(Mover(x.Value, y.Value));
            foreach (Tecla m in ms) lista.Add(Teclado(m, false));
            for (int i = 0; i < vezes; i++)
            {
                lista.Add(Botao(baixo));
                lista.Add(Botao(cima));
            }
            for (int i = ms.Count - 1; i >= 0; i--) lista.Add(Teclado(ms[i], true));
            Enviar(lista.ToArray());
        }

        private static bool Mods(Dictionary<string, object> c, out List<Tecla> lista)
        {
            lista = new List<Tecla>();
            object bruto = Protocolo.Campo(c, "mods");
            if (bruto == null) return true;
            object[] arr = bruto as object[];
            if (arr == null || arr.Length > 4) return false;
            foreach (object o in arr)
            {
                string nome = o as string;
                Tecla t;
                if (nome == null || !mods.TryGetValue(nome, out t)) return false;
                bool repetida = false;
                foreach (Tecla j in lista) if (j.Vk == t.Vk) repetida = true;
                if (!repetida) lista.Add(t);
            }
            return true;
        }

        private static INPUT Mover(double fx, double fy)
        {
            INPUT i = new INPUT();
            i.type = Win.INPUT_MOUSE;
            // Absoluto normalizado 0..65535 sem VIRTUALDESK = monitor principal.
            i.u.mi.dx = (int)Math.Round(fx * 65535);
            i.u.mi.dy = (int)Math.Round(fy * 65535);
            i.u.mi.dwFlags = Win.MOUSEEVENTF_MOVE | Win.MOUSEEVENTF_ABSOLUTE;
            return i;
        }

        private static INPUT Botao(uint flag)
        {
            INPUT i = new INPUT();
            i.type = Win.INPUT_MOUSE;
            i.u.mi.dwFlags = flag;
            return i;
        }

        private static INPUT Teclado(Tecla t, bool solta)
        {
            INPUT i = new INPUT();
            i.type = Win.INPUT_KEYBOARD;
            i.u.ki.wVk = t.Vk;
            i.u.ki.wScan = (ushort)Win.MapVirtualKey(t.Vk, 0);
            uint f = 0;
            if (t.Estendida) f |= Win.KEYEVENTF_EXTENDEDKEY;
            if (solta) f |= Win.KEYEVENTF_KEYUP;
            i.u.ki.dwFlags = f;
            return i;
        }

        private static INPUT Unicode(char ch, bool solta)
        {
            INPUT i = new INPUT();
            i.type = Win.INPUT_KEYBOARD;
            i.u.ki.wVk = 0;
            i.u.ki.wScan = ch;
            i.u.ki.dwFlags = Win.KEYEVENTF_UNICODE | (solta ? Win.KEYEVENTF_KEYUP : 0);
            return i;
        }

        private static void Enviar(INPUT[] lista)
        {
            // Conferido de novo logo antes: o Encerrar pode ter vindo enquanto o comando era montado.
            if (!Programa.PodeCapturar || Programa.Bloqueada) return;
            Win.SendInput((uint)lista.Length, lista, Marshal.SizeOf(typeof(INPUT)));
        }
    }
}
