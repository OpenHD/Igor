package org.openhdfpv.angularbackend.security

import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.Id
import jakarta.persistence.Table
import jakarta.servlet.http.Cookie
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.openhdfpv.angularbackend.storage.SecretBox
import org.openhdfpv.angularbackend.user.Role
import org.openhdfpv.angularbackend.user.User
import org.openhdfpv.angularbackend.user.UserPersistenceRepository
import org.openhdfpv.angularbackend.user.UserPrincipal
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.security.crypto.password.PasswordEncoder
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.http.HttpStatus
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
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
import java.time.Instant
import java.util.Base64

/** The settings of the GitHub sign-in, one row, changed on the admin page. Without a row the environment gives the start values. */
@Entity
@Table(name = "github_settings")
class GithubSettings(
    @Id var id: Int = 1,
    var enabled: Boolean = false,
    var clientId: String = "",
    @Column(length = 1024) var clientSecret: String = "",
    var org: String = "OpenHD",
    var adminTeam: String = "",
    /** Ask GitHub every hour whether the people are still members, with the stored (refreshed) tokens */
    var recheck: Boolean = true,
)

interface GithubSettingsRepository : JpaRepository<GithubSettings, Int>

/** What the admin page sees; the secret never leaves Igor. */
data class GithubSettingsView(val enabled: Boolean, val clientId: String, val secretSet: Boolean, val secretReadable: Boolean,
                              val org: String, val adminTeam: String, val recheck: Boolean, val accounts: Int)
data class GithubSettingsInput(val enabled: Boolean, val clientId: String, val clientSecret: String?, val org: String, val adminTeam: String, val recheck: Boolean)

/** The settings as used, secret opened. */
data class GithubConfig(val enabled: Boolean, val clientId: String, val clientSecret: String, val org: String, val adminTeam: String, val recheck: Boolean) {
    val usable get() = enabled && clientId.isNotBlank() && clientSecret.isNotBlank() && org.isNotBlank()
}

@Service
class GithubSettingsService(
    private val repo: GithubSettingsRepository,
    private val box: SecretBox,
    private val users: UserPersistenceRepository,
    @Value("\${igor.github.client-id:}") private val envClientId: String,
    @Value("\${igor.github.client-secret:}") private val envClientSecret: String,
    @Value("\${igor.github.org:OpenHD}") private val envOrg: String,
    @Value("\${igor.github.admin-team:}") private val envAdminTeam: String,
) {
    private fun stored() = repo.findById(1).orElse(null)

    fun config(): GithubConfig = stored()?.let { GithubConfig(it.enabled, it.clientId, box.open(it.clientSecret).orEmpty(), it.org, it.adminTeam, it.recheck) }
        ?: GithubConfig(envClientId.isNotBlank(), envClientId, envClientSecret, envOrg, envAdminTeam, true)

    fun view(): GithubSettingsView {
        val s = stored(); val c = config()
        return GithubSettingsView(c.enabled, c.clientId, c.clientSecret.isNotBlank() || (s?.clientSecret?.isNotBlank() == true),
            s == null || s.clientSecret.isBlank() || box.open(s.clientSecret) != null, c.org, c.adminTeam, c.recheck, users.findByGithubIdNotNull().size)
    }

    @Transactional
    fun save(input: GithubSettingsInput): GithubSettingsView {
        val old = config()
        val secret = input.clientSecret?.takeIf { it.isNotBlank() }?.trim() ?: old.clientSecret
        if (input.enabled && (input.clientId.isBlank() || secret.isBlank() || input.org.isBlank()))
            throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Client ID, client secret and organisation are needed to switch the GitHub sign-in on")
        repo.save(GithubSettings(1, input.enabled, input.clientId.trim(), if (secret.isBlank()) "" else box.seal(secret),
            input.org.trim(), input.adminTeam.trim().removePrefix("@").substringAfterLast('/'), input.recheck))
        return view()
    }
}

/** Who GitHub says signed in, and what that person may do in Igor. */
data class GithubPerson(val id: Long, val login: String, val admin: Boolean)
/** Tokens from GitHub; the expiry times are null for tokens that do not expire. */
data class GithubTokens(val access: String, val accessExpires: Instant?, val refresh: String?)

/** Talks to GitHub: code → tokens, tokens → person, membership of the organisation and of the admin team. */
@Service
class GithubClient(
    @Value("\${igor.github.web-url:https://github.com}") val webUrl: String,
    @Value("\${igor.github.api-url:https://api.github.com}") private val apiUrl: String,
    private val json: JsonMapper,
) {
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build()

    class NotMember(val githubId: Long) : RuntimeException()
    /** The token is no longer accepted (revoked, app removed, refresh token used up) */
    class Rejected : RuntimeException()

    fun exchange(c: GithubConfig, code: String, redirectUri: String) = tokens(c, mapOf("code" to code, "redirect_uri" to redirectUri))
    fun refresh(c: GithubConfig, refreshToken: String) = tokens(c, mapOf("grant_type" to "refresh_token", "refresh_token" to refreshToken))

    private fun tokens(c: GithubConfig, extra: Map<String, String>): GithubTokens? {
        val form = (mapOf("client_id" to c.clientId, "client_secret" to c.clientSecret) + extra)
            .entries.joinToString("&") { "${it.key}=${URLEncoder.encode(it.value, UTF_8)}" }
        val a = send(HttpRequest.newBuilder(URI("$webUrl/login/oauth/access_token"))
            .header("Content-Type", "application/x-www-form-urlencoded").POST(HttpRequest.BodyPublishers.ofString(form))).second ?: return null
        val access = a.path("access_token").asString("").takeIf { it.isNotBlank() } ?: return null
        val now = Instant.now()
        return GithubTokens(access, a.path("expires_in").asLong(0).takeIf { it > 0 }?.let { now.plusSeconds(it) },
            a.path("refresh_token").asString("").takeIf { it.isNotBlank() })
    }

    /** null: GitHub gave no person. Throws [NotMember] for people outside the organisation, [Rejected] for a dead token. */
    fun person(c: GithubConfig, token: String): GithubPerson {
        val me = get("/user", token)
        if (me.first == 401) throw Rejected()
        val id = me.second?.path("id")?.asLong(0)?.takeIf { me.first == 200 && it > 0 } ?: throw IllegalStateException("GitHub answered ${me.first}")
        val login = me.second!!.path("login").asString()
        // Also sees hidden memberships; needs the read:org scope
        val org = get("/user/memberships/orgs/${path(c.org)}", token)
        if (org.first !in setOf(200, 403, 404)) throw IllegalStateException("GitHub answered ${org.first}")
        if (!active(org)) throw NotMember(id)
        val admin = c.adminTeam.isNotBlank() && active(get("/orgs/${path(c.org)}/teams/${path(c.adminTeam)}/memberships/${path(login)}", token))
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

/** Turns a GitHub person into an Igor account. The roles follow GitHub; OWNER is only given in Igor. */
@Service
class GithubAccounts(
    private val users: UserPersistenceRepository,
    private val encoder: PasswordEncoder,
    private val box: SecretBox,
    private val github: GithubClient,
    private val settings: GithubSettingsService,
    transactions: PlatformTransactionManager,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    /** Renewed tokens are kept even if what needed them fails afterwards: GitHub has already dropped the old pair */
    private val own = TransactionTemplate(transactions).apply { propagationBehavior = TransactionDefinition.PROPAGATION_REQUIRES_NEW }
    /** One renewal at a time: GitHub takes each refresh token only once, so two at once would make the second look rejected */
    private val renewing = Any()

    /**
     * An access token valid for [seconds] more, renewed if needed and kept at once. Null: no such account or no token.
     * Throws [GithubClient.Rejected] when GitHub no longer accepts the account's refresh token.
     */
    private fun fresh(c: GithubConfig, id: java.util.UUID, seconds: Long): String? = synchronized(renewing) {
        own.execute {
            // Read again under the lock: another renewal may have happened meanwhile
            val user = users.findById(id).orElse(null) ?: return@execute null
            val token = user.githubToken?.let { box.open(it) }
            if (token != null && user.githubTokenExpires?.isBefore(Instant.now().plusSeconds(seconds)) != true) return@execute token
            val renewed = user.githubRefreshToken?.let { box.open(it) }?.let { github.refresh(c, it) }
                ?: if (token == null) return@execute null else throw GithubClient.Rejected()
            keep(user, renewed); users.saveAndFlush(user)
            renewed.access
        }
    }

    @Transactional
    fun signIn(p: GithubPerson, tokens: GithubTokens): User {
        val user = users.findByGithubId(p.id) ?: User(freeName(p.login), unusablePassword()).also { it.githubId = p.id }
        apply(user, p)
        keep(user, tokens)
        return users.save(user)
    }

    private fun apply(user: User, p: GithubPerson) {
        if (user.getUsername() != p.login && users.findByUsername(p.login) == null) user.updateUsername(p.login)
        user.githubLogin = p.login
        val owner = Role.OWNER in user.roles
        user.updateRoles(buildSet { add(Role.USER); if (p.admin) add(Role.ADMIN); if (owner) add(Role.OWNER) })
        user.githubCheckedAt = Instant.now()
    }

    private fun keep(user: User, t: GithubTokens?) {
        user.githubToken = t?.let { box.seal(it.access) }
        user.githubTokenExpires = t?.accessExpires
        user.githubRefreshToken = t?.refresh?.let { box.seal(it) }
    }

    /** Someone who is no longer in the organisation, or whose access is gone, keeps no rights beyond USER. */
    @Transactional
    fun left(githubId: Long) { users.findByGithubId(githubId)?.let { drop(it); users.save(it) } }

    private fun drop(user: User) {
        if (Role.OWNER !in user.roles) user.updateRoles(setOf(Role.USER))
        keep(user, null)
    }

    /** Asks GitHub again for everyone with a stored token. Returns how many accounts were checked, and how many lost their rights. */
    @Scheduled(cron = "\${igor.github.recheck-cron:0 17 * * * *}")
    fun recheckAll(): Pair<Int, Int> {
        val c = settings.config()
        if (!c.usable || !c.recheck) return 0 to 0
        var checked = 0; var dropped = 0
        for (u in users.findByGithubIdNotNull().filter { it.githubToken != null }) {
            when (recheck(c, u)) { true -> checked++; false -> { checked++; dropped++ }; null -> {} }
        }
        if (checked > 0) log.info("GitHub check: {} accounts, {} lost their rights", checked, dropped)
        return checked to dropped
    }

    /** A token of this account that GitHub accepts now, renewed if needed; null without GitHub sign-in */
    fun token(username: String): String? {
        val id = users.findByUsername(username)?.takeIf { it.githubToken != null }?.id ?: return null
        return try { fresh(settings.config(), id, 120) } catch (e: GithubClient.Rejected) { null }
    }

    /** Usernames of admins with a stored GitHub token, for reading CI in the background */
    fun withToken(): List<String> = users.findByGithubIdNotNull()
        .filter { it.githubToken != null && (Role.ADMIN in it.roles || Role.OWNER in it.roles) }
        .sortedByDescending { it.githubCheckedAt }.map { it.getUsername() }

    /** true: still a member (roles updated); false: rights taken; null: GitHub could not be asked, nothing changed. */
    fun recheck(c: GithubConfig, stale: User): Boolean? {
        val id = stale.id!!
        try {
            val token = fresh(c, id, 300) ?: throw GithubClient.Rejected()
            val person = github.person(c, token)
            own.execute { users.findById(id).orElse(null)?.let { apply(it, person); users.save(it) } }
            return true
        } catch (e: Exception) {
            if (e !is GithubClient.NotMember && e !is GithubClient.Rejected) { log.warn("GitHub check of {} failed: {}", stale.githubLogin, e.toString()); return null }
            own.execute { users.findById(id).orElse(null)?.let { drop(it); users.save(it) } }
            return false
        }
    }

    // A local account with the same name is never taken over: it is someone else until proven otherwise
    private fun freeName(login: String) = (sequenceOf(login, "$login@github") + generateSequence(2) { it + 1 }.map { "$login@github-$it" })
        .first { users.findByUsername(it) == null }

    private fun unusablePassword() = encoder.encode(Base64.getEncoder().encodeToString(ByteArray(32).also { SecureRandom().nextBytes(it) }))!!
}

/** The admin page for the GitHub sign-in; only owners, since it decides who becomes admin. See SecurityConfig. */
@RestController
@RequestMapping("/api/github-settings")
class GithubSettingsController(private val settings: GithubSettingsService, private val accounts: GithubAccounts) {
    @GetMapping fun get() = settings.view()
    @PutMapping fun put(@RequestBody input: GithubSettingsInput) = settings.save(input)
    @PostMapping("/check") fun check() = accounts.recheckAll().let { mapOf("checked" to it.first, "dropped" to it.second) }
}

/** Sign in with GitHub: /start sends the browser to GitHub, /callback brings it back to the login page with a token. */
@RestController
@RequestMapping("/api/auth/github")
class GithubLoginController(
    private val github: GithubClient,
    private val settings: GithubSettingsService,
    private val accounts: GithubAccounts,
    private val jwt: JwtUtil,
    @Value("\${igor.github.redirect-uri:}") private val fixedRedirectUri: String,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val random = SecureRandom()

    @GetMapping
    fun info() = settings.config().let { mapOf("enabled" to it.usable, "org" to it.org) }

    @GetMapping("/start")
    fun start(@RequestParam(required = false) next: String?, request: HttpServletRequest, response: HttpServletResponse) {
        val c = settings.config()
        if (!c.usable) return back(response, "off", null)
        val nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(24).also { random.nextBytes(it) })
        val state = jwt.signNote(PURPOSE, mapOf("nonce" to nonce, "next" to safeNext(next).orEmpty()), TEN_MINUTES)
        // Ties the answer to this browser, so nobody can sign someone else in with their own GitHub account
        response.addCookie(Cookie(COOKIE, nonce).apply { path = "/api/auth/github"; isHttpOnly = true; secure = request.isSecure; maxAge = 600; setAttribute("SameSite", "Lax") })
        val q = mapOf("client_id" to c.clientId, "redirect_uri" to redirectUri(), "scope" to "read:org", "state" to state, "allow_signup" to "false")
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
        val c = settings.config()
        if (!c.usable) return back(response, "off", next)
        val (person, tokens) = try {
            val tokens = github.exchange(c, code, redirectUri()) ?: return back(response, "error", next)
            github.person(c, tokens.access) to tokens
        } catch (e: GithubClient.NotMember) {
            accounts.left(e.githubId)
            return back(response, "denied", next)
        } catch (e: Exception) {
            log.warn("GitHub sign-in failed: {}", e.toString())
            return back(response, "error", next)
        }
        val user = accounts.signIn(person, tokens)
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
