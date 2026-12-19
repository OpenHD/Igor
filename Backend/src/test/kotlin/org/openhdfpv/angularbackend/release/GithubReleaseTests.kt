package org.openhdfpv.angularbackend.release

import com.fasterxml.jackson.databind.ObjectMapper
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.storage.sha256
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.InetSocketAddress
import java.security.KeyPairGenerator
import java.util.Base64
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The tick "Publish on GitHub": off by default, a pre-release for testing stages, gone again when it is taken away */
class GithubReleaseTests : ApiTest() {
    companion object {
        private val calls = CopyOnWriteArrayList<Pair<String, String>>()
        @Volatile private var status = 201
        /** Body of a release that is on GitHub already */
        @Volatile private var existing: String? = null
        private val key = KeyPairGenerator.getInstance("RSA").apply { initialize(2048) }.generateKeyPair()
        private const val COMMIT = "0123456789abcdef0123456789abcdef01234567"
        private const val REPO = "/repos/OpenHD/OpenHD-ImageBuilder/releases"

        private var server: HttpServer? = null
        private fun fake() = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            createContext("/") { x ->
                val path = x.requestURI.path
                val body = String(x.requestBody.readAllBytes())
                val release = """{"id":9,"html_url":"https://github.com/OpenHD/OpenHD-ImageBuilder/releases/tag/v","body":${ObjectMapper().writeValueAsString(existing ?: "")}}"""
                val (code, answer) = when {
                    path == "/app/installations" -> 200 to """[{"id":5,"account":{"login":"OpenHD"},"permissions":{},"events":[]}]"""
                    path.endsWith("/access_tokens") -> 201 to """{"token":"inst-token","expires_at":"2099-01-01T00:00:00Z"}"""
                    path.startsWith(REPO) && x.requestHeaders.getFirst("Authorization") != "Bearer inst-token" -> 401 to """{"message":"Bad credentials"}"""
                    path.startsWith(REPO) -> {
                        calls += "${x.requestMethod} ${path.removePrefix(REPO)}" to body
                        when {
                            x.requestMethod == "DELETE" -> 204 to ""
                            x.requestMethod == "POST" && existing != null -> 422 to """{"message":"Validation Failed"}"""
                            x.requestMethod == "GET" -> 200 to release
                            status !in 200..299 -> status to """{"message":"Resource not accessible by integration"}"""
                            else -> 200 to release
                        }
                    }
                    else -> 404 to """{"message":"Not Found"}"""
                }
                val bytes = answer.toByteArray()
                x.sendResponseHeaders(code, if (code == 204) -1 else bytes.size.toLong()); if (code != 204) x.responseBody.write(bytes); x.close()
            }
            val s = this
            Thread { s.start() }.apply { isDaemon = true; start(); join() }
        }

        @JvmStatic @DynamicPropertySource
        fun github(r: DynamicPropertyRegistry) {
            val s = server ?: fake().also { server = it }
            val pem = "-----BEGIN PRIVATE KEY-----\n" + Base64.getMimeEncoder().encodeToString(key.private.encoded) + "\n-----END PRIVATE KEY-----\n"
            r.add("igor.github.api-url") { "http://127.0.0.1:${s.address.port}" }
            r.add("igor.github.app.id") { "42" }
            r.add("igor.github.app.private-key") { pem }
            r.add("igor.public-url") { "https://igor.test" }
            for (p in listOf("igor.ci.poll-ms", "igor.integrations.sync-ms", "igor.github-releases.poll-ms")) r.add(p) { "3600000" }
        }
        @JvmStatic @AfterAll fun stop() { server?.stop(0); server = null }
    }

    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var github: GithubReleases
    @Autowired lateinit var wipe: Wipe
    private lateinit var ci: String
    private val content = "0123456789".toByteArray()
    private val sha = sha256(content.inputStream())

    @BeforeEach
    fun setup() {
        wipe.all(); calls.clear(); status = 201; existing = null
        storage("main", "PRIMARY")
        ci = send("POST", "/api/ci-tokens", admin, """{"name":"t","channels":["NIGHTLY","TESTING","RELEASE"]}""").second["token"].asText()
    }

    private fun build(version: String, channel: String, device: String = "raspberry-pi-5", repo: String = "OpenHD/OpenHD-ImageBuilder"): UUID {
        val r = send("POST", "/api/ci/releases", ci, jsonOf("version" to version, "channel" to channel, "branch" to "dev-release", "build" to "1-1",
            "commit" to COMMIT, "buildUrl" to "https://github.com/$repo/actions/runs/1"))
        assertEquals(200, r.first, r.second.toString())
        val id = r.second["id"].asText(); val file = "openhd-$version-$device.img.xz"
        val f = send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to file, "size" to 10, "sha256" to sha, "extractSize" to 20,
            "extractSha256" to sha, "name" to "Image", "device" to device, "build" to "1-1"))
        assertEquals(200, f.first, f.second.toString())
        memory.bucket("main").files[releases.findById(UUID.fromString(id)).get().files.single { it.filename == file }.objectKey] = content
        val p = send("POST", "/api/ci/releases/$id/publish", ci, jsonOf("files" to listOf(f.second["file"]["id"].asText())))
        assertEquals(200, p.first, p.second.toString())
        return UUID.fromString(id)
    }
    private fun path(id: UUID) = "/api/release-targets/${releases.findById(id).get().targetId}/stages/$id"
    private fun tick(id: UUID, on: Boolean) = send("PUT", "${path(id)}/github", admin, jsonOf("on" to on)).also { assertEquals(200, it.first, it.second.toString()) }.second
    private fun sent(i: Int) = ObjectMapper().readTree(calls[i].second)

    @Test
    fun `nothing goes to GitHub without the tick`() {
        build("3.0.0-rc1", "TESTING"); build("3.0.0", "RELEASE")
        github.syncAll()
        assertEquals(emptyList<Pair<String, String>>(), calls.toList())
    }

    @Test
    fun `a release candidate becomes a pre-release, later files are added, and it goes when the tick does`() {
        val id = build("3.0.0-rc1", "TESTING")
        val view = tick(id, true)
        assertTrue(view["github"].asBoolean()); assertTrue(view["githubUrl"].asText().startsWith("https://github.com/"))
        assertEquals("POST ", calls.single().first)
        sent(0).let {
            assertEquals("3.0.0-rc1", it["tag_name"].asText()); assertEquals(COMMIT, it["target_commitish"].asText())
            assertTrue(it["prerelease"].asBoolean()); assertFalse(it["draft"].asBoolean()); assertEquals("false", it["make_latest"].asText())
            val file = releases.findById(id).get().files.single()
            assertTrue("https://igor.test/download/file/${file.id}/${file.filename}" in it["body"].asText())
            assertTrue(sha in it["body"].asText())
        }
        github.syncAll()
        assertEquals(1, calls.size, "unchanged: GitHub is not asked again")
        build("3.0.0-rc1", "TESTING", "x20"); github.syncAll()
        assertEquals("PATCH /9", calls[1].first); assertTrue("-x20.img.xz" in sent(1)["body"].asText())
        assertFalse(tick(id, false)["github"].asBoolean())
        assertEquals("DELETE /9", calls[2].first)
        github.syncAll(); assertEquals(3, calls.size)
    }

    @Test
    fun `the final version is a normal release, and withdrawing a stage removes it`() {
        val fin = build("3.0.0", "RELEASE"); tick(fin, true)
        assertFalse(sent(0)["prerelease"].asBoolean()); assertEquals("legacy", sent(0)["make_latest"].asText())
        val rc = build("3.1.0-rc1", "TESTING"); tick(rc, true)
        val gone = send("POST", "${path(rc)}/withdraw", admin, "{}")
        assertEquals(200, gone.first); assertEquals("WITHDRAWN", gone.second["state"].asText())
        assertEquals("DELETE /9", calls.last().first)
        assertEquals(409, send("PUT", "${path(rc)}/github", admin, jsonOf("on" to true)).first)
    }

    @Test
    fun `a refusal is shown and tried again`() {
        val id = build("3.0.0-rc1", "TESTING"); status = 403
        val view = tick(id, true)
        assertTrue("Contents: write" in view["githubError"].asText(), view.toString()); assertTrue(view["githubUrl"].isNull)
        status = 201; github.syncAll()
        releases.findById(id).get().let { assertEquals(9, it.githubId); assertEquals(null, it.githubError) }
    }

    @Test
    fun `only its own release is taken over, and only repositories of the organisation are written to`() {
        val id = build("3.0.0-rc1", "TESTING"); existing = "made by hand"
        assertTrue("did not make" in tick(id, true)["githubError"].asText())
        assertTrue(calls.none { it.first.startsWith("PATCH") })
        existing = "<!-- igor:$id -->"; github.syncAll()
        assertEquals("PATCH /9", calls.last().first)
        calls.clear()
        val other = build("3.2.0-rc1", "TESTING", repo = "somebody/fork")
        assertTrue("does not belong" in tick(other, true)["githubError"].asText()); assertTrue(calls.isEmpty())
    }

    @Test
    fun `testers cannot set it`() {
        val id = build("3.0.0-rc1", "TESTING")
        assertTrue(send("PUT", "${path(id)}/github", null, jsonOf("on" to true)).first in listOf(401, 403))
        assertTrue(send("PUT", "${path(id)}/github", ci, jsonOf("on" to true)).first in listOf(401, 403))
        assertTrue(calls.isEmpty())
    }
}
