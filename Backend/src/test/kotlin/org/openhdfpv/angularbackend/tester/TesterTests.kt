package org.openhdfpv.angularbackend.tester

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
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
import org.springframework.test.context.TestPropertySource
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class FakeFiles : TesterFileStore {
    val stored = mutableMapOf<String, ByteArray>()
    override val enabled = true
    override fun put(key: String, file: Path) { stored[key] = Files.readAllBytes(file) }
    override fun get(key: String) = stored.getValue(key).inputStream()
    override fun delete(key: String) { stored.remove(key) }
}

/** Invitations and what testers and the team may do, over real HTTP. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@TestPropertySource(properties = ["igor.tester.max-file-mb=1"])
@Import(TesterTests.Config::class)
class TesterTests {
    @TestConfiguration
    class Config { @Bean @Primary fun files() = FakeFiles() }
    @Autowired lateinit var store: FakeFiles
    @Autowired lateinit var files: TesterFileRepository
    @Autowired lateinit var fileService: TesterFileService

    @Value("\${local.server.port}") var port = 0
    @Autowired lateinit var users: UserPersistenceRepository
    @Autowired lateinit var jwt: JwtUtil
    @Autowired lateinit var json: JsonMapper
    @Autowired lateinit var invites: TesterInviteRepository
    @Autowired lateinit var testers: TesterRepository
    @Autowired lateinit var entries: TesterEntryRepository
    private val http = HttpClient.newHttpClient()
    private lateinit var admin: String
    private lateinit var user: String
    private lateinit var a: String
    private lateinit var b: String

    @BeforeEach
    fun start() {
        users.deleteAll(); entries.deleteAll(); files.deleteAll(); store.stored.clear(); testers.deleteAll(); invites.deleteAll()
        admin = jwt.generateToken(UserPrincipal(users.save(User("admin", "x", mutableSetOf(Role.ADMIN)))))
        user = jwt.generateToken(UserPrincipal(users.save(User("user", "x", mutableSetOf(Role.USER)))))
        // Joining is limited per minute, so not over HTTP for every test
        fun tester(name: String) = service.join(JoinRequest(invites.findAll().first().code, name)).token
        service.invite(InviteRequest("Telegram"), "admin")
        a = tester("Alex"); b = tester("Bo")
    }
    @Autowired lateinit var service: TesterService

    private fun send(method: String, path: String, body: String? = null, tester: String? = null, jwt: String? = null): HttpResponse<String> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path")).header("Content-Type", "application/json")
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody())
        tester?.let { r.header(TesterController.HEADER, it) }
        jwt?.let { r.header("Authorization", "Bearer $it") }
        return http.send(r.build(), HttpResponse.BodyHandlers.ofString())
    }
    private fun put(kind: String, ref: String, body: String, tester: String? = null, jwt: String? = null) =
        send("PUT", if (jwt != null) "/api/tester-team/entries" else "/api/tester/entries", """{"kind":"$kind","ref":"$ref","body":$body}""", tester, jwt).statusCode()
    private fun list(tester: String): List<JsonNode> = json.readTree(send("GET", "/api/tester/entries", tester = tester).body()).toList()

    private val used = """{"air":{"id":"a1","side":"air","device":"X20","modules":["?"],"camera":"?","version":"12","picture":"p"},""" +
        """"ground":{"id":"g1","side":"ground","device":"Rock 5","modules":["?"],"camera":"","version":"12","picture":"p"}}"""
    private val report = """{"used":$used,"area":"radio","areas":["radio"],"text":"Broken","harm":"flight","flight":true,"evil":"x"}"""
    private val id = "r1765270000000-abc"

    @Test
    fun `join needs a valid invitation and a fair name`() {
        val invite = invites.findAll().first()
        fun join(code: String, name: String) = send("POST", "/api/tester/join", """{"code":"$code","name":"$name"}""")
        assertEquals(404, join("wrong", "Cleo").statusCode())
        assertEquals(400, join(invite.code, "Open HD Team").statusCode())
        assertEquals(400, join(invite.code, " ").statusCode())
        val token = json.readTree(join(invite.code, "Cleo").body())["token"].asString()
        assertEquals(200, send("GET", "/api/tester/entries", tester = token).statusCode())
        assertEquals(3, invites.findAll().first().joined)
        assertFalse(testers.findAll().any { token in it.hash })
        invite.expiresAt = Instant.now().minusSeconds(1); invites.save(invite.also { it.joined = 3 })
        assertEquals(404, join(invite.code, "Dana").statusCode())
        repeat(10) { join("guess$it", "x") }
        assertEquals(429, join("guess", "x").statusCode())
    }

    @Test
    fun `a report is seen by others but changed only by its tester`() {
        assertEquals(204, put("REPORT", id, report, a))
        val seen = list(b).single()
        assertEquals("Alex", seen["name"].asString()); assertFalse(seen["mine"].asBoolean())
        assertEquals("Broken", seen["body"]["text"].asString()); assertFalse(seen["body"].has("evil"))
        assertTrue(list(a).single()["mine"].asBoolean())
        assertEquals(409, put("REPORT", id, report, b))
        assertEquals(204, send("DELETE", "/api/tester/entries?kind=REPORT&ref=$id", tester = b).statusCode())
        assertEquals(1, entries.count())
        assertEquals(204, put("REPORT", id, report.replace("Broken", "Changed"), a))
        assertEquals("Changed", list(b).single()["body"]["text"].asString())
        assertEquals(204, send("DELETE", "/api/tester/entries?kind=REPORT&ref=$id", tester = a).statusCode())
        assertEquals(0, entries.count())
    }

    @Test
    fun `everything that could break the pages of others is refused`() {
        for (bad in listOf("{}", "[]", "5", """{"used":{},"area":"radio","text":"x"}""", report.replace("radio", "evil"),
            report.replace("\"flight\",", "\"evil\","), report.replace("[\"?\"]", "null"), report.replace("Broken", ""), report.replace("Broken", "x".repeat(25_000)))) {
            assertEquals(400, put("REPORT", id, bad, a), bad.take(100))
        }
        assertEquals(400, put("REPORT", "q1765270000000", report, a))
        assertEquals(400, put("EVIL", id, report, a))
        assertEquals(400, put("POST", "t1765270000000", """{"problem":"x","kind":"evil","text":"","used":$used}""", a))
        assertEquals(0, entries.count())
    }

    @Test
    fun `only admins act for the team`() {
        val state = """{"status":"fixed"}"""
        assertEquals(403, put("STATE", id, state, a))
        assertEquals(401, put("STATE", id, state))
        assertEquals(403, put("STATE", id, state, jwt = user))
        assertEquals(403, put("WORKS", "k", """{"used":$used}""", jwt = admin))
        assertEquals(204, put("STATE", id, state, jwt = admin))
        assertEquals("OpenHD Team", list(a).single()["name"].asString())
        for (path in listOf("invites", "testers", "entries")) {
            assertEquals(401, send("GET", "/api/tester-team/$path", tester = a).statusCode())
            assertEquals(403, send("GET", "/api/tester-team/$path", jwt = user).statusCode())
            assertEquals(200, send("GET", "/api/tester-team/$path", jwt = admin).statusCode())
        }
    }

    @Test
    fun `without joining nothing is seen`() {
        assertEquals(401, send("GET", "/api/tester/entries").statusCode())
        assertEquals(401, send("GET", "/api/tester/entries", tester = "igor_t_x").statusCode())
        assertEquals(401, send("DELETE", "/api/tester/me").statusCode())
        // An account of Igor is no tester, but versions are public
        assertEquals(401, send("GET", "/api/tester/entries", jwt = admin).statusCode())
        assertEquals(200, send("GET", "/api/tester/versions").statusCode())
    }

    @Test
    fun `leaving or being removed deletes everything`() {
        put("WORKS", "k", """{"used":$used}""", a); put("WORKS", "k", """{"used":$used}""", a); put("WORKS", "k", """{"used":$used}""", b)
        assertEquals(2, entries.count())
        assertEquals(204, send("DELETE", "/api/tester/me", tester = a).statusCode())
        assertEquals(401, send("GET", "/api/tester/entries", tester = a).statusCode())
        assertEquals(1, entries.count())
        val bo = testers.findAll().single().id
        assertEquals(204, send("DELETE", "/api/tester-team/testers/$bo", jwt = admin).statusCode())
        assertEquals(0, entries.count()); assertEquals(401, send("GET", "/api/tester/entries", tester = b).statusCode())
    }

    private fun upload(name: String, content: ByteArray, tester: String?): HttpResponse<String> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port/api/tester/files?name=$name")).POST(HttpRequest.BodyPublishers.ofByteArray(content))
        tester?.let { r.header(TesterController.HEADER, it) }
        return http.send(r.build(), HttpResponse.BodyHandlers.ofString())
    }
    private fun uploaded(name: String, content: String, tester: String): String =
        json.readTree(upload(name, content.toByteArray(Charsets.ISO_8859_1), tester).also { assertEquals(200, it.statusCode(), it.body()) }.body())["id"].asString()
    private val jpeg = "\u00ff\u00d8\u00ff picture"
    private fun with(vararg ids: String) = report.replace("\"evil\":\"x\"", "\"files\":[${ids.joinToString { """{"id":"$it","name":"fake","type":"IMAGE"}""" }}]")

    @Test
    fun `photos are for everyone, logs only for the team`() {
        val photo = uploaded("a.jpg", jpeg, a); val log = uploaded("openhd.log", "secret", a)
        assertEquals(204, put("REPORT", id, with(photo, log), a))
        fun names(entries: List<JsonNode>): List<String> = entries.single()["body"]["files"].toList().map { it["name"].asString()!! }
        assertEquals(listOf("a.jpg", "openhd.log"), names(list(a)))
        assertEquals(listOf("a.jpg"), names(list(b)))
        assertEquals(listOf("a.jpg", "openhd.log"), names(json.readTree(send("GET", "/api/tester-team/entries", jwt = admin).body()).toList()))
        fun get(file: String, tester: String? = null, jwt: String? = null) = send("GET", if (jwt != null) "/api/tester-team/files/$file" else "/api/tester/files/$file", tester = tester, jwt = jwt)
        assertEquals(200, get(photo, b).statusCode()); assertEquals(404, get(log, b).statusCode())
        assertEquals("secret", get(log, a).body()); assertEquals("secret", get(log, jwt = admin).body())
        assertEquals(403, get(log, jwt = user).statusCode()); assertEquals(401, get(photo).statusCode())
        assertTrue(get(photo, b).headers().firstValue("Content-Disposition").get().startsWith("attachment"))
    }

    @Test
    fun `files are checked`() {
        assertEquals(401, upload("a.jpg", jpeg.toByteArray(), null).statusCode())
        assertEquals(413, upload("a.log", ByteArray(1024 * 1024 + 1), a).statusCode())
        assertEquals(400, upload("a.log", ByteArray(0), a).statusCode())
        uploaded("page.jpg", "<html><script>", a); uploaded("..%2F..%2Fevil.log", "x", a)
        assertEquals(setOf("page.jpg" to FileType.OTHER, "evil.log" to FileType.LOG), files.findAll().map { it.name to it.type }.toSet())
        // Nobody attaches the files of others
        val log = uploaded("b.log", "x", b)
        assertEquals(204, put("REPORT", id, with(log), a))
        assertEquals(0, list(a).single()["body"]["files"].size())
    }

    @Test
    fun `files disappear with what they belong to`() {
        val one = uploaded("1.jpg", jpeg, a); val two = uploaded("2.jpg", jpeg, a); uploaded("draft.jpg", jpeg, a); uploaded("b.jpg", jpeg, b)
        put("REPORT", id, with(one, two), a)
        fileService.cleanup(Instant.now()); assertEquals(4, store.stored.size)
        send("DELETE", "/api/tester/entries?kind=REPORT&ref=$id", tester = a)
        assertEquals(2, store.stored.size)
        fileService.cleanup(Instant.now() + Duration.ofDays(8)); assertEquals(0, store.stored.size)
        uploaded("3.jpg", jpeg, a); send("DELETE", "/api/tester/me", tester = a)
        assertEquals(0, store.stored.size); assertEquals(0, files.count())
    }
}
