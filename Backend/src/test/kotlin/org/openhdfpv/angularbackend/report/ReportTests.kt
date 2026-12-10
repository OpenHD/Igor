package org.openhdfpv.angularbackend.report

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.security.JwtUtil
import org.openhdfpv.angularbackend.tester.*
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
import java.time.Duration
import java.time.Instant
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertTrue

/** Like FakeFiles, but deleting can be made to fail */
class FlakyFiles : TesterFileStore {
    val stored = mutableMapOf<String, ByteArray>()
    var failDelete = false
    var off = false
    override val enabled get() = !off
    override fun put(key: String, file: java.nio.file.Path) { stored[key] = java.nio.file.Files.readAllBytes(file) }
    override fun get(key: String) = stored.getValue(key).inputStream()
    override fun delete(key: String) { if (failDelete) error("S3 is away"); stored.remove(key) }
}

/** Diagnostic reports, from a device without an account to the team, over real HTTP. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@TestPropertySource(properties = ["igor.reports.max-mb=1"])
@Import(ReportTests.Config::class)
class ReportTests {
    @TestConfiguration
    class Config { @Bean @Primary fun files() = FlakyFiles() }
    @Autowired lateinit var store: FlakyFiles
    @Autowired lateinit var reports: DiagnosticReportRepository
    @Autowired lateinit var service: ReportService
    @Autowired lateinit var testerService: TesterService
    @Autowired lateinit var invites: TesterInviteRepository
    @Autowired lateinit var testers: TesterRepository
    @Autowired lateinit var users: UserPersistenceRepository
    @Autowired lateinit var jwt: JwtUtil
    @Autowired lateinit var json: JsonMapper
    @Value("\${local.server.port}") var port = 0
    private val http = HttpClient.newHttpClient()
    private lateinit var admin: String
    private lateinit var user: String

    @BeforeEach
    fun start() {
        reports.deleteAll(); store.stored.clear(); store.failDelete = false; store.off = false; users.deleteAll(); testers.deleteAll(); invites.deleteAll()
        admin = jwt.generateToken(UserPrincipal(users.save(User("admin", "x", mutableSetOf(Role.ADMIN)))))
        user = jwt.generateToken(UserPrincipal(users.save(User("user", "x", mutableSetOf(Role.USER)))))
    }

    private fun send(method: String, path: String, body: String? = null, jwt: String? = null, headers: Map<String, String> = emptyMap(),
                     bytes: ByteArray? = null): HttpResponse<String> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path"))
            .header("Content-Type", if (bytes != null) "application/octet-stream" else "application/json")
            .method(method, bytes?.let { HttpRequest.BodyPublishers.ofByteArray(it) } ?: body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody())
            // Each test its own address, so that the limit per address does not mix them
            .header("X-Forwarded-For", "10.0.0.${(1..250).random()}")
        jwt?.let { r.header("Authorization", "Bearer $it") }
        headers.forEach { (k, v) -> r.header(k, v) }
        return http.send(r.build(), HttpResponse.BodyHandlers.ofString())
    }
    private fun read(r: HttpResponse<String>): JsonNode = json.readTree(r.body())

    private fun manifest(signature: String = "Segfault at 0x7f3a12 in /usr/local/bin/openhd (pid 1234)", text: String = "Picture froze", extra: String = "") = """
        {"format":1,"source":"qopenhd","app":{"name":"QOpenHD","version":"2.6.4"},"openhd":"2.6.4","side":"ground",
         "platform":{"board":"rpi4","os":"OpenHD 2.6.4","kernel":"6.1.21"},"hardware":{"wifi":["rtl8812au"],"camera":["imx477"]},
         "crash":true,"signature":"$signature","text":"$text","files":[{"name":"journal-ground.txt","size":1200,"what":"log"}]$extra}"""

    @Test
    fun `a device without account sends a report and its archive, the person sees the state`() {
        val r = send("POST", "/api/reports", manifest())
        assertEquals(200, r.statusCode(), r.body())
        val code = read(r)["code"].asString()
        val key = read(r)["key"].asString()
        assertTrue(code.matches(Regex("[A-Z2-9]{10}")))
        assertEquals("/report/$code", read(r)["status"].asString())

        // Without or with a wrong key: no upload
        assertEquals(403, send("PUT", "/api/reports/$code/bundle", bytes = byteArrayOf(1, 2, 3)).statusCode())
        assertEquals(403, send("PUT", "/api/reports/$code/bundle", bytes = byteArrayOf(1, 2, 3), headers = mapOf(ReportController.KEY to "nope")).statusCode())
        assertEquals(204, send("PUT", "/api/reports/$code/bundle?name=../../report.tar.gz", bytes = byteArrayOf(1, 2, 3), headers = mapOf(ReportController.KEY to key)).statusCode())
        // Only once
        assertEquals(409, send("PUT", "/api/reports/$code/bundle", bytes = byteArrayOf(4), headers = mapOf(ReportController.KEY to key)).statusCode())
        val saved = reports.findByCode(code)!!
        assertEquals("report.tar.gz", saved.bundleName)
        assertEquals(3, saved.bundleSize)

        val state = read(send("GET", "/api/reports/${code.lowercase()}"))
        assertEquals("NEW", state["state"].asString())
        assertTrue(state["bundle"].asBoolean())
        // Nothing of the text or the files for whoever has the code
        assertFalse("froze" in state.toString())
        assertEquals(404, send("GET", "/api/reports/AAAAAAAAAA").statusCode())
    }

    @Test
    fun `bad manifests are refused`() {
        assertEquals(400, send("POST", "/api/reports", manifest().replace("\"qopenhd\"", "\"<script>\"")).statusCode())
        assertEquals(400, send("POST", "/api/reports", manifest().replace("\"ground\"", "\"moon\"")).statusCode())
        assertEquals(400, send("POST", "/api/reports", manifest(signature = "", text = "").replace("\"crash\":true", "\"crash\":false")).statusCode())
        assertEquals(400, send("POST", "/api/reports", manifest(text = "x".repeat(4001))).statusCode())
        assertEquals(400, send("POST", "/api/reports", manifest().replace("\"format\":1", "\"format\":2")).statusCode())
        assertEquals(400, send("POST", "/api/reports", "[1]").statusCode())
        assertEquals(413, send("POST", "/api/reports", manifest(extra = ",\"pad\":\"${"x".repeat(20_000)}\"")).statusCode())
    }

    @Test
    fun `what Igor stores is what it read, so odd types cannot break the team pages`() {
        val r = send("POST", "/api/reports", manifest().replace("\"text\":\"Picture froze\"", "\"text\":123,\"extra\":{\"deep\":[1,2,3]}"))
        assertEquals(200, r.statusCode(), r.body())
        val m = read(send("GET", "/api/tester-team/reports", jwt = admin)).toList().single()["manifest"]
        assertTrue(m["text"].isString)
        assertEquals("123", m["text"].asString())
        assertFalse(m.has("extra"))
    }

    @Test
    fun `a big body is refused before it is parsed`() {
        val nested = "[".repeat(5000) + "]".repeat(5000)
        assertEquals(413, send("POST", "/api/reports", """{"format":1,"x":$nested,"pad":"${"y".repeat(15000)}"}""").statusCode())
    }

    @Test
    fun `when the archive cannot be deleted the report stays and the team is told`() {
        val r = read(send("POST", "/api/reports", manifest()))
        send("PUT", "/api/reports/${r["code"].asString()}/bundle", bytes = byteArrayOf(1), headers = mapOf(ReportController.KEY to r["key"].asString()))
        val id = reports.findByCode(r["code"].asString())!!.id
        store.failDelete = true
        assertEquals(503, send("DELETE", "/api/tester-team/reports/$id", jwt = admin).statusCode())
        assertEquals(1, reports.count())
        store.failDelete = false
        assertEquals(204, send("DELETE", "/api/tester-team/reports/$id", jwt = admin).statusCode())
        assertTrue(store.stored.isEmpty())
    }

    @Test
    fun `old reports with archives stay while files are switched off`() {
        val r = read(send("POST", "/api/reports", manifest()))
        send("PUT", "/api/reports/${r["code"].asString()}/bundle", bytes = byteArrayOf(1), headers = mapOf(ReportController.KEY to r["key"].asString()))
        reports.findByCode(r["code"].asString())!!.also { it.createdAt = Instant.now() - Duration.ofDays(400); reports.save(it) }
        store.off = true
        service.cleanup(Instant.now())
        assertEquals(1, reports.count())
        store.off = false
        service.cleanup(Instant.now())
        assertEquals(0, reports.count())
    }

    @Test
    fun `archives are limited in size`() {
        val r = read(send("POST", "/api/reports", manifest()))
        val big = ByteArray(1024 * 1024 + 1)
        assertEquals(413, send("PUT", "/api/reports/${r["code"].asString()}/bundle", bytes = big, headers = mapOf(ReportController.KEY to r["key"].asString())).statusCode())
        assertTrue(store.stored.isEmpty())
    }

    @Test
    fun `the same fault on other devices is one group, and follows what the team decided`() {
        val first = read(send("POST", "/api/reports", manifest()))
        val second = read(send("POST", "/api/reports", manifest(signature = "Segfault at 0x55aa00 in /usr/bin/openhd (pid 99)")))
        val other = read(send("POST", "/api/reports", manifest(signature = "Camera imx477 not found")))
        assertEquals(1, second["similar"].asInt())
        assertEquals(0, other["similar"].asInt())
        assertEquals(ReportService.fingerprint("qopenhd", "x at 0x1 in /a/openhd (pid 2)"), ReportService.fingerprint("qopenhd", "x at 0x99 in /c/d/openhd (pid 7)"))
        assertNotEquals(ReportService.fingerprint("qopenhd", "x"), ReportService.fingerprint("openhd", "x"))

        val groups = read(send("GET", "/api/tester-team/reports/groups", jwt = admin)).toList()
        assertEquals(listOf(2, 1), groups.map { it["count"].asInt() }.sortedDescending())

        // The team links one to a problem, for the whole group
        val id = reports.findByCode(first["code"].asString())!!.id
        val changed = send("PATCH", "/api/tester-team/reports/$id?all=true", """{"problem":"r1733800000000","fixedIn":"2.6.5"}""", jwt = admin)
        assertEquals(200, changed.statusCode(), changed.body())
        assertEquals("LINKED", read(send("GET", "/api/reports/${second["code"].asString()}"))["state"].asString())
        assertEquals("r1733800000000", read(send("GET", "/api/reports/${second["code"].asString()}"))["problem"].asString())
        assertEquals("NEW", read(send("GET", "/api/reports/${other["code"].asString()}"))["state"].asString())

        // A new report of a known fault joins it at once
        val later = read(send("POST", "/api/reports", manifest(signature = "Segfault at 0x1 in /x/openhd (pid 5)")))
        val state = read(send("GET", "/api/reports/${later["code"].asString()}"))
        assertEquals("LINKED", state["state"].asString())
        assertEquals("2.6.5", state["fixedIn"].asString())

        // An address the team noted is not shown outside
        send("PATCH", "/api/tester-team/reports/$id", """{"problem":"https://internal.example/x"}""", jwt = admin)
        assertEquals("", read(send("GET", "/api/reports/${first["code"].asString()}"))["problem"].asString())
    }

    @Test
    fun `only admins see reports and archives`() {
        val r = read(send("POST", "/api/reports", manifest()))
        send("PUT", "/api/reports/${r["code"].asString()}/bundle", bytes = "secret log".toByteArray(), headers = mapOf(ReportController.KEY to r["key"].asString()))
        val id = reports.findByCode(r["code"].asString())!!.id
        assertEquals(401, send("GET", "/api/tester-team/reports").statusCode())
        assertEquals(403, send("GET", "/api/tester-team/reports", jwt = user).statusCode())
        assertEquals(403, send("GET", "/api/tester-team/reports/$id/bundle", jwt = user).statusCode())
        val list = read(send("GET", "/api/tester-team/reports", jwt = admin)).toList()
        assertEquals("Picture froze", list.single()["manifest"]["text"].asString())
        val bundle = send("GET", "/api/tester-team/reports/$id/bundle", jwt = admin)
        assertEquals("secret log", bundle.body())
        assertTrue(bundle.headers().firstValue("Content-Disposition").get().startsWith("attachment"))

        assertEquals(204, send("DELETE", "/api/tester-team/reports/$id", jwt = admin).statusCode())
        assertTrue(store.stored.isEmpty())
        assertEquals(0, reports.count())
    }

    @Test
    fun `a tester who sends one is known to the team`() {
        testerService.invite(InviteRequest("Field"), "admin")
        val token = testerService.join(JoinRequest(invites.findAll().first().code, "Alex")).token
        send("POST", "/api/reports", manifest(), headers = mapOf(TesterController.HEADER to token))
        send("POST", "/api/reports", manifest(), headers = mapOf(TesterController.HEADER to "igor_t_wrong"))
        val list = read(send("GET", "/api/tester-team/reports", jwt = admin)).toList()
        assertEquals(1, list.count { !it["tester"].isNull })
    }

    @Test
    fun `old reports go, those of open problems stay`() {
        fun make(state: ReportState, days: Long) {
            val code = read(send("POST", "/api/reports", manifest()))["code"].asString()
            reports.findByCode(code)!!.also { it.state = state; it.createdAt = Instant.now() - Duration.ofDays(days); reports.save(it) }
        }
        make(ReportState.NEW, 100); make(ReportState.NEW, 10); make(ReportState.LINKED, 400); make(ReportState.FIXED, 40); make(ReportState.IGNORED, 5)
        service.cleanup(Instant.now())
        assertEquals(setOf(ReportState.NEW, ReportState.LINKED, ReportState.IGNORED), reports.findAll().map { it.state }.toSet())
        assertEquals(3, reports.count())
    }
}
