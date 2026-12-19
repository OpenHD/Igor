package org.openhdfpv.angularbackend.integrations

import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.Id
import jakarta.persistence.Table
import org.openhdfpv.angularbackend.ci.GithubApi
import org.openhdfpv.angularbackend.storage.SecretBox
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import tools.jackson.databind.JsonNode
import java.io.ByteArrayOutputStream
import java.security.KeyFactory
import java.security.PrivateKey
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.PKCS8EncodedKeySpec
import java.time.Instant
import java.util.Base64
import kotlin.text.Charsets.UTF_8

/**
 * The GitHub App Igor acts as (openhd-igor): its id, private key and webhook secret. One row, set on the integrations page;
 * without a row the environment gives the start values. Key and secret are sealed and never shown again.
 */
@Entity
@Table(name = "github_app")
class GithubAppSettings(
    @Id var id: Int = 1,
    var appId: String = "",
    @Column(columnDefinition = "text") var privateKey: String = "",
    @Column(length = 1024) var webhookSecret: String = "",
    /** The last webhook GitHub delivered; Igor polls less while they arrive */
    var lastWebhookAt: Instant? = null,
    var lastWebhookEvent: String? = null,
)
interface GithubAppSettingsRepository : JpaRepository<GithubAppSettings, Int>

data class GithubAppInput(val appId: String = "", val privateKey: String? = null, val webhookSecret: String? = null)

/** What GitHub says about the app and its installation on the organisation */
data class AppInstallation(val id: Long, val account: String, val allRepos: Boolean, val permissions: Map<String, String>, val events: List<String>, val url: String)
data class AppInfo(val slug: String, val name: String, val url: String, val permissions: Map<String, String>, val events: List<String>)

/** Signs in as the GitHub App: a JWT from the private key, and from it an installation token that lasts an hour. */
@Service
class GithubApp(
    private val repo: GithubAppSettingsRepository,
    private val box: SecretBox,
    private val github: GithubApi,
    @Value("\${igor.github.app.id:}") private val envAppId: String,
    @Value("\${igor.github.app.private-key:}") private val envKey: String,
    @Value("\${igor.github.app.webhook-secret:}") private val envWebhookSecret: String,
    @Value("\${igor.github.org:OpenHD}") val org: String,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private fun stored() = repo.findById(1).orElse(null)

    val appId: String get() = stored()?.appId?.takeIf { it.isNotBlank() } ?: envAppId.trim()
    private fun keyText(): String = stored()?.privateKey?.takeIf { it.isNotBlank() }?.let { box.open(it) } ?: envKey
    fun webhookSecret(): String = stored()?.webhookSecret?.takeIf { it.isNotBlank() }?.let { box.open(it) } ?: envWebhookSecret
    /** Id and key are there: Igor can act as the app */
    val configured: Boolean get() = appId.isNotBlank() && keyText().isNotBlank()
    fun lastWebhook(): Pair<Instant?, String?> = stored().let { it?.lastWebhookAt to it?.lastWebhookEvent }

    @Transactional
    fun save(input: GithubAppInput) {
        val s = stored() ?: GithubAppSettings()
        if (!Regex("\\d{1,12}").matches(input.appId.trim())) throw ResponseStatusException(HttpStatus.BAD_REQUEST, "The app id is a number")
        s.appId = input.appId.trim()
        input.privateKey?.trim()?.takeIf { it.isNotBlank() }?.let {
            runCatching { privateKey(it) }.onFailure { throw ResponseStatusException(HttpStatus.BAD_REQUEST, "This is not the .pem file GitHub gave for the app") }
            s.privateKey = box.seal(it)
        }
        input.webhookSecret?.trim()?.takeIf { it.isNotBlank() }?.let { s.webhookSecret = box.seal(it) }
        repo.save(s)
        synchronized(this) { cached = null; installation = null }
    }

    /** Igor makes the secret and tells GitHub, so nobody has to see or copy it */
    @Transactional
    fun setUpWebhook(url: String) {
        if (!configured) throw ResponseStatusException(HttpStatus.CONFLICT, "The GitHub App is not set up yet")
        if (!url.startsWith("https://")) throw ResponseStatusException(HttpStatus.CONFLICT, "GitHub needs an https address for Igor (IGOR_PUBLIC_URL)")
        val secret = ByteArray(32).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
        val s = stored() ?: GithubAppSettings(appId = appId)
        s.webhookSecret = box.seal(secret)
        repo.saveAndFlush(s)
        // Refused: the transaction ends and the old secret stays
        try { github.patch("/app/hook/config", jwt(), mapOf("url" to url, "content_type" to "json", "insecure_ssl" to "0", "secret" to secret)) }
        catch (e: GithubApi.Failed) {
            throw ResponseStatusException(HttpStatus.BAD_GATEWAY, "GitHub did not take the webhook (${e.message}). In the app settings on GitHub, Active must be ticked under Webhook.")
        }
    }

    @Transactional
    fun webhookArrived(event: String) {
        val s = stored() ?: GithubAppSettings()
        s.lastWebhookAt = Instant.now(); s.lastWebhookEvent = event
        repo.save(s)
    }

    fun keyStored() = keyText().isNotBlank()
    fun secretStored() = webhookSecret().isNotBlank()

    /** A JWT for the app itself, valid ten minutes (GitHub allows at most ten; a minute back for clock drift) */
    fun jwt(): String {
        val now = Instant.now()
        val enc = Base64.getUrlEncoder().withoutPadding()
        val head = enc.encodeToString("""{"alg":"RS256","typ":"JWT"}""".toByteArray())
        val body = enc.encodeToString("""{"iat":${now.epochSecond - 60},"exp":${now.epochSecond + 540},"iss":"${appId}"}""".toByteArray())
        val sig = Signature.getInstance("SHA256withRSA").apply { initSign(privateKey(keyText())); update("$head.$body".toByteArray()) }.sign()
        return "$head.$body.${enc.encodeToString(sig)}"
    }

    private var cached: Pair<String, Instant>? = null
    private var installation: AppInstallation? = null

    /** The app's installation on the organisation */
    fun installation(): AppInstallation? = synchronized(this) {
        installation ?: run {
            if (!configured) return null
            val list = github.get("/app/installations?per_page=100", jwt()).toList()
            val found = list.firstOrNull { it.path("account").path("login").asString("").equals(org, true) } ?: return null
            AppInstallation(found.path("id").asLong(), found.path("account").path("login").asString(), found.path("repository_selection").asString() == "all",
                map(found.path("permissions")), found.path("events").toList().map { it.asString() }, found.path("html_url").asString(""))
                .also { installation = it }
        }
    }

    fun info(): AppInfo? {
        if (!configured) return null
        val a = github.get("/app", jwt())
        return AppInfo(a.path("slug").asString(""), a.path("name").asString(""), a.path("html_url").asString(""), map(a.path("permissions")),
            a.path("events").toList().map { it.asString() })
    }

    /** A token for the installation, renewed five minutes before it runs out; null without app or installation */
    fun token(): String? = synchronized(this) {
        cached?.takeIf { it.second.isAfter(Instant.now().plusSeconds(300)) }?.let { return it.first }
        val i = try { installation() } catch (e: GithubApi.Failed) { log.info("GitHub app: {}", e.message); null } ?: return null
        val answer = try { github.post("/app/installations/${i.id}/access_tokens", jwt(), emptyMap<String, String>()) }
            catch (e: GithubApi.Failed) { log.info("GitHub app token: {}", e.message); installation = null; return null } ?: return null
        val token = answer.path("token").asString("").takeIf { it.isNotBlank() } ?: return null
        val until = runCatching { Instant.parse(answer.path("expires_at").asString()) }.getOrDefault(Instant.now().plusSeconds(3000))
        cached = token to until
        token
    }

    /** The name GitHub shows for runs the app started */
    fun botLogin(slug: String?) = "${slug ?: "igor"}[bot]"

    /** Forget the installation, e.g. after GitHub said it changed */
    fun forget() = synchronized(this) { installation = null; cached = null }

    private fun map(node: JsonNode): Map<String, String> = node.properties().associate { it.key to it.value.asString("") }

    companion object {
        /** GitHub gives PKCS#1 ("BEGIN RSA PRIVATE KEY"); Java reads PKCS#8, so the first is wrapped */
        fun privateKey(pem: String): PrivateKey {
            val der = Base64.getMimeDecoder().decode(pem.lines().filter { !it.startsWith("-----") }.joinToString(""))
            val pkcs8 = if ("BEGIN RSA PRIVATE KEY" in pem) wrap(der) else der
            return KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(pkcs8))
        }

        private fun wrap(pkcs1: ByteArray): ByteArray {
            val algorithm = byteArrayOf(0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86.toByte(), 0x48, 0x86.toByte(), 0xf7.toByte(), 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00)
            val octets = der(0x04, pkcs1)
            return der(0x30, byteArrayOf(0x02, 0x01, 0x00) + algorithm + octets)
        }

        private fun der(tag: Int, content: ByteArray): ByteArray {
            val out = ByteArrayOutputStream(); out.write(tag)
            val n = content.size
            when {
                n < 0x80 -> out.write(n)
                n < 0x100 -> { out.write(0x81); out.write(n) }
                n < 0x10000 -> { out.write(0x82); out.write(n shr 8); out.write(n and 0xff) }
                else -> { out.write(0x83); out.write(n shr 16); out.write((n shr 8) and 0xff); out.write(n and 0xff) }
            }
            out.write(content); return out.toByteArray()
        }

        fun utf8(b: ByteArray) = String(b, UTF_8)
    }
}
