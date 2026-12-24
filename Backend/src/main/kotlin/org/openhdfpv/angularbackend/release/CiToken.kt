package org.openhdfpv.angularbackend.release

import jakarta.persistence.*
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.stereotype.Service
import org.springframework.web.bind.annotation.*
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.server.ResponseStatusException
import java.security.MessageDigest
import java.security.Principal
import java.security.SecureRandom
import java.time.Instant
import java.util.HexFormat
import java.util.UUID

/** Whoever publishes through /api/ci: a CI token, or a GitHub Actions run with its OIDC token (integrations) */
interface CiPublisher {
    val publisherName: String
    /** token or oidc */
    val how: String
    val branch: String? get() = null
    val repository: String? get() = null
    val buildUrl: String? get() = null
    val commit: String? get() = null
    /** The GitHub run it proved to be; a token proves none */
    val runId: Long? get() = null
    /** Igor started this run for this release */
    val requestedRelease: java.util.UUID? get() = null
    /** Throws 403 when this release or channel is not for it */
    fun check(channel: Channel?, release: Release?, product: String)
}

/** Access for a build pipeline. It can only publish, and only to its channels. */
@Entity
@Table(name = "ci_token")
class CiToken(
    @Column(nullable = false) var name: String,
    /** The token itself is shown once and never stored. */
    @Column(nullable = false, unique = true) var hash: String,
    @ElementCollection(fetch = FetchType.EAGER)
    @CollectionTable(name = "ci_token_channels", joinColumns = [JoinColumn(name = "token_id")])
    @Enumerated(EnumType.STRING) @Column(name = "channel", nullable = false)
    var channels: MutableSet<Channel>,
    @Column(nullable = false) var createdBy: String,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    var lastUsedAt: Instant? = null,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) : CiPublisher {
    override val publisherName: String get() = name
    override val how: String get() = "token"
    override fun check(channel: Channel?, release: Release?, product: String) {
        // A token for test builds may fill the final version Igor asked for: that puts nothing out
        if (release?.awaitsPerson == true && Channel.TESTING in channels) return
        if (channel !in channels) throw ResponseStatusException(HttpStatus.FORBIDDEN, "This token may not publish to $channel")
    }
}

interface CiTokenRepository : JpaRepository<CiToken, UUID> {
    fun findByHash(hash: String): CiToken?
}

@Service
class CiTokenService(private val tokens: CiTokenRepository) {
    fun create(name: String, channels: Set<Channel>, createdBy: String): Pair<CiToken, String> {
        val token = CiTokenFilter.PREFIX + HexFormat.of().formatHex(ByteArray(32).also { SecureRandom().nextBytes(it) })
        return tokens.save(CiToken(name, hash(token), channels.toMutableSet(), createdBy)) to token
    }

    fun authenticate(token: String): CiToken? = tokens.findByHash(hash(token))?.also {
        val now = Instant.now()
        if (it.lastUsedAt?.isAfter(now.minusSeconds(60)) != true) {
            it.lastUsedAt = now
            tokens.save(it)
        }
    }

    // Random 256-bit tokens need no slow password hash
    private fun hash(token: String) =
        HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.toByteArray()))
}

class CiTokenFilter(private val service: CiTokenService) : OncePerRequestFilter() {
    override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
        val token = request.getHeader("Authorization")?.takeIf { it.startsWith("Bearer $PREFIX") }?.removePrefix("Bearer ")
        // Valid for nothing but the CI interface
        if (token != null && request.requestURI.startsWith("/api/ci/")) {
            service.authenticate(token)?.let {
                SecurityContextHolder.getContext().authentication =
                    UsernamePasswordAuthenticationToken(it, null, listOf(SimpleGrantedAuthority(AUTHORITY)))
            }
        }
        chain.doFilter(request, response)
    }

    companion object {
        const val PREFIX = "igor_ci_"
        const val AUTHORITY = "CI"
    }
}

data class CiTokenRequest(val name: String = "", val channels: Set<Channel> = emptySet())
data class CiTokenView(val id: UUID, val name: String, val channels: Set<Channel>, val createdBy: String,
                       val createdAt: Instant, val lastUsedAt: Instant?, val token: String? = null) {
    constructor(t: CiToken, token: String? = null) :
        this(t.id!!, t.name, t.channels.toSortedSet(), t.createdBy, t.createdAt, t.lastUsedAt, token)
}

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/ci-tokens")
class CiTokenController(private val service: CiTokenService, private val tokens: CiTokenRepository) {
    @GetMapping
    fun list() = tokens.findAll().sortedBy { it.createdAt }.map { CiTokenView(it) }

    @PostMapping
    fun create(@RequestBody request: CiTokenRequest, user: Principal): CiTokenView {
        if (request.name.isBlank() || request.name.length > 100 || request.channels.isEmpty()) {
            throw ResponseStatusException(HttpStatus.BAD_REQUEST, "Name and at least one channel are required")
        }
        val (token, secret) = service.create(request.name.trim(), request.channels, user.name)
        return CiTokenView(token, secret)
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun revoke(@PathVariable id: UUID) = tokens.deleteById(id)
}
