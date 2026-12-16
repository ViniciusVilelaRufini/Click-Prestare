// prestare-tela.exe — a entrada local tem prioridade sobre a da operadora.
//
// Ganchos de baixo nível (WH_MOUSE_LL e WH_KEYBOARD_LL) no thread da UI, servidos pelo laço de mensagens que o
// Application.Run já tem. Eles só anotam QUANDO houve mouse ou teclado físico: eventos com LLMHF_INJECTED /
// LLKHF_INJECTED (o SendInput da operadora, ou de qualquer programa) não contam. Nada é bloqueado nem lido além
// do bit de injeção; o gancho sempre passa o evento adiante (CallNextHookEx) e volta rápido.
//
// Regra (Descartar, chamada pelo Entrada antes de montar o comando):
//   mover, clicar, rolar → descartados com mouse OU teclado físico há menos de 1 s;
//   tecla, texto        → descartados com teclado físico há menos de 1 s.
// Cada descarte avisa o Node com {"t":"local","mouse":bool,"teclado":bool}, no máximo um por segundo.
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace PrestareTela
{
    internal static class LocalPrimeiro
    {
        private const int JANELA_MS = 1000;
        private const int AVISO_A_CADA_MS = 1000;

        // Referências estáticas: o GC não pode coletar os delegates enquanto o Windows chama os ganchos.
        private static Win.GanchoProc procMouse;
        private static Win.GanchoProc procTeclado;
        private static IntPtr ganchoMouse = IntPtr.Zero;
        private static IntPtr ganchoTeclado = IntPtr.Zero;

        private static int mouseEm;
        private static int tecladoEm;
        private static volatile bool houveMouse;
        private static volatile bool houveTeclado;
        private static int avisoEm;
        private static int avisou;

        /// <summary>Instala os ganchos. Chamar no thread da UI, antes do Application.Run.</summary>
        public static void Ligar()
        {
            procMouse = NoMouse;
            procTeclado = NoTeclado;
            IntPtr modulo = Win.GetModuleHandle(null);
            ganchoMouse = Win.SetWindowsHookEx(Win.WH_MOUSE_LL, procMouse, modulo, 0);
            ganchoTeclado = Win.SetWindowsHookEx(Win.WH_KEYBOARD_LL, procTeclado, modulo, 0);
            if (ganchoMouse == IntPtr.Zero || ganchoTeclado == IntPtr.Zero)
            {
                Protocolo.Erro("gancho da entrada local não instalado (erro " + Marshal.GetLastWin32Error() + ")");
            }
        }

        public static void Desligar()
        {
            if (ganchoMouse != IntPtr.Zero) Win.UnhookWindowsHookEx(ganchoMouse);
            if (ganchoTeclado != IntPtr.Zero) Win.UnhookWindowsHookEx(ganchoTeclado);
            ganchoMouse = IntPtr.Zero;
            ganchoTeclado = IntPtr.Zero;
        }

        // MSLLHOOKSTRUCT: pt (8 bytes), mouseData (4), flags (4) → flags no deslocamento 12.
        private static IntPtr NoMouse(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                uint flags = unchecked((uint)Marshal.ReadInt32(lParam, 12));
                if ((flags & Win.LLMHF_INJECTED) == 0)
                {
                    Interlocked.Exchange(ref mouseEm, Environment.TickCount);
                    houveMouse = true;
                }
            }
            return Win.CallNextHookEx(ganchoMouse, nCode, wParam, lParam);
        }

        // KBDLLHOOKSTRUCT: vkCode (4), scanCode (4), flags (4) → flags no deslocamento 8.
        private static IntPtr NoTeclado(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                uint flags = unchecked((uint)Marshal.ReadInt32(lParam, 8));
                if ((flags & Win.LLKHF_INJECTED) == 0)
                {
                    Interlocked.Exchange(ref tecladoEm, Environment.TickCount);
                    houveTeclado = true;
                }
            }
            return Win.CallNextHookEx(ganchoTeclado, nCode, wParam, lParam);
        }

        private static bool Recente(bool houve, ref int em)
        {
            if (!houve) return false;
            int passou = unchecked(Environment.TickCount - Thread.VolatileRead(ref em));
            return passou >= 0 && passou < JANELA_MS;
        }

        /// <summary>true = o comando da operadora cai porque o porteiro está usando o mouse ou o teclado.</summary>
        public static bool Descartar(string tipo)
        {
            bool mouse = Recente(houveMouse, ref mouseEm);
            bool teclado = Recente(houveTeclado, ref tecladoEm);
            bool descarta;
            switch (tipo)
            {
                case "mover":
                case "clicar":
                case "rolar":
                    descarta = mouse || teclado;
                    break;
                case "tecla":
                case "texto":
                    descarta = teclado;
                    break;
                default:
                    descarta = false;
                    break;
            }
            if (descarta) Avisar(mouse, teclado);
            return descarta;
        }

        private static void Avisar(bool mouse, bool teclado)
        {
            int agora = Environment.TickCount;
            if (Thread.VolatileRead(ref avisou) == 1 && unchecked(agora - Thread.VolatileRead(ref avisoEm)) < AVISO_A_CADA_MS) return;
            Interlocked.Exchange(ref avisoEm, agora);
            Interlocked.Exchange(ref avisou, 1);
            Dictionary<string, object> c = new Dictionary<string, object>();
            c["t"] = "local";
            c["mouse"] = mouse;
            c["teclado"] = teclado;
            Protocolo.Escrever(c, null);
        }
    }
}
