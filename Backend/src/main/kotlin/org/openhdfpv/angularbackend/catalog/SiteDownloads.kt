package org.openhdfpv.angularbackend.catalog

import com.github.benmanes.caffeine.cache.Caffeine
import org.openhdfpv.angularbackend.requeststats.LogRequest
import org.springframework.http.CacheControl
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.servlet.support.ServletUriComponentsBuilder
import java.time.Duration
import java.time.Instant
import java.util.concurrent.TimeUnit

/**
 * Everything the download page of the website shows, in one answer: images and apps, released versions only.
 * No tester header is read here, so development builds never reach the public page. Any site may read it (CORS in SecurityConfig).
 */
@RestController
class SiteDownloads(private val feed: ImageWriterFeed, private val apps: AppService, private val appFeed: AppFeed,
                    private val catalog: CatalogService) {
    /** Every page view asks; the answer is made at most once a minute per address Igor is reached by */
    private val answers = Caffeine.newBuilder().maximumSize(16).expireAfterWrite(Duration.ofMinutes(1)).build<String, Map<String, Any?>>()

    @LogRequest(type = "LIST", origin = "WebsiteDownloads", description = "Website download page")
    @GetMapping("/api/site/downloads")
    fun downloads(): ResponseEntity<Map<String, Any?>> {
        val base = ServletUriComponentsBuilder.fromCurrentContextPath().toUriString()
        return ResponseEntity.ok().cacheControl(CacheControl.maxAge(5, TimeUnit.MINUTES).cachePublic()).body(answers.get(base) { answer(it) })
    }

    fun forget() = answers.invalidateAll()

    private fun answer(base: String): Map<String, Any?> {
        // One read of the catalog for the images and all apps
        val present = catalog.present()
        return mapOf(
            "generated" to Instant.now().toString(),
            "source" to base,
            "catalog" to feed.build(null, present),
            "apps" to apps.all().map { app ->
                val stable = appFeed.feed(app.slug, false, base, present = present)
                val files = stable?.platforms?.associateBy { it.slug } ?: emptyMap()
                mapOf(
                    "slug" to app.slug, "name" to app.name, "description" to app.description, "icon" to app.icon, "repo" to app.repo,
                    "page" to "$base/apps/${app.slug}",
                    "latest" to stable?.latest,
                    // Every platform, also those without a release yet (file null)
                    "platforms" to app.platforms.sortedBy { it.position }.map { p ->
                        mapOf("slug" to p.slug, "label" to p.label, "os" to p.os, "arch" to p.arch, "file" to files[p.slug])
                    }
                )
            }
        )
    }
}
