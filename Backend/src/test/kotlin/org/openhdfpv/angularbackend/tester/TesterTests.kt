package org.openhdfpv.angularbackend.tester

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.security.JwtUtil
import org.openhdfpv.angularbackend.user.*
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** Invitations and what testers and the team may do, over real HTTP. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class TesterTests {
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
        users.deleteAll(); entries.deleteAll(); testers.deleteAll(); invites.deleteAll()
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
}
