package org.openhdfpv.angularbackend.security



import io.jsonwebtoken.Claims
import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import org.springframework.beans.factory.annotation.Value
import org.springframework.util.Assert
import org.springframework.security.core.userdetails.UserDetails
import org.springframework.stereotype.Service
import java.nio.charset.StandardCharsets
import javax.crypto.SecretKey
import java.util.*

@Service
class JwtUtil(
    @Value("\${jwt.secret}") private val secret: String,
    @Value("\${jwt.expiration}") private val expirationMs: Long
) {
    private val key: SecretKey

    init {
        // Enforce at least 256-bit (32 bytes) for HS256; prefer 512-bit for extra margin
        val bytes = secret.toByteArray(StandardCharsets.UTF_8)
        Assert.isTrue(bytes.size >= 32) { "jwt.secret must be at least 32 bytes (256 bits) long; currently=${bytes.size}" }
        key = Keys.hmacShaKeyFor(bytes)
    }

    fun generateToken(userDetails: UserDetails): String {
        val now = Date()
        val claims = mapOf(
            "sub" to userDetails.username,
            "roles" to userDetails.authorities.map { it.authority },
            "iat" to now,
            "exp" to Date(now.time + expirationMs)
        )

        return Jwts.builder()
            .claims(claims)
            .signWith(key)
            .compact()
    }

    /** A short-lived signed note, e.g. the state of a GitHub sign-in. Never accepted as login token: it has no subject. */
    fun signNote(purpose: String, values: Map<String, String>, validMs: Long): String =
        Jwts.builder().claims(values).claim("purpose", purpose).expiration(Date(System.currentTimeMillis() + validMs)).signWith(key).compact()

    /** The values of [signNote], or null if forged, expired or made for something else. */
    fun readNote(purpose: String, note: String): Map<String, String>? = try {
        getClaims(note).takeIf { it["purpose"] == purpose && it.subject == null }
            ?.entries?.filter { it.value is String }?.associate { it.key to it.value as String }
    } catch (e: Exception) { null }

    fun extractUsername(token: String): String =
        getClaims(token).subject ?: throw IllegalArgumentException("Token without user")

    fun validateToken(token: String, userDetails: UserDetails): Boolean {
        return extractUsername(token) == userDetails.username && !isTokenExpired(token)
    }

    private fun isTokenExpired(token: String): Boolean {
        return getClaims(token).expiration.before(Date())
    }

    private fun getClaims(token: String): Claims {
        return Jwts.parser().verifyWith(key).build().parseSignedClaims(token).payload
    }
}
