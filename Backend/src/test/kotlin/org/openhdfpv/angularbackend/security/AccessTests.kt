package org.openhdfpv.angularbackend.security

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.buildartefact.ImageEntity
import org.openhdfpv.angularbackend.buildartefact.ImageUrl
import org.openhdfpv.angularbackend.requeststats.IpUtils
import org.openhdfpv.angularbackend.requeststats.RequestRepository
import org.openhdfpv.angularbackend.user.Role
import org.openhdfpv.angularbackend.user.User
import org.openhdfpv.angularbackend.user.UserPersistenceRepository
import org.openhdfpv.angularbackend.user.UserPrincipal
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.security.crypto.password.PasswordEncoder
import org.springframework.test.context.ActiveProfiles
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Who may do what, checked over real HTTP. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
class AccessTests {
    @Value("\${local.server.port}") var port = 0
    @Value("\${jwt.secret}") lateinit var secret: String
    @Autowired lateinit var users: UserPersistenceRepository
    @Autowired lateinit var images: BuildImagesRepository
    @Autowired lateinit var requests: RequestRepository
    @Autowired lateinit var jwt: JwtUtil
    @Autowired lateinit var encoder: PasswordEncoder
    private val http = HttpClient.newHttpClient()
    private lateinit var user: User
    private lateinit var admin: User
    private lateinit var owner: User

    @BeforeEach
    fun accounts() {
        users.deleteAll()
        user = users.save(User("user", encoder.encode("pw")!!, mutableSetOf(Role.USER)))
        admin = users.save(User("admin", "x", mutableSetOf(Role.ADMIN)))
        owner = users.save(User("owner", "x", mutableSetOf(Role.OWNER)))
    }

    private fun token(u: User) = jwt.generateToken(UserPrincipal(u))

    private fun send(path: String, token: String? = null, body: String? = null, header: Pair<String, String>? = null): HttpResponse<String> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path")).header("Content-Type", "application/json")
        token?.let { r.header("Authorization", "Bearer $it") }
        header?.let { r.header(it.first, it.second) }
        body?.let { r.POST(HttpRequest.BodyPublishers.ofString(it)) }
        return http.send(r.build(), HttpResponse.BodyHandlers.ofString())
    }

    private fun graphql(u: User?, query: String): String =
        send("/graphql", u?.let { token(it) }, """{"query":"${query.replace("\"", "\\\"")}"}""").body()

    private fun assertDenied(answer: String) = assertTrue("FORBIDDEN" in answer || "UNAUTHORIZED" in answer, answer)
    private fun assertOk(answer: String) = assertTrue("errors" !in answer, answer)
    private fun roles(u: User) = users.findById(u.id!!).get().roles.toSet()

    @Test
    fun `only admins change content`() {
        fun create(name: String) = """mutation { createOsCategory(input: {name: "$name", description: "d", icon: "i"}) { id } }"""
        assertDenied(graphql(null, create("a")))
        assertDenied(graphql(user, create("b")))
        assertOk(graphql(user, "{ osCategories { name } }"))
        assertOk(graphql(admin, create("c")))
        assertOk(graphql(owner, create("d")))
    }

    @Test
    fun `admins cannot make themselves owner`() {
        assertDenied(graphql(admin, """mutation { updateUser(id: "${admin.id}", input: {roles: [ADMIN, OWNER]}) { id } }"""))
        assertEquals(setOf(Role.ADMIN), roles(admin))
        assertDenied(graphql(admin, """mutation { createUser(input: {username: "x", password: "password1", roles: [OWNER]}) { id } }"""))
        assertNull(users.findByUsername("x"))
    }

    @Test
    fun `admins cannot change owners`() {
        assertDenied(graphql(admin, """mutation { updateUser(id: "${owner.id}", input: {roles: [USER]}) { id } }"""))
        assertDenied(graphql(admin, """mutation { updateUser(id: "${owner.id}", input: {username: "y"}) { id } }"""))
        assertEquals(setOf(Role.OWNER), roles(owner))
    }

    @Test
    fun `admins still manage other users and owners everyone`() {
        assertOk(graphql(admin, """mutation { updateUser(id: "${user.id}", input: {roles: [USER, ADMIN]}) { id } }"""))
        assertEquals(setOf(Role.USER, Role.ADMIN), roles(user))
        assertOk(graphql(owner, """mutation { updateUser(id: "${admin.id}", input: {roles: [OWNER]}) { id } }"""))
    }

    @Test
    fun `the last owner stays owner`() {
        assertDenied(graphql(owner, """mutation { updateUser(id: "${owner.id}", input: {roles: [USER]}) { id } }"""))
        assertEquals(setOf(Role.OWNER), roles(owner))
    }

    @Test
    fun `only owners delete users`() {
        val delete = """mutation { deleteUser(id: "${user.id}") }"""
        assertDenied(graphql(admin, delete))
        assertTrue("true" in graphql(owner, delete))
        assertTrue(users.findById(user.id!!).isEmpty)
    }

    @Test
    fun `request log only for admins`() {
        for (path in listOf("/requests", "/requests/tor", "/api/stats", "/download/image/summary")) {
            assertEquals(401, send(path).statusCode(), path)
            assertEquals(403, send(path, token(user)).statusCode(), path)
            assertEquals(200, send(path, token(admin)).statusCode(), path)
        }
    }

    @Test
    fun `invalid tokens count as not logged in`() {
        val deleted = token(user)
        users.deleteById(user.id!!)
        val forged = JwtUtil("another-secret-another-secret-another-secret-another-secret", 60_000).generateToken(UserPrincipal(admin))
        val changed = token(admin).split(".").let { (header, _, signature) -> "$header.${token(owner).split(".")[1]}.$signature" }
        val expired = JwtUtil(secret, -60_000).generateToken(UserPrincipal(admin))
        val tokens = mapOf("nonsense" to "nonsense", "forged" to forged, "changed" to changed, "expired" to expired, "deleted" to deleted)
        for ((name, token) in tokens) {
            assertEquals(401, send("/api/user", token).statusCode(), name)
            assertEquals(200, send("/image_lists", token).statusCode())
        }
        assertEquals(200, send("/api/user", token(admin)).statusCode())
    }

    @Test
    fun `password guessing is slowed down`() {
        fun login(password: String, forwarded: String) = send(
            "/api/auth/login", body = """{"username":"user","password":"$password"}""", header = "X-Forwarded-For" to forwarded
        ).statusCode()
        assertEquals(200, login("pw", "1.1.1.1"))
        // A made-up sender does not help
        val answers = (1..15).map { login("wrong", "2.2.2.$it") }
        assertEquals(401, answers.first())
        assertEquals(429, answers.last())
    }

    @Test
    fun `downloads are counted without personal data`() {
        val image = images.save(ImageEntity(name = "n", description = "d", icon = "i", extractSize = 1, imageDownloadSize = 1,
            releaseDate = "", initFormat = "", urls = mutableListOf(ImageUrl("https://example.invalid/a.img", isAvailable = true, isDefault = true))))
        val before = requests.findAll().mapNotNull { it.id }.toSet()
        assertEquals(404, send("/image_lists/nothing").statusCode())
        http.send(HttpRequest.newBuilder(URI("http://localhost:$port/download/image/id/${image.id}")).HEAD().build(), HttpResponse.BodyHandlers.discarding())
        assertEquals(302, send("/download/image/id/${image.id}", header = "Cookie" to "secret").statusCode())
        assertEquals(1, images.findById(image.id!!).get().redirectsCount)
        val logged = requests.findAll().single { it.id !in before }
        assertEquals(image.id, logged.imageId)
        assertNull(logged.headers)
        assertNotNull(logged.visitor)
        send("/api/stats?days=7", token(admin)).body().let { assertTrue(""""downloads":1,""" in it, it) }
        assertNotNull(logged.isTorExitNode)
        assertEquals("127.0.0.0", logged.clientIp.replace("0:0:0:0:0:0:0:0", "127.0.0.0"))
    }

    @Test
    fun `addresses are shortened`() {
        assertEquals("203.0.113.0", IpUtils.anonymize("203.0.113.77"))
        assertEquals("2001:db8:1:0:0:0:0:0", IpUtils.anonymize("2001:db8:1:2:3:4:5:6"))
        assertEquals("unknown", IpUtils.anonymize("example.org"))
    }
}
