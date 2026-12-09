package org.openhdfpv.angularbackend.security

import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.user.Role
import org.openhdfpv.angularbackend.user.User
import org.openhdfpv.angularbackend.user.UserPersistenceRepository
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.InetSocketAddress
import java.net.URI
import java.net.URLDecoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Sign in with GitHub against a stand-in for GitHub. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class GithubLoginTests {
    @Value("\${local.server.port}") var port = 0
    @Autowired lateinit var users: UserPersistenceRepository
    @Autowired lateinit var jwt: JwtUtil
    private val http = HttpClient.newHttpClient()

    companion object {
        /** What the stand-in answers: code → person; who is in the organisation and in the team. */
        data class Person(val id: Long, val login: String, val member: Boolean, val team: Boolean)
        val people = mutableMapOf<String, Person>()
        private fun fakeGithub(): HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            fun reply(x: com.sun.net.httpserver.HttpExchange, status: Int, body: String) {
                x.sendResponseHeaders(status, body.toByteArray().size.toLong()); x.responseBody.use { it.write(body.toByteArray()) }
            }
            fun who(x: com.sun.net.httpserver.HttpExchange) = x.requestHeaders.getFirst("Authorization")?.removePrefix("Bearer tok-")?.let { people[it] }
            createContext("/login/oauth/access_token") { x ->
                val form = String(x.requestBody.readAllBytes()).split("&").associate { it.substringBefore("=") to URLDecoder.decode(it.substringAfter("="), Charsets.UTF_8) }
                if (form["client_secret"] != "secret" || form["code"] !in people) reply(x, 200, """{"error":"bad_verification_code"}""")
                else reply(x, 200, """{"access_token":"tok-${form["code"]}","scope":"read:org"}""")
            }
            createContext("/user") { x ->
                val p = who(x) ?: return@createContext reply(x, 401, "{}")
                if (x.requestURI.path == "/user") reply(x, 200, """{"id":${p.id},"login":"${p.login}"}""")
                else if (x.requestURI.path == "/user/memberships/orgs/OpenHD" && p.member) reply(x, 200, """{"state":"active","role":"member"}""")
                else reply(x, 404, """{"message":"Not Found"}""")
            }
            createContext("/orgs") { x ->
                val p = who(x)
                if (p != null && p.team && x.requestURI.path == "/orgs/OpenHD/teams/igor-admins/memberships/${p.login}") reply(x, 200, """{"state":"active"}""")
                else reply(x, 404, """{"message":"Not Found"}""")
            }
            // Started from a daemon thread, so its dispatcher is one too and never keeps the JVM alive (e.g. in processTestAot)
            val server = this
            Thread { server.start() }.apply { isDaemon = true; start(); join() }
        }
        private var fake: HttpServer? = null

        @JvmStatic @DynamicPropertySource
        fun github(r: DynamicPropertyRegistry) {
            val server = fake ?: fakeGithub().also { fake = it }
            val url = "http://127.0.0.1:${server.address.port}"
            r.add("igor.github.client-id") { "client" }
            r.add("igor.github.client-secret") { "secret" }
            r.add("igor.github.admin-team") { "igor-admins" }
            r.add("igor.github.web-url") { url }
            r.add("igor.github.api-url") { url }
        }

        @JvmStatic @AfterAll fun stop() { fake?.stop(0); fake = null }
    }

    @BeforeEach fun clean() { users.deleteAll(); people.clear() }

    private fun get(path: String, cookie: String? = null): HttpResponse<String> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path"))
        cookie?.let { r.header("Cookie", it) }
        return http.send(r.build(), HttpResponse.BodyHandlers.ofString())
    }

    /** Runs the whole round: start, "GitHub" answers with this code, callback. Returns where Igor sends the browser. */
    private fun signIn(code: String, next: String = "/test/team"): String {
        val start = get("/api/auth/github/start?next=$next")
        assertEquals(302, start.statusCode())
        val toGithub = start.headers().firstValue("Location").get()
        assertTrue(toGithub.contains("/login/oauth/authorize?client_id=client") && "read%3Aorg" in toGithub, toGithub)
        val state = toGithub.substringAfter("state=").substringBefore("&")
        val cookie = start.headers().allValues("Set-Cookie").first { it.startsWith("igor_github=") }.substringBefore(";")
        return get("/api/auth/github/callback?code=$code&state=$state", cookie).headers().firstValue("Location").get()
    }

    private fun token(location: String) = location.substringAfter("#token=", "").ifEmpty { null }

    @Test
    fun `team members become admins, other members users, others stay out`() {
        people["a"] = Person(1, "alice", member = true, team = true)
        people["b"] = Person(2, "bob", member = true, team = false)
        people["c"] = Person(3, "carol", member = false, team = false)

        val alice = signIn("a")
        assertTrue(alice.startsWith("/test/admin/login?next=%2Ftest%2Fteam#token="), alice)
        assertEquals("alice", jwt.extractUsername(token(alice)!!))
        assertEquals(setOf(Role.USER, Role.ADMIN), users.findByGithubId(1)!!.roles.toSet())

        assertNotNull(token(signIn("b")))
        assertEquals(setOf(Role.USER), users.findByGithubId(2)!!.roles.toSet())

        val carol = signIn("c")
        assertTrue("github=denied" in carol && token(carol) == null, carol)
        assertNull(users.findByGithubId(3))
    }

    @Test
    fun `roles follow GitHub at every sign-in, owner stays`() {
        people["a"] = Person(1, "alice", member = true, team = true)
        signIn("a")
        people["a"] = Person(1, "alice", member = true, team = false)
        signIn("a")
        assertEquals(setOf(Role.USER), users.findByGithubId(1)!!.roles.toSet())

        users.save(users.findByGithubId(1)!!.apply { updateRoles(setOf(Role.OWNER, Role.USER)) })
        people["a"] = Person(1, "alice", member = false, team = false)
        signIn("a")
        assertTrue(Role.OWNER in users.findByGithubId(1)!!.roles)

        people["b"] = Person(2, "bob", member = true, team = true)
        signIn("b")
        people["b"] = Person(2, "bob", member = false, team = true)
        assertTrue("github=denied" in signIn("b"))
        assertEquals(setOf(Role.USER), users.findByGithubId(2)!!.roles.toSet())
    }

    @Test
    fun `local accounts with the same name are not taken over`() {
        users.save(User("alice", "x", mutableSetOf(Role.OWNER)))
        people["a"] = Person(1, "alice", member = true, team = false)
        assertEquals("alice@github", jwt.extractUsername(token(signIn("a"))!!))
        assertEquals(setOf(Role.OWNER), users.findByUsername("alice")!!.roles.toSet())
        // Renamed on GitHub: same account, new name
        people["a"] = Person(1, "alice2", member = true, team = false)
        assertEquals("alice2", jwt.extractUsername(token(signIn("a"))!!))
        assertEquals(1, users.findAll().count { it.githubId == 1L })
    }

    @Test
    fun `answers without the matching cookie or state are refused`() {
        people["a"] = Person(1, "alice", member = true, team = true)
        val start = get("/api/auth/github/start")
        val state = start.headers().firstValue("Location").get().substringAfter("state=").substringBefore("&")
        assertTrue("github=expired" in get("/api/auth/github/callback?code=a&state=$state").headers().firstValue("Location").get())
        assertTrue("github=expired" in get("/api/auth/github/callback?code=a&state=x", "igor_github=y").headers().firstValue("Location").get())
        assertNull(users.findByGithubId(1))
        // The state is no login token
        val gql = HttpRequest.newBuilder(URI("http://localhost:$port/api/users/me")).header("Authorization", "Bearer ${URLDecoder.decode(state, Charsets.UTF_8)}").build()
        assertFalse(http.send(gql, HttpResponse.BodyHandlers.ofString()).statusCode() in 200..299)
    }

    @Test
    fun `next only leads to Igor's own pages`() {
        assertEquals("/test/team", GithubLoginController.safeNext("/test/team"))
        assertNull(GithubLoginController.safeNext("https://evil.example/test/"))
        assertNull(GithubLoginController.safeNext("//evil.example"))
        assertNotNull(get("/api/auth/github").body().takeIf { "\"enabled\":true" in it })
    }
}
