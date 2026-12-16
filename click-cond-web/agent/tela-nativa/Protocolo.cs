// prestare-tela.exe — protocolo com o ajudante Node.
//
// stdin  (--captura): uma linha JSON por mensagem ({"faixa":..}, {"quadro":..}, {"entrada":..}, {"destacar":..},
//                     {"sair":true}). Fim do stdin = o Node morreu: o processo sai.
// stdout (--captura): registros binários [u32 LE n][cabeçalho JSON UTF-8 de n bytes][u32 LE m][m bytes de JPEG],
//                     com m = 0 nos eventos (faixa_visivel, igual, cursor, bloqueada, encerrar, erro, local).
//                     local = {"t":"local","mouse":bool,"teclado":bool}: comando da operadora descartado porque o
//                     porteiro usou o mouse/teclado há menos de 1 s (no máximo um por segundo).
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Web.Script.Serialization;

namespace PrestareTela
{
    internal static class Protocolo
    {
        private static readonly object trava = new object();
        private static Stream saida;
        private static readonly UTF8Encoding utf8 = new UTF8Encoding(false);

        public static JavaScriptSerializer NovoJson()
        {
            JavaScriptSerializer js = new JavaScriptSerializer();
            js.MaxJsonLength = 256 * 1024;
            return js;
        }

        public static void Iniciar()
        {
            saida = Console.OpenStandardOutput();
        }

        /// <summary>Escreve um registro inteiro de uma vez (o lock impede registros intercalados entre threads).
        /// Falha ao escrever = o Node do outro lado morreu: sai.</summary>
        public static void Escrever(Dictionary<string, object> cabecalho, byte[] jpeg)
        {
            byte[] cab = utf8.GetBytes(NovoJson().Serialize(cabecalho));
            int m = jpeg == null ? 0 : jpeg.Length;
            lock (trava)
            {
                try
                {
                    if (saida == null) return;
                    saida.Write(BitConverter.GetBytes((uint)cab.Length), 0, 4);
                    saida.Write(cab, 0, cab.Length);
                    saida.Write(BitConverter.GetBytes((uint)m), 0, 4);
                    if (m > 0) saida.Write(jpeg, 0, m);
                    saida.Flush();
                }
                catch (Exception)
                {
                    Environment.Exit(0);
                }
            }
        }

        public static void Evento(string t)
        {
            Dictionary<string, object> c = new Dictionary<string, object>();
            c["t"] = t;
            Escrever(c, null);
        }

        public static void Erro(string msg)
        {
            Dictionary<string, object> c = new Dictionary<string, object>();
            c["t"] = "erro";
            c["msg"] = Cortar(msg, 200);
            Escrever(c, null);
        }

        public static string Cortar(string s, int max)
        {
            if (s == null) return "";
            StringBuilder sb = new StringBuilder();
            foreach (char ch in s)
            {
                if (char.IsControl(ch)) continue;
                sb.Append(ch);
                if (sb.Length >= max) break;
            }
            return sb.ToString();
        }

        // ------------------------------------------------------------ leitura das mensagens

        public static Dictionary<string, object> Objeto(object o)
        {
            return o as Dictionary<string, object>;
        }

        public static object Campo(Dictionary<string, object> d, string nome)
        {
            if (d == null) return null;
            object v;
            return d.TryGetValue(nome, out v) ? v : null;
        }

        /// <summary>Número (int, long, decimal ou double vindos do JSON); null se não for número.</summary>
        public static double? Numero(object o)
        {
            if (o is int || o is long || o is decimal || o is double || o is float)
            {
                double v = Convert.ToDouble(o, CultureInfo.InvariantCulture);
                if (double.IsNaN(v) || double.IsInfinity(v)) return null;
                return v;
            }
            return null;
        }

        /// <summary>Fração de tela 0..1; null fora disso.</summary>
        public static double? Fracao(object o)
        {
            double? v = Numero(o);
            if (!v.HasValue || v.Value < 0 || v.Value > 1) return null;
            return v;
        }

        public static bool Verdade(object o)
        {
            return o is bool && (bool)o;
        }

        public static string Texto(object o)
        {
            return o as string;
        }
    }
}
