package br.com.clickprestare.app

import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.WindowManager
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity: FlutterFragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        createNotificationChannel()
        // Activity recriada (processo morto, rotação): não é uma tela cheia
        // nova; o Dart religa se houver alarme tocando.
        if (savedInstanceState == null) sobreBloqueioSeForAlarme(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        sobreBloqueioSeForAlarme(intent)
    }

    /**
     * Tela cheia (ou toque) da notificação do alarme de plantão: a activity
     * precisa aparecer sobre o bloqueio já ao abrir, antes de o Dart mostrar a
     * tela do alarme (que desliga isto ao fechar). Só o toque/tela cheia
     * (SELECT_NOTIFICATION do flutter_local_notifications); o "Ciente" da
     * notificação continua pedindo o desbloqueio do sistema (D3).
     */
    private fun sobreBloqueioSeForAlarme(intent: Intent?) {
        if (intent == null || intent.action != "SELECT_NOTIFICATION") return
        // Reaberto pelos Recentes com o intent antigo do alarme: o plugin
        // também ignora (launchedActivityFromHistory).
        if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
        val payload = intent.getStringExtra("payload") ?: return
        if (payload.contains("\"plantao_alarme\"")) sobreBloqueio(true)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        // Tela "Meu acesso": bloqueia print e gravação enquanto o QR está
        // aberto (lib/services/tela_segura.dart).
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "prestare/tela_segura")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "ligar" -> {
                        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        result.success(null)
                    }
                    "desligar" -> {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
        // Alarme de plantão (lib/services/plantao/alarme_nativo.dart): a tela
        // do alarme fica sobre a tela de bloqueio só enquanto está aberta (fixo
        // na activity, o app inteiro ficaria acima do bloqueio).
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "prestare/alarme")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "sobreBloqueio" -> {
                        sobreBloqueio(call.arguments == true)
                        result.success(null)
                    }
                    "pedirDesbloqueio" -> pedirDesbloqueio(result)
                    "estado" -> result.success(estadoDoAlarme())
                    else -> result.notImplemented()
                }
            }
    }

    private fun sobreBloqueio(ligar: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(ligar)
            setTurnScreenOn(ligar)
        } else {
            @Suppress("DEPRECATION")
            val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            if (ligar) {
                window.addFlags(flags)
            } else {
                @Suppress("DEPRECATION")
                window.clearFlags(flags or WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD)
            }
        }
        if (ligar) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    /** Ciente exige o celular desbloqueado (decisão D3): true = desbloqueado. */
    private fun pedirDesbloqueio(result: MethodChannel.Result) {
        val km = getSystemService(KeyguardManager::class.java)
        if (km == null || !km.isKeyguardLocked) {
            result.success(true)
            return
        }
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            // Android 7: sem callback; a flag antiga pede o desbloqueio e o
            // próximo toque no Ciente já encontra o celular desbloqueado.
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD)
            result.success(false)
            return
        }
        var respondido = false
        fun responder(ok: Boolean) {
            if (respondido) return
            respondido = true
            result.success(ok)
        }
        km.requestDismissKeyguard(this, object : KeyguardManager.KeyguardDismissCallback() {
            override fun onDismissSucceeded() = responder(true)
            override fun onDismissCancelled() = responder(false)
            override fun onDismissError() = responder(false)
        })
    }

    /** Notificações, tela cheia (Android 14+) e canal do alarme não silenciado. */
    private fun estadoDoAlarme(): Map<String, Boolean> {
        val nm = getSystemService(NotificationManager::class.java)
        val notificacoes = nm?.areNotificationsEnabled() ?: false
        val telaCheia = if (Build.VERSION.SDK_INT >= 34) nm?.canUseFullScreenIntent() ?: false else true
        val canal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Silenciado = importância abaixo da padrão (sem som). Canal ainda
            // não criado (app recém-instalado): o plugin cria com
            // importância máxima no primeiro uso.
            val c = nm?.getNotificationChannel("plantao_alarme_v1")
            c == null || c.importance >= NotificationManager.IMPORTANCE_DEFAULT
        } else {
            true
        }
        return mapOf("notificacoes" to notificacoes, "telaCheia" to telaCheia, "canal" to canal)
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channelId = "high_importance_channel"
            val channelName = "Notificações Importantes"
            val channelDescription = "Notificações de portaria, encomendas, avisos e comunicados"
            val importance = NotificationManager.IMPORTANCE_HIGH

            val channel = NotificationChannel(channelId, channelName, importance).apply {
                description = channelDescription
                enableLights(true)
                enableVibration(true)
            }

            val notificationManager = getSystemService(NotificationManager::class.java)
            notificationManager?.createNotificationChannel(channel)
        }
    }
}
