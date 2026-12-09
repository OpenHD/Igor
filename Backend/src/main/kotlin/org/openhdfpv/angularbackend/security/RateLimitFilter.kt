package org.openhdfpv.angularbackend.security

import com.github.benmanes.caffeine.cache.Caffeine
import io.github.bucket4j.Bandwidth
import io.github.bucket4j.Bucket
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.openhdfpv.angularbackend.requeststats.IpUtils
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter
import org.springframework.web.util.UrlPathHelper
import java.time.Duration

@Component
class RateLimitFilter : OncePerRequestFilter() {

    // Umbenennen, um Namenskonflikte mit der Basisklasse zu vermeiden
    private val rateLimitLogger = LoggerFactory.getLogger(RateLimitFilter::class.java)
    // Bounded, so that requests from many addresses cannot fill the memory
    private val buckets = Caffeine.newBuilder()
        .maximumSize(100_000)
        .expireAfterAccess(Duration.ofHours(24))
        .build<String, Bucket>()

    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        filterChain: FilterChain
    ) {
        val uri = path(request)
        val protected = uri.startsWith("/download/") || uri == "/graphql" || uri == LOGIN || uri == JOIN || uri == ENTRIES || uri == FILES || uri == SITE
        if (protected) {
            val key = buildKey(request)
            val userAgent = request.getHeader("User-Agent") ?: "Unknown User-Agent"
            val method = request.method
            val bucket = buckets.get(key) { createNewBucket(uri) }
            if (!bucket.tryConsume(1)) {
                rateLimitLogger.info("Rate limit exceeded key=$key ua='$userAgent' method=$method uri=$uri")
                response.status = 429
                response.writer.write("Too many requests")
                return
            }
        }
        filterChain.doFilter(request, response)
    }

    private fun buildKey(request: HttpServletRequest): String =
        "${IpUtils.resolveClientIp(request)}:${path(request)}"

    /** The path as Spring matches it: decoded, without ;parameters, without doubled slashes. /api/auth/%6Cogin is the login */
    private fun path(request: HttpServletRequest): String =
        PATHS.getPathWithinApplication(request).replace(Regex("/{2,}"), "/")

    private fun createNewBucket(uri: String): Bucket {
        // Tighter default for GraphQL to mitigate introspection / brute force
        val limit = if (uri == LOGIN || uri == JOIN) {
            // Against guessing of passwords and invitations
            Bandwidth.builder()
                .capacity(10)
                .refillGreedy(10, Duration.ofMinutes(1))
                .build()
        } else if (uri == ENTRIES || uri == FILES) {
            // Several testers can share one address, for example at a meeting
            Bandwidth.builder()
                .capacity(300)
                .refillGreedy(300, Duration.ofMinutes(1))
                .build()
        } else if (uri == SITE) {
            // Page views of the website; many visitors can share one address
            Bandwidth.builder()
                .capacity(120)
                .refillGreedy(120, Duration.ofMinutes(1))
                .build()
        } else if (uri == "/graphql") {
            Bandwidth.builder()
                .capacity(100)
                .refillIntervally(100, Duration.ofMinutes(1))
                .build()
        } else {
            Bandwidth.builder()
                .capacity(40)
                .refillIntervally(3, Duration.ofHours(1))
                .build()
        }
        return Bucket.builder().addLimit(limit).build()
    }

    private companion object {
        const val LOGIN = "/api/auth/login"
        const val JOIN = "/api/tester/join"
        const val ENTRIES = "/api/tester/entries"
        const val FILES = "/api/tester/files"
        const val SITE = "/api/site/downloads"
        private val PATHS = UrlPathHelper().apply { setUrlDecode(true); setRemoveSemicolonContent(true) }
    }
}
