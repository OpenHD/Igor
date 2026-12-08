package org.openhdfpv.angularbackend.release

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.security.JwtUtil
import org.openhdfpv.angularbackend.user.*
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.context.annotation.Primary
import org.springframework.test.context.ActiveProfiles
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class FakeStore : ImageStore {
    val files = mutableMapOf<String, StoredFile>()
    var broken = false
    override val enabled = true
    override fun upload(key: String, size: Long, sha256: String) = Upload("https://upload.invalid/$key", emptyMap())
    override fun inspect(key: String) = files[key]
    override fun delete(key: String) { check(!broken); files.remove(key) }
    override fun downloadUrl(key: String) = "https://images.invalid/$key"
    override fun owns(url: String) = url.startsWith("https://images.invalid/")
    override fun exists(url: String) = url.removePrefix("https://images.invalid/") in files
}

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@Import(ReleaseTests.Config::class)
class ReleaseTests {
    @TestConfiguration
    class Config { @Bean @Primary fun store() = FakeStore() }

    @Value("\${local.server.port}") var port = 0
    @Autowired lateinit var store: FakeStore
    @Autowired lateinit var users: UserPersistenceRepository
    @Autowired lateinit var jwt: JwtUtil
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var images: BuildImagesRepository
    @Autowired lateinit var cleanup: ReleaseCleanup
    private val http = HttpClient.newHttpClient()
    private lateinit var admin: String
    private lateinit var user: String
    private lateinit var ci: String
    private val sha = "a".repeat(64)

    private fun send(method: String, path: String, token: String?, body: String? = null): Pair<Int, JsonNode> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path")).header("Content-Type", "application/json")
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody())
        token?.let { r.header("Authorization", "Bearer $it") }
        val answer = http.send(r.build(), HttpResponse.BodyHandlers.ofString())
        return answer.statusCode() to ObjectMapper().readTree(answer.body().ifEmpty { "null" })
    }

    private fun token(vararg channels: Channel): JsonNode =
        send("POST", "/api/ci-tokens", admin, """{"name":"t","channels":[${channels.joinToString { "\"$it\"" }}]}""").also { assertEquals(200, it.first) }.second

    private fun create(version: String, channel: String = "NIGHTLY", token: String = ci) =
        send("POST", "/api/ci/releases", token, """{"version":"$version","channel":"$channel"}""")

    private fun add(id: String, filename: String) = send("POST", "/api/ci/releases/$id/files", ci,
        """{"filename":"$filename","size":10,"sha256":"$sha","extractSize":20,"extractSha256":"$sha","name":"Image","category":"Pi"}""")

    private fun uploaded(id: String, filename: String) {
        add(id, filename).also { assertEquals(200, it.first, it.second.toString()) }
        val key = releases.findById(UUID.fromString(id)).get().files.single { it.filename == filename }.objectKey
        store.files[key] = StoredFile(10, sha)
    }

    private fun publish(id: String) = send("POST", "/api/ci/releases/$id/publish", ci).first

    private fun published(version: String, file: String = "$version.img.xz"): String {
        val id = create(version).second["id"].asText()
        uploaded(id, file)
        assertEquals(200, publish(id))
        return id
    }

    private fun listed(channel: String) = send("GET", "/image_lists/$channel", null).second["os_list"]
        ?.flatMap { it["subitems"].map { i -> i["url"].asText().substringAfterLast('/') } } ?: emptyList()

    @BeforeEach
    fun setup() {
        store.broken = false
        releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).forEach { send("DELETE", "/api/releases/${it.id}", adminToken()) }
        store.files.clear()
        admin = adminToken()
        user = jwt.generateToken(UserPrincipal(users.findByUsername("u") ?: users.save(User("u", "x", mutableSetOf(Role.USER)))))
        ci = token(Channel.NIGHTLY)["token"].asText()
    }

    private fun adminToken() =
        jwt.generateToken(UserPrincipal(users.findByUsername("a") ?: users.save(User("a", "x", mutableSetOf(Role.ADMIN)))))

    @Test
    fun `publishes to the image list`() {
        val id = create("1.0").second["id"].asText()
        uploaded(id, "openhd-1.0.img.xz")
        assertFalse("openhd-1.0.img.xz" in listed("nightly"))
        assertEquals(200, publish(id))
        assertTrue("openhd-1.0.img.xz" in listed("nightly"))
        assertEquals(409, publish(id))
        assertEquals(409, create("1.0").first)
    }

    @Test
    fun `refuses missing and damaged uploads`() {
        val id = create("1.1").second["id"].asText()
        assertEquals(400, publish(id))
        add(id, "x.img.xz")
        assertEquals(409, publish(id))
        val key = releases.findById(UUID.fromString(id)).get().files.single().objectKey
        store.files[key] = StoredFile(10, "b".repeat(64))
        assertEquals(409, publish(id))
        store.files[key] = StoredFile(10, sha)
        assertEquals(200, publish(id))
    }

    @Test
    fun `a repeated build continues its draft`() {
        val id = create("1.2").second["id"].asText()
        assertEquals(id, create("1.2").second["id"].asText())
        uploaded(id, "y.img.xz")
        uploaded(id, "y.img.xz")
        assertEquals(1, releases.findById(UUID.fromString(id)).get().files.size)
    }

    @Test
    fun `file names are unique and harmless`() {
        published("1.3", "same.img.xz")
        val id = create("1.4").second["id"].asText()
        assertEquals(409, add(id, "SAME.img.xz").first)
        for (bad in listOf("../x", "a/b", "a b", ".hidden", "")) assertEquals(400, add(id, bad).first, bad)
        for (bad in listOf("../x", "a/b", "")) assertEquals(400, create(bad).first, bad)
    }

    @Test
    fun `tokens can only publish to their channels`() {
        assertEquals(403, create("2.0", "RELEASE").first)
        val id = create("2.1").second["id"].asText()
        val other = token(Channel.TESTING)["token"].asText()
        for ((method, path) in listOf("GET" to "", "POST" to "/publish")) assertEquals(403, send(method, "/api/ci/releases/$id$path", other).first)
        assertEquals(401, send("GET", "/api/user", ci).first)
        assertEquals(401, send("GET", "/api/releases", ci).first)
        assertEquals(401, send("GET", "/api/ci-tokens", ci).first)
        assertTrue("errors" in send("POST", "/graphql", ci, """{"query":"{ images { id } }"}""").second.toString())
    }

    @Test
    fun `only admins manage tokens and releases`() {
        for (path in listOf("/api/ci-tokens", "/api/releases")) {
            assertEquals(401, send("GET", path, null).first)
            assertEquals(403, send("GET", path, user).first)
            assertEquals(200, send("GET", path, admin).first)
        }
        assertEquals(403, create("2.2", token = admin).first)
        val created = token(Channel.NIGHTLY)
        assertEquals(200, create("2.3", token = created["token"].asText()).first)
        assertFalse(created["token"].asText() in send("GET", "/api/ci-tokens", admin).second.toString())
        assertEquals(204, send("DELETE", "/api/ci-tokens/${created["id"].asText()}", admin).first)
        assertEquals(401, create("2.4", token = created["token"].asText()).first)
    }

    @Test
    fun `promotion moves the same file to another channel`() {
        val id = published("3.0")
        assertEquals(200, send("POST", "/api/releases/$id/promote", admin, """{"channel":"RELEASE"}""").first)
        assertFalse("3.0.img.xz" in listed("nightly"))
        assertTrue("3.0.img.xz" in listed("release"))
        // Not a nightly any more, so it is kept
        cleanup.run(Instant.now() + Duration.ofDays(999))
        assertTrue("3.0.img.xz" in listed("release"))
    }

    @Test
    fun `cleanup keeps new and the last nightlies`() {
        for (i in 1..5) published("4.$i")
        cleanup.run(Instant.now() + Duration.ofDays(29))
        assertEquals(5, store.files.size)
        store.broken = true
        cleanup.run(Instant.now() + Duration.ofDays(31))
        assertEquals(5, listed("nightly").size)
        store.broken = false
        cleanup.run(Instant.now() + Duration.ofDays(31))
        assertEquals(setOf("4.3.img.xz", "4.4.img.xz", "4.5.img.xz"), listed("nightly").toSet())
        assertEquals(3, store.files.size)
        assertEquals(3, images.findByIsDeletedFalse().count { i -> i.urls.any { store.owns(it.url) } })
    }
}
