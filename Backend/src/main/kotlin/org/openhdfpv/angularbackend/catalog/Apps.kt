package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.release.*
import org.openhdfpv.angularbackend.requeststats.LogRequest
import org.openhdfpv.angularbackend.storage.StorageRole
import org.openhdfpv.angularbackend.storage.StorageService
import org.openhdfpv.angularbackend.tester.TesterController
import org.openhdfpv.angularbackend.tester.TesterService
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import org.springframework.web.servlet.support.ServletUriComponentsBuilder
import java.time.ZoneOffset

/** Where people download a file from: the first location that has it, the primary first; sources never */
@Component
class FileLinks(private val catalog: CatalogService, private val storage: StorageService) {
    private fun downloadable() = storage.all().filter { it.enabled && it.role != StorageRole.SOURCE }.sortedBy { it.role.ordinal }

    fun where(file: ReleaseFile): String? {
        val copies = catalog.copiesOf(file).filter { it.state == CopyState.OK }.associateBy { it.locationId }
        return downloadable().firstNotNullOfOrNull { l -> copies[l.id]?.let { storage.bucket(l).url(it.objectKey ?: file.objectKey) } }
    }
}

data class AppReleaseView(val version: String, val channel: String, val title: String, val notes: String, val releaseDate: String?)
data class AppPlatformView(val slug: String, val label: String, val os: String, val arch: String,
                           val version: String, val channel: String, val releaseDate: String?,
                           val filename: String, val size: Long, val sha256: String, val url: String)
data class AppFeedView(val product: String, val name: String, val page: String,
                       /** The update channel this answer is for, and the ones the asker may choose */
                       val channel: String, val channels: List<String>,
                       val latest: AppReleaseView,
                       /** Newest first; an app shows the text of every version newer than itself */
                       val releases: List<AppReleaseView>,
                       /** The newest installer for each platform */
                       val platforms: List<AppPlatformView>)

/** Compares versions like 4.2.117 by their numbers; what is not a number compares as text */
object Versions : Comparator<String> {
    private fun parts(v: String) = v.split('.', '-', '_', '+')
    override fun compare(a: String, b: String): Int {
        val x = parts(a); val y = parts(b)
        for (i in 0 until maxOf(x.size, y.size)) {
            val p = x.getOrNull(i) ?: return -1; val q = y.getOrNull(i) ?: return 1
            val c = when { p.toLongOrNull() != null && q.toLongOrNull() != null -> p.toLong().compareTo(q.toLong()); else -> p.compareTo(q) }
            if (c != 0) return c
        }
        return 0
    }
}

/**
 * What an app needs to update itself: the newest version for its platform, where to get it, and what is new.
 * Update channels: stable for everyone; testing and development (nightly) only with a tester invitation, as for images.
 * A channel includes the more stable ones, so a newer stable version also reaches people on testing.
 */
@Component
class AppFeed(private val catalog: CatalogService, private val links: FileLinks) {
    fun allowed(tester: Boolean) = if (tester) listOf(Channel.RELEASE, Channel.TESTING, Channel.NIGHTLY) else listOf(Channel.RELEASE)

    fun feed(product: Product, tester: Boolean, base: String, wanted: Channel = Channel.RELEASE): AppFeedView? {
        val allowed = allowed(tester)
        val chosen = wanted.takeIf { it in allowed } ?: Channel.RELEASE
        val channels = allowed.take(allowed.indexOf(chosen) + 1).toSet()
        val files = catalog.present()
            .filter { it.offered && it.release.product == product && it.release.channel in channels && it.kind == FileKind.APP }
            .mapNotNull { f -> links.where(f)?.let { f } }
        if (files.isEmpty()) return null
        val newest = compareBy<ReleaseFile, String>(Versions) { it.release.version }.thenBy { it.release.publishedAt }.reversed()
        val releases = files.map { it.release }.distinctBy { it.id }
            .sortedWith(compareBy<Release, String>(Versions) { it.version }.thenBy { it.publishedAt }.reversed())
            .map { view(it) }
        val platforms = files.groupBy { it.device }.mapNotNull { (slug, list) ->
            val platform = slug?.let { AppPlatforms.of(it) } ?: return@mapNotNull null
            val f = list.sortedWith(newest).first()
            AppPlatformView(platform.slug, platform.label, platform.os, platform.arch, f.release.version, channel(f.release.channel),
                day(f.release), f.filename, f.size, f.sha256, "$base/download/file/${f.id}/${f.filename}") to platform.position
        }.sortedBy { it.second }.map { it.first }
        return AppFeedView(product.slug, product.label, "$base/apps/${product.slug}", channel(chosen), allowed.map { channel(it) },
            releases.first(), releases.take(10), platforms)
    }

    private fun view(r: Release) = AppReleaseView(r.version, channel(r.channel), r.title, r.notes, day(r))
    private fun day(r: Release) = r.publishedAt?.atOffset(ZoneOffset.UTC)?.toLocalDate()?.toString()
    companion object {
        fun channel(c: Channel) = when (c) { Channel.RELEASE -> "stable"; Channel.TESTING -> "testing"; Channel.NIGHTLY -> "development" }
        fun channelOf(name: String?) = Channel.entries.firstOrNull { channel(it) == name || it.name.equals(name, true) }
    }
}

/** For the download page of an app, and for apps that look for updates */
@RestController
class AppController(private val apps: AppFeed, private val testers: TesterService) {
    @LogRequest(type = "LIST", origin = "AppFeed", description = "App updates")
    @GetMapping("/api/apps/{product}")
    fun feed(@PathVariable product: String, @RequestParam(required = false) channel: String?,
             @RequestHeader(TesterController.HEADER, required = false) token: String?): AppFeedView {
        val p = Product.of(product)?.takeIf { it.app } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "No such app")
        val wanted = if (channel == null) Channel.RELEASE else AppFeed.channelOf(channel)
            ?: throw ResponseStatusException(HttpStatus.BAD_REQUEST, "channel is stable, testing or development")
        val tester = token?.let { try { testers.tester(it) } catch (e: Exception) { null } } != null
        // Without an invitation the answer is for stable; its channel field says so
        return apps.feed(p, tester, ServletUriComponentsBuilder.fromCurrentContextPath().toUriString(), wanted)
            ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "${p.label} has no released version yet")
    }

    /** The platforms CI may publish for, see ci/igor-publish.sh */
    @GetMapping("/api/apps/{product}/platforms")
    fun platforms(@PathVariable product: String) = Product.of(product)?.let { AppPlatforms.of(it) }
        ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "No such app")
}
