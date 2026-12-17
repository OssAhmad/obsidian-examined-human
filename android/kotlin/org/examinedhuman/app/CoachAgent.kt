package org.examinedhuman.app

import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.text.InputType
import android.util.Base64
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.KeyStore
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The coach's network access. The page never sees an API key: the person types it into a native
 * dialog, it is encrypted with a non-exportable Android Keystore key, and it is attached only to
 * requests for the exact https origin it was saved for. The WebView itself stays offline.
 */
object CoachAgent {
    /** Answers one page request: a value, or an error text. */
    fun interface Done { fun send(value: Any?, error: String?) }
    /** One streamed payload for the page. */
    fun interface Events { fun data(stream: Int, payload: String) }

    private const val FILE = "agent"
    private const val ALIAS = "eh-coach-api-keys"
    private const val MAX_BODY = 4 * 1024 * 1024
    private const val MAX_ERROR = 64 * 1024
    private val pool = Executors.newFixedThreadPool(2)
    private val open = ConcurrentHashMap<Int, HttpURLConnection>()
    private val cancelled = ConcurrentHashMap.newKeySet<Int>()

    private fun prefs(c: Context) = c.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** https://host[:port], or an error for anything else. */
    private fun origin(raw: String): String {
        val uri = URI(raw.trim())
        require(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null) { "Use an https address." }
        return "https://" + uri.host.lowercase() + (if (uri.port == -1 || uri.port == 443) "" else ":" + uri.port)
    }

    private fun secret(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).build())
        return generator.generateKey()
    }

    private fun seal(origin: String, key: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, secret())
        // The origin is bound into the ciphertext, so a stored key cannot be moved to another host.
        cipher.updateAAD(origin.toByteArray(Charsets.UTF_8))
        val sealed = cipher.doFinal(key.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(cipher.iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(sealed, Base64.NO_WRAP)
    }

    private fun unseal(origin: String, value: String): String {
        val (iv, sealed) = value.split(":", limit = 2)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, secret(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        cipher.updateAAD(origin.toByteArray(Charsets.UTF_8))
        return String(cipher.doFinal(Base64.decode(sealed, Base64.NO_WRAP)), Charsets.UTF_8)
    }

    private fun stored(c: Context): JSONObject = prefs(c).getString("keys", null)?.let { runCatching { JSONObject(it) }.getOrNull() } ?: JSONObject()

    /** Which origins have a key, with the key's last four characters so the person can tell keys apart. */
    @JvmStatic
    fun state(c: Context): JSONObject {
        val keys = stored(c)
        val out = JSONObject()
        for (name in keys.keys()) out.put(name, keys.getJSONObject(name).optString("hint"))
        return JSONObject().put("keys", out)
    }

    /** Asks for a key in a native password field; the page learns only that one was saved. */
    @JvmStatic
    fun askForKey(activity: Activity, msg: JSONObject, done: Done) {
        val target = try { origin(msg.getString("baseUrl")) } catch (e: Exception) { done.send(null, e.message ?: "Use an https address."); return }
        val label = msg.optString("label").take(60).ifBlank { target }
        activity.runOnUiThread {
            val field = EditText(activity).apply {
                inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
                setSingleLine(true)
                hint = "API key"
                importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO
            }
            val note = TextView(activity).apply {
                text = "Stored encrypted on this phone. It is sent only to ${target.removePrefix("https://")}, never to the app's pages."
                setPadding(0, 0, 0, 24)
            }
            val box = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(56, 24, 56, 0)
                addView(note)
                addView(field, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
            }
            var answered = false
            // Matches the app's own theme (Settings → Appearance), not the system's.
            val theme = if (msg.optString("theme") == "light") android.R.style.Theme_Material_Light_Dialog_Alert else android.R.style.Theme_Material_Dialog_Alert
            val dialog = AlertDialog.Builder(activity, theme)
                .setTitle("$label API key")
                .setView(box)
                .setPositiveButton("Save") { _, _ ->
                    answered = true
                    val key = field.text.toString().trim()
                    field.text.clear()
                    pool.execute {
                        try {
                            require(key.length in 8..4096 && key.none { it.isWhitespace() || it.code < 32 }) { "That does not look like an API key." }
                            val keys = stored(activity)
                            keys.put(target, JSONObject().put("value", seal(target, key)).put("hint", key.takeLast(4)))
                            check(prefs(activity).edit().putString("keys", keys.toString()).commit()) { "Could not save the key. Check device storage." }
                            done.send(state(activity), null)
                        } catch (e: Exception) { done.send(null, e.message ?: "Could not save the key.") }
                    }
                }
                .setNegativeButton("Cancel") { _, _ -> answered = true; done.send(null, "Selection cancelled.") }
                .setOnDismissListener { if (!answered) done.send(null, "Selection cancelled.") }
                .create()
            // Screenshots follow Settings → Block screenshots, like the rest of the app; the key field is masked either way.
            if (activity.getSharedPreferences("device", Context.MODE_PRIVATE).getBoolean("secure", false))
                dialog.window?.setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE)
            dialog.show()
            field.requestFocus()
        }
    }

    @JvmStatic
    fun forget(c: Context, msg: JSONObject): JSONObject {
        val keys = stored(c)
        val target = msg.optString("baseUrl")
        if (target.isBlank()) prefs(c).edit().remove("keys").commit()
        else { keys.remove(origin(target)); prefs(c).edit().putString("keys", keys.toString()).commit() }
        return state(c)
    }

    @JvmStatic
    fun cancel(msg: JSONObject): Boolean {
        val stream = msg.optInt("stream")
        cancelled.add(stream)
        open.remove(stream)?.disconnect()
        return true
    }

    /**
     * Posts one request to the provider and streams the reply: each SSE `data:` payload goes to the page
     * through [event]; [done] gets {status} at the end, {status, body} for an HTTP error, or an error text.
     */
    @JvmStatic
    fun send(c: Context, msg: JSONObject, event: Events, done: Done) {
        val stream = msg.getInt("stream")
        pool.execute {
            var connection: HttpURLConnection? = null
            try {
                val url = URL(msg.getString("url"))
                val target = origin(url.toString())
                require(url.path.endsWith("/chat/completions") || url.path.endsWith("/messages")) { "Unsupported provider endpoint." }
                val entry = stored(c).optJSONObject(target) ?: throw IllegalStateException("Add an API key for ${target.removePrefix("https://")} in Settings → Coach.")
                val key = unseal(target, entry.getString("value"))
                val body = msg.getString("body").toByteArray(Charsets.UTF_8)
                require(body.size <= MAX_BODY) { "The request is too large." }
                val anthropic = msg.optString("dialect") == "anthropic"
                connection = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    connectTimeout = 15_000
                    readTimeout = 90_000
                    doOutput = true
                    instanceFollowRedirects = false
                    useCaches = false
                    setFixedLengthStreamingMode(body.size)
                    setRequestProperty("content-type", "application/json")
                    setRequestProperty("accept", if (msg.optBoolean("sse")) "text/event-stream" else "application/json")
                    if (anthropic) {
                        setRequestProperty("x-api-key", key)
                        setRequestProperty("anthropic-version", msg.optString("version").takeIf { it.matches(Regex("""\d{4}-\d{2}-\d{2}""")) } ?: "2026-10-21")
                    } else setRequestProperty("authorization", "Bearer $key")
                }
                open[stream] = connection
                if (cancelled.remove(stream)) throw InterruptedException()
                connection.outputStream.use { it.write(body) }
                val status = connection.responseCode
                if (status !in 200..299) {
                    val text = (connection.errorStream ?: connection.inputStream)?.use { input ->
                        val bytes = input.readNBytesCompat(MAX_ERROR)
                        String(bytes, Charsets.UTF_8)
                    } ?: ""
                    done.send(JSONObject().put("status", status).put("body", text), null)
                    return@execute
                }
                BufferedReader(InputStreamReader(connection.inputStream, Charsets.UTF_8)).use { reader ->
                    if (!msg.optBoolean("sse")) {
                        event.data(stream, reader.readText())
                    } else {
                        val data = StringBuilder()
                        while (true) {
                            val line = reader.readLine() ?: break
                            if (line.isEmpty()) {
                                if (data.isNotEmpty()) { event.data(stream, data.toString()); data.setLength(0) }
                            } else if (line.startsWith("data:")) {
                                if (data.isNotEmpty()) data.append('\n')
                                data.append(line.substring(5).trimStart())
                            }
                        }
                        if (data.isNotEmpty()) event.data(stream, data.toString())
                    }
                }
                done.send(JSONObject().put("status", status), null)
            } catch (e: Exception) {
                done.send(null, if (cancelled.remove(stream) || e is InterruptedException) "Stopped." else e.message ?: "Could not reach the provider.")
            } finally {
                open.remove(stream)
                cancelled.remove(stream)
                connection?.disconnect()
            }
        }
    }

    private fun java.io.InputStream.readNBytesCompat(limit: Int): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (out.size() < limit) {
            val read = read(buffer, 0, minOf(buffer.size, limit - out.size()))
            if (read < 0) break
            out.write(buffer, 0, read)
        }
        return out.toByteArray()
    }
}
