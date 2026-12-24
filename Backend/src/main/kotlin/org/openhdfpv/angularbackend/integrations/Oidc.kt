package org.openhdfpv.angularbackend.integrations

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.openhdfpv.angularbackend.ci.BuildRequestRepository
import org.openhdfpv.angularbackend.ci.CiRunRepository
import org.openhdfpv.angularbackend.release.CiTokenFilter
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.CiPublisher
import org.openhdfpv.angularbackend.release.Release
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.HttpStatus
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.stereotype.Service
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.server.ResponseStatusException
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.math.BigInteger
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.KeyFactory
import java.security.PublicKey
import java.security.Signature
import java.security.spec.RSAPublicKeySpec
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.UUID

/**
 * A GitHub Actions run that proved who it is with GitHub's OIDC token: repository, branch, run. It may publish what the rules
 * of its repository allow for that branch, and whatever Igor asked it to build (the release of its build request).
 */
data class OidcPublisher(
    val repo: String, val ref: String, override val runId: Long?, val sha: String?, val workflowRef: String?,
    val channels: Set<Channel>, val rule: String?, val product: String?,
    /** Started from Igor for this release */
    override val requestedRelease: UUID?,
) : CiPublisher {
    override val publisherName get() = "$repo@${IntegrationService.refName(ref)}"
    override val how get() = "oidc"
    override val branch get() = IntegrationService.refName(ref).takeUnless { IntegrationService.isTag(ref) }
    override val repository get() = repo
    override val buildUrl get() = runId?.let { "https://github.com/$repo/actions/runs/$it" }
    override val commit get() = sha

    override fun check(channel: Channel?, release: Release?, product: String) {
        if (this.product == null) refuse("$repo is not set to deliver anything to Igor (integrations page, Publishing)")
        if (product != this.product) refuse("$repo delivers ${this.product}, not $product")
        if (release != null && release.id == requestedRelease) return
        if (channel == Channel.RELEASE) refuse("A release is promoted in Igor, never uploaded directly")
        if (channel !in channels) refuse(if (rule == null) "${IntegrationService.refName(ref)} of $repo has no rule: nothing may be published from it"
            else "${IntegrationService.refName(ref)} may only publish ${channels.joinToString(", ") { it.name.lowercase() }.ifEmpty { "nothing" }} (rule $rule)")
    }

    private fun refuse(why: String): Nothing = throw ResponseStatusException(HttpStatus.FORBIDDEN, why)
}

/** Checks GitHub's OIDC tokens: signature from GitHub's published keys, issuer, audience, time, organisation */
@Service
class GithubOidc(
    private val json: JsonMapper,
    private val app: GithubApp,
    private val repos: IntegrationRepoRepository,
    private val integrations: IntegrationService,
    private val requests: BuildRequestRepository,
    private val runs: CiRunRepository,
    @Value("\${igor.github.oidc-issuer:https://token.actions.githubusercontent.com}") private val issuer: String,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NORMAL).build()
    @Volatile private var keys: Map<String, PublicKey> = emptyMap()
    @Volatile private var fetched: Instant = Instant.EPOCH

    class Invalid(message: String) : RuntimeException(message)

    private fun key(kid: String): PublicKey? {
        keys[kid]?.let { return it }
        // Unknown key: GitHub may have rotated; ask again, but not more than once a minute
        synchronized(this) {
            keys[kid]?.let { return it }
            if (fetched.isAfter(Instant.now().minusSeconds(60))) return null
            fetched = Instant.now()
            val config = get("${issuer.trimEnd('/')}/.well-known/openid-configuration")
            val jwks = get(config.path("jwks_uri").asString())
            keys = jwks.path("keys").toList().filter { it.path("kty").asString() == "RSA" }.associate { k ->
                val dec = Base64.getUrlDecoder()
                k.path("kid").asString() to KeyFactory.getInstance("RSA").generatePublic(
                    RSAPublicKeySpec(BigInteger(1, dec.decode(k.path("n").asString())), BigInteger(1, dec.decode(k.path("e").asString()))))
            }
            return keys[kid]
        }
    }

    private fun get(url: String): JsonNode {
        val r = http.send(HttpRequest.newBuilder(URI(url)).timeout(Duration.ofSeconds(15)).GET().build(), HttpResponse.BodyHandlers.ofString())
        if (r.statusCode() != 200) throw Invalid("GitHub's keys could not be loaded (${r.statusCode()})")
        return json.readTree(r.body())
    }

    /** The claims of a valid token; throws [Invalid] with the reason otherwise */
    fun claims(token: String, now: Instant = Instant.now()): JsonNode {
        val parts = token.split('.')
        if (parts.size != 3) throw Invalid("Not a JWT")
        val dec = Base64.getUrlDecoder()
        val head = json.readTree(dec.decode(parts[0]))
        if (head.path("alg").asString() != "RS256") throw Invalid("Only RS256")
        val key = key(head.path("kid").asString("")) ?: throw Invalid("Unknown signing key")
        val ok = Signature.getInstance("SHA256withRSA").apply { initVerify(key); update("${parts[0]}.${parts[1]}".toByteArray()) }.verify(dec.decode(parts[2]))
        if (!ok) throw Invalid("Bad signature")
        val c = json.readTree(dec.decode(parts[1]))
        if (c.path("iss").asString() != issuer.trimEnd('/')) throw Invalid("Not issued by GitHub Actions")
        val aud = c.path("aud").let { if (it.isArray) it.toList().map { a -> a.asString() } else listOf(it.asString()) }
        if (integrations.audience() !in aud) throw Invalid("Audience must be ${integrations.audience()}")
        val skew = 60L
        if (c.path("exp").asLong(0) + skew < now.epochSecond) throw Invalid("Token expired")
        if (c.path("nbf").asLong(0) - skew > now.epochSecond) throw Invalid("Token not valid yet")
        if (!c.path("repository_owner").asString("").equals(app.org, true)) throw Invalid("Only repositories of ${app.org}")
        return c
    }

    /** Who a valid token belongs to and what it may do; null with the reason when it may do nothing */
    fun publisher(token: String): Pair<OidcPublisher?, String?> = try {
        val c = claims(token)
        val full = c.path("repository").asString()
        val id = c.path("repository_id").asString("").toLongOrNull()
        val r = (id?.let { repos.findByGithubId(it) }
            // By name only while its id is not known: a new repository may have taken the name of an old one
            ?: repos.findByFullNameIgnoreCase(full)?.takeIf { it.githubId == null })?.takeIf { it.connected }
        if (r == null) null to "$full is not connected to Igor"
        else {
            val ref = c.path("ref").asString("")
            val (channels, rule) = integrations.allowed(r, ref)
            val runId = c.path("run_id").asString("").toLongOrNull()
            // A run Igor started for a release: dispatch gave its id, or the webhook matched it
            val requested = runId?.let { rid -> requests.findFirstByRunId(rid)?.releaseId ?: runs.findByRunId(rid)?.releaseId }
            OidcPublisher(r.fullName, ref, runId, c.path("sha").asString(null), c.path("workflow_ref").asString(null), channels, rule, r.product, requested) to null
        }
    } catch (e: Invalid) { null to e.message } catch (e: Exception) { log.info("OIDC: {}", e.message); null to "Token could not be checked" }
}

/** Bearer tokens that are JWTs (GitHub Actions OIDC) on the CI interface; igor_ci_ tokens go through [CiTokenFilter] */
class OidcFilter(private val oidc: GithubOidc) : OncePerRequestFilter() {
    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val token = request.getHeader("Authorization")?.takeIf { it.startsWith("Bearer ey") }?.removePrefix("Bearer ")
        if (token != null && request.requestURI.startsWith("/api/ci/") && token.count { it == '.' } == 2) {
            val (who, why) = oidc.publisher(token)
            if (who == null) {
                response.status = HttpStatus.FORBIDDEN.value(); response.contentType = "application/json"
                response.writer.write(json(why ?: "Not allowed")); return
            }
            SecurityContextHolder.getContext().authentication = UsernamePasswordAuthenticationToken(who, null, listOf(SimpleGrantedAuthority(CiTokenFilter.AUTHORITY)))
        }
        chain.doFilter(request, response)
    }

    private fun json(message: String) = "{\"message\":\"" + message.replace("\\", "\\\\").replace("\"", "\\\"") + "\"}"
}
