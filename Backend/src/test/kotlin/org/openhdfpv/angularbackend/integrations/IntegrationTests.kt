package org.openhdfpv.angularbackend.integrations

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.ci.BuildRequestRepository
import org.openhdfpv.angularbackend.ci.CiRunRepository
import org.openhdfpv.angularbackend.ci.CiWorkflow
import org.openhdfpv.angularbackend.ci.CiWorkflowRepository
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.InetSocketAddress
import java.net.URI
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.interfaces.RSAPublicKey
import java.time.Instant
import java.util.Base64
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/** Igor as a GitHub App: repositories, workflows found by reading them, webhooks, and publishing with GitHub's OIDC token */
class IntegrationTests : ApiTest() {
    companion object {
        private fun rsa(): KeyPair = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        val APP: KeyPair = rsa()
        /** Stands in for GitHub's OIDC signing key */
        val ACTIONS: KeyPair = rsa()
        const val SECRET = "whsec-test"
        const val AUDIENCE = "https://igor.test"
        val dispatched = mutableListOf<String>()

        val BUILD = """
            name: Images
            run-name: Images ${'$'}{{ inputs.version }} ${'$'}{{ inputs.igor_request }}
            on:
              workflow_dispatch:
                inputs:
                  version: { type: string }
                  channel: { type: string }
                  igor_request: { type: string }
              push:
                branches: [dev-release]
            jobs:
              build:
                steps:
                  - uses: OpenHD/Igor/ci@main
        """.trimIndent()
        val STALE = "name: Stale\non:\n  schedule:\n    - cron: '0 1 * * *'\n  workflow_dispatch:\njobs: {}\n"
        val CHECKS = "name: Checks\non: [push, pull_request]\njobs: {}\n"

        private fun b64(s: String) = Base64.getMimeEncoder().encodeToString(s.toByteArray()).replace("\r\n", "\\n")

        /** GitHub's app JWT: signed with the app key, issued for app 42 */
        private fun appJwt(auth: String?): Boolean {
            val t = auth?.removePrefix("Bearer ")?.split('.') ?: return false
            if (t.size != 3) return false
            val ok = Signature.getInstance("SHA256withRSA").apply { initVerify(APP.public); update("${t[0]}.${t[1]}".toByteArray()) }.verify(Base64.getUrlDecoder().decode(t[2]))
            return ok && "\"iss\":\"42\"" in String(Base64.getUrlDecoder().decode(t[1]))
        }

        private fun fake(): HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            fun reply(x: HttpExchange, status: Int, body: String) {
                x.sendResponseHeaders(status, body.toByteArray().size.toLong()); x.responseBody.use { it.write(body.toByteArray()) }
            }
            createContext("/") { x ->
                val path = x.requestURI.path
                val auth = x.requestHeaders.getFirst("Authorization")
                val base = "http://127.0.0.1:${address.port}"
                when {
                    path == "/.well-known/openid-configuration" -> reply(x, 200, """{"issuer":"$base","jwks_uri":"$base/jwks"}""")
                    path == "/jwks" -> {
                        val k = ACTIONS.public as RSAPublicKey; val e = Base64.getUrlEncoder().withoutPadding()
                        reply(x, 200, """{"keys":[{"kty":"RSA","kid":"k1","n":"${e.encodeToString(k.modulus.toByteArray().dropWhile { it == 0.toByte() }.toByteArray())}","e":"${e.encodeToString(k.publicExponent.toByteArray())}"}]}""")
                    }
                    path.startsWith("/app") -> {
                        if (!appJwt(auth)) return@createContext reply(x, 401, """{"message":"A JSON web token could not be decoded"}""")
                        when (path) {
                            "/app" -> reply(x, 200, """{"slug":"openhd-igor","name":"Igor","html_url":"https://github.com/apps/openhd-igor","permissions":{"actions":"write","contents":"read"},"events":["workflow_run"]}""")
                            "/app/hook/config" -> if (hookRefused) reply(x, 404, """{"message":"Not Found"}""") else {
                                hookConfig = x.requestMethod + " " + String(x.requestBody.readAllBytes()); reply(x, 200, "{}") }
                            "/app/installations" -> reply(x, 200, """[{"id":5,"account":{"login":"OpenHD"},"repository_selection":"all","html_url":"https://github.com/organizations/OpenHD/settings/installations/5",
                                "permissions":{"actions":"write","contents":"read","metadata":"read"},"events":["workflow_run","push"]}]""")
                            "/app/installations/5/access_tokens" -> reply(x, 201, """{"token":"inst-token","expires_at":"2099-01-01T00:00:00Z"}""")
                            else -> reply(x, 404, """{"message":"Not Found"}""")
                        }
                    }
                    auth != "Bearer inst-token" -> reply(x, 401, """{"message":"Bad credentials"}""")
                    path == "/installation/repositories" -> reply(x, 200, """{"total_count":2,"repositories":[
                        {"id":$builderId,"full_name":"OpenHD/OpenHD-ImageBuilder","description":"Images","default_branch":"dev-release","private":false,"archived":false},
                        {"id":12,"full_name":"OpenHD/QOpenHD","description":"Ground station","default_branch":"dev-release","private":false,"archived":false}]}""")
                    path == "/repos/OpenHD/OpenHD-ImageBuilder/actions/workflows" -> reply(x, 200, """{"workflows":[
                        {"name":"Images","path":".github/workflows/build.yml","state":"active"},{"name":"Stale","path":".github/workflows/stale.yml","state":"active"}]}""")
                    path == "/repos/OpenHD/QOpenHD/actions/workflows" -> reply(x, 200, """{"workflows":[{"name":"Checks","path":".github/workflows/checks.yml","state":"active"}]}""")
                    path.endsWith("/contents/.github/workflows/build.yml") && unreadable -> reply(x, 502, """{"message":"Bad gateway"}""")
                    path.endsWith("/contents/.github/workflows/build.yml") -> reply(x, 200, """{"content":"${b64(BUILD)}"}""")
                    path.endsWith("/contents/.github/workflows/stale.yml") -> reply(x, 200, """{"content":"${b64(STALE)}"}""")
                    path.endsWith("/contents/.github/workflows/checks.yml") -> reply(x, 200, """{"content":"${b64(CHECKS)}"}""")
                    path.endsWith("/dispatches") -> { dispatched += String(x.requestBody.readAllBytes()); reply(x, 200, """{"workflow_run_id":77}""") }
                    else -> reply(x, 404, """{"message":"Not Found"}""")
                }
            }
            val server = this
            Thread { server.start() }.apply { isDaemon = true; start(); join() }
        }
        private var server: HttpServer? = null
        /** GitHub fails to hand out build.yml */
        @Volatile private var unreadable = false
        @Volatile private var builderId = 11L
        @Volatile private var hookConfig = ""
        @Volatile private var hookRefused = false

        @JvmStatic @DynamicPropertySource
        fun github(r: DynamicPropertyRegistry) {
            val s = server ?: fake().also { server = it }
            val pem = "-----BEGIN PRIVATE KEY-----\n" + Base64.getMimeEncoder().encodeToString(APP.private.encoded) + "\n-----END PRIVATE KEY-----\n"
            r.add("igor.github.api-url") { "http://127.0.0.1:${s.address.port}" }
            r.add("igor.github.oidc-issuer") { "http://127.0.0.1:${s.address.port}" }
            r.add("igor.github.app.id") { "42" }
            r.add("igor.github.app.private-key") { pem }
            r.add("igor.github.app.webhook-secret") { SECRET }
            r.add("igor.public-url") { AUDIENCE }
            r.add("igor.ci.poll-ms") { "3600000" }
            r.add("igor.integrations.sync-ms") { "3600000" }
        }

        @JvmStatic @AfterAll fun stop() { server?.stop(0); server = null }

        /** An OIDC token like GitHub Actions gives a run */
        fun oidc(repo: String, ref: String, runId: Long = 1, id: Long = 11, audience: String = AUDIENCE, exp: Long = Instant.now().epochSecond + 300,
                 key: KeyPair = ACTIONS, issuer: String? = null): String {
            val e = Base64.getUrlEncoder().withoutPadding()
            val iss = issuer ?: "http://127.0.0.1:${server!!.address.port}"
            val head = e.encodeToString("""{"alg":"RS256","kid":"k1","typ":"JWT"}""".toByteArray())
            val body = e.encodeToString("""{"iss":"$iss","aud":"$audience","exp":$exp,"nbf":${Instant.now().epochSecond - 10},"repository":"$repo","repository_id":"$id",
                "repository_owner":"${repo.substringBefore('/')}","ref":"$ref","sha":"abc123","run_id":"$runId","workflow_ref":"$repo/.github/workflows/build.yml@$ref"}""".toByteArray())
            val sig = Signature.getInstance("SHA256withRSA").apply { initSign(key.private); update("$head.$body".toByteArray()) }.sign()
            return "$head.$body.${e.encodeToString(sig)}"
        }
    }

    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var repos: IntegrationRepoRepository
    @Autowired lateinit var rules: PublishRuleRepository
    @Autowired lateinit var events: IntegrationEventRepository
    @Autowired lateinit var workflows: CiWorkflowRepository
    @Autowired lateinit var runs: CiRunRepository
    @Autowired lateinit var requests: BuildRequestRepository
    @Autowired lateinit var settings: ReleaseSettingsRepository
    @Autowired lateinit var appRows: GithubAppSettingsRepository
    @Autowired lateinit var app: GithubApp

    private fun clean() {
        rules.deleteAll(); events.deleteAll(); repos.deleteAll(); runs.deleteAll(); requests.deleteAll(); workflows.deleteAll(); appRows.deleteAll()
        settings.save(settings.findById(1).orElseGet { org.openhdfpv.angularbackend.ci.ReleaseSettings() }.also { it.reposAdopted = false; it.noteRepos = "" })
        dispatched.clear(); app.forget(); unreadable = false; builderId = 11; hookConfig = ""; hookRefused = false
    }

    @BeforeEach fun setup() { wipe.all(); clean(); storage("main", "PRIMARY") }
    @AfterEach fun after() {
        clean()
        settings.findById(1).ifPresent { it.noteRepos = org.openhdfpv.angularbackend.ci.ReleaseSettings.DEFAULT_NOTE_REPOS; settings.save(it) }
    }

    private fun connectBuilder() {
        assertEquals(200, send("POST", "/api/integrations/sync", admin).first)
        val r = send("PUT", "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder", admin, jsonOf("connected" to true, "product" to "openhd"))
        assertEquals(200, r.first, r.second.toString())
    }

    private fun hook(event: String, body: String, secret: String = SECRET): Int {
        val bytes = body.toByteArray()
        val r = HttpRequest.newBuilder(URI("http://localhost:$port/api/github/webhook")).header("Content-Type", "application/json")
            .header("X-GitHub-Event", event).header("X-Hub-Signature-256", GithubWebhook.sign(secret, bytes)).POST(HttpRequest.BodyPublishers.ofByteArray(bytes))
        return http.send(r.build(), HttpResponse.BodyHandlers.discarding()).statusCode()
    }

    @Test
    fun `reads GitHub's PKCS1 key as well`() {
        val pkcs8 = APP.private.encoded
        // The PKCS#1 key is the octet string inside a 2048-bit PKCS#8 key
        val pkcs1 = pkcs8.copyOfRange(26, pkcs8.size)
        val pem = "-----BEGIN RSA PRIVATE KEY-----\n" + Base64.getMimeEncoder().encodeToString(pkcs1) + "\n-----END RSA PRIVATE KEY-----"
        assertTrue(GithubApp.privateKey(pem).encoded.contentEquals(pkcs8))
    }

    @Test
    fun `recognises what a workflow does`() {
        assertEquals("BUILDS", IntegrationService.recognise(BUILD).role)
        assertEquals(listOf("version", "channel", "igor_request"), IntegrationService.recognise(BUILD).filled)
        assertTrue(IntegrationService.recognise(STALE).scheduleOnly)
        assertEquals("WATCHED", IntegrationService.recognise(CHECKS).role)
        assertEquals("PUBLISHES", IntegrationService.recognise("on: push\njobs:\n  a:\n    env:\n      T: \${{ secrets.IGOR_TOKEN }}\n").role)
        assertTrue(IntegrationService.glob("release/**").matches("release/3.0/x"))
        assertFalse(IntegrationService.glob("feature/*").matches("feature/a/b"))
        assertEquals("tags/v1", IntegrationService.refName("refs/tags/v1"))
    }

    @Test
    fun `finds the repositories and reads the workflows of a connected one`() {
        val overview = send("POST", "/api/integrations/sync", admin).second
        assertEquals(true, overview["app"]["installed"].asBoolean(), overview.toString())
        assertEquals("openhd-igor", overview["app"]["slug"].asText())
        assertEquals("https://igor.test/api/github/webhook", overview["app"]["webhookUrl"].asText())
        assertEquals(listOf("OpenHD/OpenHD-ImageBuilder", "OpenHD/QOpenHD"), overview["repos"].map { it["fullName"].asText() })
        assertTrue(overview["repos"].none { it["connected"].asBoolean() })

        val d = send("PUT", "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder", admin, jsonOf("connected" to true, "product" to "openhd")).second
        val wf = d["workflows"].associateBy { it["file"].asText() }
        assertEquals("BUILDS", wf["build.yml"]!!["role"].asText())
        assertTrue(wf["build.yml"]!!["dispatchable"].asBoolean() && wf["build.yml"]!!["buildsImages"].asBoolean())
        assertFalse(wf["stale.yml"]!!["watched"].asBoolean())
        assertEquals("dev-release", d["repo"]["rules"].single()["branch"].asText())
        assertEquals(listOf("NIGHTLY"), d["repo"]["rules"].single()["channels"].map { it.asText() })

        // Rules: release never, bad patterns refused
        val base = "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder"
        assertEquals(400, send("PUT", "$base/rules", admin, json.writeValueAsString(listOf(mapOf("branch" to "master", "channels" to listOf("RELEASE"))))).first)
        assertEquals(400, send("PUT", "$base/rules", admin, json.writeValueAsString(listOf(mapOf("branch" to "a b", "channels" to listOf("NIGHTLY"))))).first)
        val ruled = send("PUT", "$base/rules", admin, json.writeValueAsString(listOf(mapOf("branch" to "dev-release", "channels" to listOf("NIGHTLY")),
            mapOf("branch" to "release/**", "channels" to listOf("NIGHTLY", "TESTING"))))).second
        assertEquals(2, ruled["repo"]["rules"].size())
        assertEquals(200, send("PUT", "$base/workflows/stale.yml", admin, jsonOf("watched" to true)).first)
        assertEquals(400, send("PUT", "$base/workflows/stale.yml", admin, jsonOf("startable" to true)).first)

        // Not for users, the app's key only for owners
        assertEquals(403, send("GET", "/api/integrations", user).first)
        assertEquals(403, send("PUT", "/api/integrations/app", admin, jsonOf("appId" to "1")).first)
    }

    @Test
    fun `takes over what was set up before`() {
        workflows.save(CiWorkflow("OpenHD/OpenHD-ImageBuilder", "build.yml", "Images", "dev-release", dispatchable = true, buildsImages = true))
        settings.findById(1).ifPresent { it.noteRepos = "OpenHD/QOpenHD@main"; settings.save(it) }
        val repos = send("POST", "/api/integrations/sync", admin).second["repos"].associateBy { it["fullName"].asText() }
        assertTrue(repos["OpenHD/OpenHD-ImageBuilder"]!!["connected"].asBoolean())
        assertEquals("openhd", repos["OpenHD/OpenHD-ImageBuilder"]!!["product"].asText())
        assertTrue(repos["OpenHD/QOpenHD"]!!["notes"].asBoolean())
        assertEquals("main", repos["OpenHD/QOpenHD"]!!["notesBranch"].asText())
    }

    @Test
    fun `webhooks must be signed and record runs`() {
        connectBuilder()
        val run = """{"action":"completed","repository":{"full_name":"OpenHD/OpenHD-ImageBuilder"},"workflow_run":{"id":501,"path":".github/workflows/build.yml",
            "display_title":"Nightly","head_branch":"dev-release","head_sha":"abc","event":"push","status":"completed","conclusion":"failure",
            "html_url":"https://gh/501","created_at":"2026-12-10T10:00:00Z","updated_at":"2026-12-10T10:05:00Z","actor":{"login":"raphael"}}}"""
        assertEquals(401, hook("workflow_run", run, "wrong"))
        assertEquals(202, hook("workflow_run", run))
        assertEquals("failure", runs.findByRunId(501)!!.conclusion)
        val activity = send("GET", "/api/integrations/activity", admin).second
        assertEquals("run-failed", activity[0]["kind"].asText())
        assertNotNull(send("GET", "/api/integrations", admin).second["app"]["lastWebhookAt"].asText())
        // The same state again adds nothing
        assertEquals(202, hook("workflow_run", run))
        assertEquals(1, send("GET", "/api/integrations/activity", admin).second.count { it["kind"].asText() == "run-failed" })
    }

    @Test
    fun `Igor sets up the webhook at GitHub itself`() {
        val owner = tokenOf("webhook-owner", org.openhdfpv.angularbackend.user.Role.OWNER)
        assertEquals(403, send("POST", "/api/integrations/app/webhook", admin).first)
        val ping = """{"zen":"x"}"""
        assertEquals(200, send("POST", "/api/integrations/app/webhook", owner).first)
        val sent = json.readTree(hookConfig.removePrefix("PATCH "))
        assertEquals("https://igor.test/api/github/webhook", sent["url"].asText())
        assertEquals("json", sent["content_type"].asText())
        val secret = sent["secret"].asText()
        assertEquals(64, secret.length)
        assertEquals(202, hook("ping", ping, secret))
        assertEquals(401, hook("ping", ping))
        // GitHub refuses: the secret in use stays
        hookRefused = true
        assertEquals(502, send("POST", "/api/integrations/app/webhook", owner).first)
        assertEquals(202, hook("ping", ping, secret))
    }

    @Autowired lateinit var stageReleases: org.openhdfpv.angularbackend.release.ReleaseRepository
    private fun ci(token: String, method: String, path: String, body: String? = null) = send(method, path, token, body)

    @Test
    fun `publishes with GitHub's OIDC token by the rules of the repository`() {
        connectBuilder()
        val nightly = jsonOf("version" to "3.0.0-dev.5", "channel" to "NIGHTLY")
        val dev = oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release")
        val made = ci(dev, "POST", "/api/ci/releases", nightly)
        assertEquals(200, made.first, made.second.toString())
        assertEquals("dev-release", made.second["branch"].asText())
        assertEquals("https://github.com/OpenHD/OpenHD-ImageBuilder/actions/runs/1", made.second["buildUrl"].asText())

        val testing = ci(dev, "POST", "/api/ci/releases", jsonOf("version" to "3.0.0-beta1", "channel" to "TESTING"))
        assertEquals(403, testing.first)
        assertTrue("may only publish nightly" in testing.second["message"].asText(), testing.second.toString())
        assertEquals("rejected", send("GET", "/api/integrations/activity", admin).second[0]["kind"].asText())

        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/feature/x"), "POST", "/api/ci/releases", nightly).first)
        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release"), "POST", "/api/ci/releases", jsonOf("version" to "1", "channel" to "NIGHTLY", "product" to "imagewriter")).first)
        // Not connected, wrong audience, expired, forged, foreign organisation
        assertEquals(403, ci(oidc("OpenHD/QOpenHD", "refs/heads/dev-release", id = 12), "POST", "/api/ci/releases", nightly).first)
        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", audience = "https://other"), "POST", "/api/ci/releases", nightly).first)
        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", exp = Instant.now().epochSecond - 600), "POST", "/api/ci/releases", nightly).first)
        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", key = APP), "POST", "/api/ci/releases", nightly).first)
        assertEquals(403, ci(oidc("Evil/OpenHD-ImageBuilder", "refs/heads/dev-release"), "POST", "/api/ci/releases", nightly).first)
        // A token from GitHub opens nothing else
        assertEquals(401, send("GET", "/api/releases", dev).first)
    }

    @Test
    fun `a branch named like a tag gets nothing from the rules for tags`() {
        connectBuilder()
        assertEquals(200, send("PUT", "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder/rules", admin,
            json.writeValueAsString(listOf(mapOf("branch" to "tags/v*", "channels" to listOf("TESTING"))))).first)
        val beta = jsonOf("version" to "3.0.0-beta1", "channel" to "TESTING")
        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/tags/v1"), "POST", "/api/ci/releases", beta).first)
        assertEquals(200, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/tags/v1"), "POST", "/api/ci/releases", beta).first)
    }

    @Test
    fun `a new repository under an old name must be connected again`() {
        connectBuilder()
        val nightly = jsonOf("version" to "3.0.0-dev.5", "channel" to "NIGHTLY")
        val other = oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", id = 99)
        assertEquals(403, ci(other, "POST", "/api/ci/releases", nightly).first)
        builderId = 99
        assertEquals(200, send("POST", "/api/integrations/sync", admin).first)
        assertEquals(403, ci(other, "POST", "/api/ci/releases", nightly).first)
        assertTrue(workflows.findAll().none { it.dispatchable || it.buildsImages })
        assertEquals("replaced", send("GET", "/api/integrations/activity", admin).second[0]["kind"].asText())
        connectBuilder()
        assertEquals(200, ci(other, "POST", "/api/ci/releases", nightly).first)
    }

    @Test
    fun `a workflow GitHub does not hand out keeps what is known of it`() {
        connectBuilder()
        unreadable = true
        connectBuilder()
        val d = send("POST", "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder/scan", admin).second
        val w = workflows.findAll().single { it.file == "build.yml" }
        assertEquals("BUILDS", w.role, d.toString())
        assertTrue(w.buildsImages && w.dispatchable && w.present)
        assertTrue("build.yml" in repos.findByFullNameIgnoreCase("OpenHD/OpenHD-ImageBuilder")!!.scanProblem!!)
    }

    @Test
    fun `the app starts a build and the run may publish its release`() {
        connectBuilder()
        val w = send("GET", "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder", admin).second["workflows"].first { it["file"].asText() == "build.yml" }["id"].asText()
        val release = send("POST", "/api/releases", admin, jsonOf("version" to "3.0.0", "channel" to "TESTING")).second
        // A local admin account: the app starts it, no GitHub sign-in needed
        val started = send("POST", "/api/ci-workflows/$w/dispatch", admin, jsonOf("ref" to "dev-release", "releaseId" to release["id"].asText()))
        assertEquals(200, started.first, started.second.toString())
        assertEquals(77L, started.second["runId"].asLong())
        assertEquals("3.0.0", json.readTree(dispatched.single())["inputs"]["version"].asText())
        assertEquals("openhd-igor[bot]", requests.findAll().single().githubLogin)

        // Its run uploads the testing version, which the dev-release rule alone would refuse
        val made = ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", runId = 77), "POST", "/api/ci/releases",
            jsonOf("version" to "3.0.0", "channel" to "TESTING"))
        assertEquals(200, made.first, made.second.toString())
        assertEquals(release["id"].asText(), made.second["id"].asText())
        // Another run may not
        assertEquals(403, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", runId = 78), "POST", "/api/ci/releases",
            jsonOf("version" to "3.0.0", "channel" to "TESTING")).first)
        // Not even where its branch may publish test versions and it says it is the run Igor started
        assertEquals(200, send("PUT", "/api/integrations/repos/OpenHD/OpenHD-ImageBuilder/rules", admin,
            json.writeValueAsString(listOf(mapOf("branch" to "dev-release", "channels" to listOf("TESTING"))))).first)
        stageReleases.findById(java.util.UUID.fromString(release["id"].asText())).get().also { it.fromRun = "5"; stageReleases.save(it) }
        val claim = jsonOf("version" to "3.0.0", "channel" to "TESTING", "build" to "77-1")
        val id = release["id"].asText()
        val stranger = oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", runId = 78)
        assertEquals(409, ci(stranger, "POST", "/api/ci/releases", claim).first)
        assertEquals(409, ci(stranger, "POST", "/api/ci/releases/$id/publish").first)
        assertEquals(200, ci(oidc("OpenHD/OpenHD-ImageBuilder", "refs/heads/dev-release", runId = 77), "POST", "/api/ci/releases", claim).first)
    }
}
