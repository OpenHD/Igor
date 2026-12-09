package org.openhdfpv.angularbackend.security

import jakarta.servlet.http.Cookie
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.openhdfpv.angularbackend.user.Role
import org.openhdfpv.angularbackend.user.User
import org.openhdfpv.angularbackend.user.UserPersistenceRepository
import org.openhdfpv.angularbackend.user.UserPrincipal
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.security.crypto.password.PasswordEncoder
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.servlet.support.ServletUriComponentsBuilder
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.nio.charset.StandardCharsets.UTF_8
import java.security.SecureRandom
import java.time.Duration
import java.util.Base64

/** Who GitHub says signed in, and what that person may do in Igor. */
data class GithubPerson(val id: Long, val login: String, val admin: Boolean)

/** Talks to GitHub: code → token → person, membership of the organisation and of the admin team. */
@Service
class GithubClient(
    @Value("\${igor.github.client-id:}") val clientId: String,
    @Value("\${igor.github.client-secret:}") private val clientSecret: String,
    @Value("\${igor.github.org:OpenHD}") val org: String,
    @Value("\${igor.github.admin-team:}") private val adminTeam: String,
    @Value("\${igor.github.web-url:https://github.com}") val webUrl: String,
    @Value("\${igor.github.api-url:https://api.github.com}") private val apiUrl: String,
    private val json: JsonMapper,
) {
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()
    val enabled get() = clientId.isNotBlank() && clientSecret.isNotBlank()

    class NotMember(val githubId: Long) : RuntimeException()

    /** null: GitHub gave no person for this code. Throws [NotMember] for people outside the organisation. */
    fun person(code: String, redirectUri: String): GithubPerson? {
        val form = mapOf("client_id" to clientId, "client_secret" to clientSecret, "code" to code, "redirect_uri" to redirectUri)
            .entries.joinToString("&") { "${it.key}=${URLEncoder.encode(it.value, UTF_8)}" }
        val answer = send(HttpRequest.newBuilder(URI("$webUrl/login/oauth/access_token"))
            .header("Content-Type", "application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(form)))
        val token = answer.second?.path("access_token")?.asString()?.takeIf { it.isNotBlank() } ?: return null
        val me = get("/user", token).takeIf { it.first == 200 }?.second ?: return null
        val id = me.path("id").asLong(0).takeIf { it > 0 } ?: return null
        val login = me.path("login").asString()
        // Also sees hidden memberships; needs the read:org scope
        if (!active(get("/user/memberships/orgs/${path(org)}", token))) throw NotMember(id)
        val admin = adminTeam.isNotBlank() &&
            active(get("/orgs/${path(org)}/teams/${path(adminTeam)}/memberships/${path(login)}", token))
        return GithubPerson(id, login, admin)
    }

    private fun active(answer: Pair<Int, JsonNode?>) = answer.first == 200 && answer.second?.path("state")?.asString() == "active"
    private fun path(s: String) = URLEncoder.encode(s, UTF_8).replace("+", "%20")
    private fun get(path: String, token: String) =
        send(HttpRequest.newBuilder(URI("$apiUrl$path")).header("Authorization", "Bearer $token").header("X-GitHub-Api-Version", "2022-11-28").GET())

    private fun send(request: HttpRequest.Builder): Pair<Int, JsonNode?> {
        val r = http.send(request.header("Accept", "application/json").timeout(Duration.ofSeconds(15)).build(), HttpResponse.BodyHandlers.ofString())
        return r.statusCode() to runCatching { json.readTree(r.body()) }.getOrNull()
    }
}

/** Turns a GitHub person into an Igor account. The roles follow GitHub at every sign-in; OWNER is only given in Igor. */
@Service
class GithubAccounts(private val users: UserPersistenceRepository, private val encoder: PasswordEncoder) {
    @Transactional
    fun signIn(p: GithubPerson): User {
        val user = users.findByGithubId(p.id) ?: User(freeName(p.login), unusablePassword()).also { it.githubId = p.id }
        if (user.getUsername() != p.login && users.findByUsername(p.login) == null) user.updateUsername(p.login)
        user.githubLogin = p.login
        val owner = Role.OWNER in user.roles
        user.updateRoles(buildSet { add(Role.USER); if (p.admin) add(Role.ADMIN); if (owner) add(Role.OWNER) })
        return users.save(user)
    }

    /** Someone with an account who is no longer in the organisation keeps no rights beyond USER. */
    @Transactional
    fun left(githubId: Long) {
        val user = users.findByGithubId(githubId) ?: return
        if (Role.OWNER !in user.roles) { user.updateRoles(setOf(Role.USER)); users.save(user) }
    }

    // A local account with the same name is never taken over: it is someone else until proven otherwise
    private fun freeName(login: String) = (sequenceOf(login, "$login@github") + generateSequence(2) { it + 1 }.map { "$login@github-$it" })
        .first { users.findByUsername(it) == null }

    private fun unusablePassword() = encoder.encode(Base64.getEncoder().encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) }))!!
}

/** Sign in with GitHub: /start sends the browser to GitHub, /callback brings it back to the login page with a token. */
@RestController
@RequestMapping("/api/auth/github")
class GithubLoginController(
    private val github: GithubClient,
    private val accounts: GithubAccounts,
    private val jwt: JwtUtil,
    @Value("\${igor.github.redirect-uri:}") private val fixedRedirectUri: String,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val random = SecureRandom()

    @GetMapping
    fun info() = mapOf("enabled" to github.enabled, "org" to github.org)

    @GetMapping("/start")
    fun start(@RequestParam(required = false) next: String?, request: HttpServletRequest, response: HttpServletResponse) {
        if (!github.enabled) return back(response, "off", null)
        val nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(24).also { random.nextBytes(it) })
        val state = jwt.signNote(PURPOSE, mapOf("nonce" to nonce, "next" to safeNext(next).orEmpty()), TEN_MINUTES)
        // Ties the answer to this browser, so nobody can sign someone else in with their own GitHub account
        response.addCookie(Cookie(COOKIE, nonce).apply { path = "/api/auth/github"; isHttpOnly = true; secure = request.isSecure; maxAge = 600; setAttribute("SameSite", "Lax") })
        val q = mapOf("client_id" to github.clientId, "redirect_uri" to redirectUri(), "scope" to "read:org", "state" to state, "allow_signup" to "false")
            .entries.joinToString("&") { "${it.key}=${URLEncoder.encode(it.value, UTF_8)}" }
        response.sendRedirect("${github.webUrl}/login/oauth/authorize?$q")
    }

    @GetMapping("/callback")
    fun callback(@RequestParam(required = false) code: String?, @RequestParam(required = false) state: String?,
                 request: HttpServletRequest, response: HttpServletResponse) {
        response.addCookie(Cookie(COOKIE, "").apply { path = "/api/auth/github"; maxAge = 0 })
        val note = state?.let { jwt.readNote(PURPOSE, it) }
        val nonce = request.cookies?.firstOrNull { it.name == COOKIE }?.value
        if (note == null || nonce == null || note["nonce"] != nonce) return back(response, "expired", null)
        val next = note["next"]?.takeIf { it.isNotEmpty() }
        if (code.isNullOrBlank()) return back(response, "cancelled", next)
        val person = try {
            github.person(code, redirectUri()) ?: return back(response, "error", next)
        } catch (e: GithubClient.NotMember) {
            accounts.left(e.githubId)
            return back(response, "denied", next)
        } catch (e: Exception) {
            log.warn("GitHub sign-in failed: {}", e.toString())
            return back(response, "error", next)
        }
        val user = accounts.signIn(person)
        log.info("GitHub sign-in of {} as {} ({})", person.login, user.getUsername(), user.roles.joinToString())
        back(response, null, next, jwt.generateToken(UserPrincipal(user)))
    }

    /** To the login page; the token goes in the fragment, which browsers do not send to any server or log. */
    private fun back(response: HttpServletResponse, problem: String?, next: String?, token: String? = null) {
        val q = listOfNotNull(next?.let { "next=" + URLEncoder.encode(it, UTF_8) }, problem?.let { "github=$it" })
        response.sendRedirect("/test/admin/login" + (if (q.isEmpty()) "" else "?" + q.joinToString("&")) + (token?.let { "#token=$it" } ?: ""))
    }

    private fun redirectUri() = fixedRedirectUri.ifBlank {
        ServletUriComponentsBuilder.fromCurrentContextPath().path("/api/auth/github/callback").toUriString()
    }

    companion object {
        const val COOKIE = "igor_github"
        private const val PURPOSE = "github-sign-in"
        private const val TEN_MINUTES = 600_000L
        /** Only pages of Igor itself, never another site. */
        fun safeNext(next: String?) = next?.takeIf { it.startsWith("/test/") && !it.startsWith("//") && '\\' !in it && it.length < 300 }
    }
}
