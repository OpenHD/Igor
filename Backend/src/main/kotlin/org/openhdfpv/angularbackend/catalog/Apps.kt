package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.ci.ReleaseSettings
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.openhdfpv.angularbackend.release.*
import org.openhdfpv.angularbackend.requeststats.LogRequest
import org.openhdfpv.angularbackend.storage.StorageRole
import org.openhdfpv.angularbackend.storage.StorageService
import org.openhdfpv.angularbackend.tester.TesterController
import org.openhdfpv.angularbackend.tester.TesterService
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import org.springframework.web.servlet.support.ServletUriComponentsBuilder
import java.time.ZoneOffset
import java.util.UUID

/** Where people download a file from: the first location that has it, the primary first; sources never */
@Component
class FileLinks(private val catalog: CatalogService, private val storage: StorageService) {
    private fun downloadable() = storage.all().filter { it.enabled && it.role != StorageRole.SOURCE }.sortedBy { it.role.ordinal }

    fun where(file: ReleaseFile): String? {
        val copies = catalog.copiesOf(file).filter { it.state == CopyState.OK }.associateBy { it.locationId }
        return downloadable().firstNotNullOfOrNull { l -> copies[l.id]?.let { storage.bucket(l).url(it.objectKey ?: file.objectKey) } }
    }
}

data class AppReleaseView(val version: String, val channel: String, val title: String, val notes: String, val releaseDate: String?,
                          val line: String? = null)
data class AppPlatformView(val slug: String, val label: String, val os: String, val arch: String,
                           val version: String, val channel: String, val releaseDate: String?,
                           val filename: String, val size: Long, val sha256: String, val url: String, val line: String? = null)
data class AppLineView(val slug: String, val name: String, val status: String, val supported: Boolean, val supportUntil: String?)
data class AppFeedView(val product: String, val name: String, val page: String,
                       /** The update channel this answer is for, and the ones the asker may choose */
                       val channel: String, val channels: List<String>,
                       val latest: AppReleaseView,
                       /** Newest first; an app shows the text of every version newer than itself */
                       val releases: List<AppReleaseView>,
                       /** The newest installer for each platform */
                       val platforms: List<AppPlatformView>,
                       /** The line this answer is limited to (?line=), and the lines with something in the channel */
                       val line: String? = null, val lines: List<AppLineView> = emptyList())

/**
 * Compares versions like 4.2.117 by their numbers. A part is its leading number and the rest (1a = 1 and "a");
 * parts without a number come before those with one, and compare by their letters and then their number (beta9 < beta10).
 * A version followed by "-" and a word is a pre-release of it: 3.0.0-beta4 and 3.0.0-dev.5 come before 3.0.0.
 * One order for all, so sorting never goes round in circles.
 */
object Versions : Comparator<String> {
    private val PART = Regex("^(\\d{1,18})(.*)$")
    private val WORD = Regex("^(\\D*)(\\d{1,18})?(.*)$")
    private val TOKEN = Regex("([.\\-_+]?)([^.\\-_+]+)")
    private data class Part(val separator: String, val text: String)
    private fun parts(v: String) = TOKEN.findAll(v).map { Part(it.groupValues[1], it.groupValues[2]) }.toList()
    /** Letters, then the number after them, then the rest */
    private fun words(p: String, q: String): Int {
        if (p == q) return 0
        val m = WORD.find(p)!!; val n = WORD.find(q)!!
        val c = m.groupValues[1].compareTo(n.groupValues[1])
        if (c != 0) return c
        val i = m.groupValues[2]; val j = n.groupValues[2]
        if (i.isEmpty() != j.isEmpty()) return if (i.isEmpty()) -1 else 1
        if (i.isNotEmpty() && i.toLong() != j.toLong()) return i.toLong().compareTo(j.toLong())
        val r = m.groupValues[3]; val t = n.groupValues[3]
        if (r != t) return if (r.isEmpty() || t.isEmpty() || r == p || t == q) r.compareTo(t) else words(r, t)
        // Only the way the number is written differs, e.g. 01 and 1
        return p.compareTo(q)
    }
    private fun part(p: String, q: String): Int {
        val m = PART.find(p); val n = PART.find(q)
        if (m == null || n == null) return if (m == null && n == null) words(p, q) else if (m == null) -1 else 1
        return compareValuesBy(m, n, { it.groupValues[1].toLong() }, { it.groupValues[2] })
    }
    /** What follows the shorter version makes the longer one a pre-release of it */
    private fun preRelease(next: Part) = next.separator == "-" && next.text.first().isLetter()
    override fun compare(a: String, b: String): Int {
        val x = parts(a); val y = parts(b)
        for (i in 0 until maxOf(x.size, y.size)) {
            val p = x.getOrNull(i) ?: return if (preRelease(y[i])) 1 else -1
            val q = y.getOrNull(i) ?: return if (preRelease(x[i])) -1 else 1
            // A pre-release comes before anything else at the same place: 3.0-beta < 3.0 < 3.0.alpha
            if (preRelease(p) != preRelease(q)) return if (preRelease(p)) -1 else 1
            val c = part(p.text, q.text)
            if (c != 0) return c
        }
        return a.compareTo(b)
    }
}

/**
 * What an app needs to update itself: the newest version for its platform, where to get it, and what is new.
 * Update channels: stable for everyone; testing and development (nightly) only with a tester invitation, as for images.
 * A channel includes the more stable ones, so a newer stable version also reaches people on testing.
 */
@Component
class AppFeed(private val catalog: CatalogService, private val links: FileLinks, private val apps: AppRepository, private val lines: ReleaseLines) {
    fun allowed(tester: Boolean) = if (tester) listOf(Channel.RELEASE, Channel.TESTING, Channel.NIGHTLY) else listOf(Channel.RELEASE)

    /**
     * [present]: the catalog read once by a caller that needs it several times.
     * [line]: only versions of this release line, so that an app on 2.6 is not offered 3.0.
     */
    fun feed(slug: String, tester: Boolean, base: String, wanted: Channel = Channel.RELEASE,
             present: List<ReleaseFile> = catalog.present(), line: String? = null): AppFeedView? {
        val app = apps.findBySlug(slug) ?: return null
        val allowed = allowed(tester)
        val chosen = wanted.takeIf { it in allowed } ?: Channel.RELEASE
        val channels = allowed.take(allowed.indexOf(chosen) + 1).toSet()
        val inChannels = present
            .filter { it.offered && it.release.product == app.slug && it.release.channel in channels && it.kind == FileKind.APP }
            .mapNotNull { f -> links.where(f)?.let { f } }
        val files = if (line == null) inChannels else inChannels.filter { it.release.line == line }
        if (files.isEmpty()) return null
        val known = lines.all(app.slug).filter { l -> inChannels.any { it.release.line == l.slug } }
            .map { AppLineView(it.slug, it.name, it.status.name.lowercase(), it.status.supported, it.supportUntil?.toString()) }
        // Two installers for one platform in one release: the later one
        val newest = compareBy<ReleaseFile, String>(Versions) { it.release.version }.thenBy { it.release.publishedAt }.thenBy { it.createdAt }.reversed()
        val releases = files.map { it.release }.distinctBy { it.id }
            .sortedWith(compareBy<Release, String>(Versions) { it.version }.thenBy { it.publishedAt }.reversed())
            .map { view(it) }
        val byslug = files.groupBy { it.device }
        val platforms = app.platforms.mapNotNull { platform ->
            val f = byslug[platform.slug]?.sortedWith(newest)?.first() ?: return@mapNotNull null
            AppPlatformView(platform.slug, platform.label, platform.os, platform.arch, f.release.version, channel(f.release.channel),
                day(f.release), f.filename, f.size, f.sha256, "$base/download/file/${f.id}/${f.filename}", f.release.lineSlug)
        }
        return AppFeedView(app.slug, app.name, "$base/apps/${app.slug}", channel(chosen), allowed.map { channel(it) },
            releases.first(), releases.take(10), platforms, line, known)
    }

    private fun view(r: Release) = AppReleaseView(r.version, channel(r.channel), r.title, r.notes, day(r), r.lineSlug)
    private fun day(r: Release) = r.publishedAt?.atOffset(ZoneOffset.UTC)?.toLocalDate()?.toString()

    companion object {
        fun channel(c: Channel) = when (c) { Channel.RELEASE -> "stable"; Channel.TESTING -> "testing"; Channel.NIGHTLY -> "development" }
        fun channelOf(name: String?) = Channel.entries.firstOrNull { channel(it) == name || it.name.equals(name, true) }
    }
}

data class PlatformInput(val slug: String = "", val label: String = "", val os: String = "other", val arch: String = "", val position: Int = 0)
data class AppInput(val slug: String = "", val name: String = "", val repo: String = "", val description: String = "", val icon: String = "",
                    val position: Int = 0, val platforms: List<PlatformInput> = emptyList())
data class PlatformView(val id: UUID, val slug: String, val label: String, val os: String, val arch: String, val position: Int)
data class AppView(val id: UUID, val slug: String, val name: String, val repo: String, val description: String, val icon: String,
                   val position: Int, val platforms: List<PlatformView>) {
    constructor(a: App) : this(a.id!!, a.slug, a.name, a.repo, a.description, a.icon, a.position,
        a.platforms.map { PlatformView(it.id!!, it.slug, it.label, it.os, it.arch, it.position) })
}

/** Apps and their platforms, kept in the admin pages */
@Service
@Transactional
class AppService(private val apps: AppRepository, private val platforms: AppPlatformRepository,
                 private val devices: DeviceRepository, private val releases: ReleaseRepository, private val files: ReleaseFileRepository) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    fun all(): List<App> = apps.findAllByOrderByPositionAscNameAsc()
    private fun used(platform: String) = files.findAllPresent().any { it.device == platform && it.release.status != ReleaseStatus.DELETED }

    fun save(id: UUID?, input: AppInput): App {
        val slug = input.slug.trim()
        if (!DeviceService.SLUG.matches(slug) || slug == IMAGES) fail(HttpStatus.BAD_REQUEST, "the slug has lowercase letters, digits and dashes, and is not $IMAGES")
        // Releases keep it in a column of 60
        if (slug.length > 60) fail(HttpStatus.BAD_REQUEST, "the slug may have 60 characters")
        if (input.name.isBlank()) fail(HttpStatus.BAD_REQUEST, "name is required")
        if (input.repo.isNotBlank() && !REPO.matches(input.repo.trim())) fail(HttpStatus.BAD_REQUEST, "repo is owner/name")
        if (listOf(input.name, input.description, input.icon).any { it.length > 255 }) fail(HttpStatus.BAD_REQUEST, "texts may have 255 characters")
        val app = if (id == null) App(slug, "") else apps.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        apps.findBySlug(slug)?.let { if (it.id != app.id) fail(HttpStatus.CONFLICT, "There already is an app $slug") }
        if (app.slug != slug && releases.findAll().any { it.product == app.slug && it.status != ReleaseStatus.DELETED })
            fail(HttpStatus.CONFLICT, "${app.slug} has releases, so it keeps its slug")
        app.slug = slug; app.name = input.name.trim(); app.repo = input.repo.trim(); app.description = input.description.trim()
        app.icon = input.icon.trim(); app.position = input.position
        // Platforms: by slug; one that files use stays
        val wanted = input.platforms.associateBy { it.slug.trim() }
        if (wanted.size != input.platforms.size) fail(HttpStatus.BAD_REQUEST, "each platform needs its own slug")
        for (p in app.platforms.filter { it.slug !in wanted })
            if (used(p.slug)) fail(HttpStatus.CONFLICT, "Files use ${p.slug}, so it stays") else app.platforms.remove(p)
        for ((pslug, p) in wanted) {
            if (!DeviceService.SLUG.matches(pslug)) fail(HttpStatus.BAD_REQUEST, "platform slugs have lowercase letters, digits and dashes")
            if (p.label.isBlank() || p.label.length > 255 || p.arch.length > 60) fail(HttpStatus.BAD_REQUEST, "each platform needs a name")
            if (p.os !in OS) fail(HttpStatus.BAD_REQUEST, "os is one of ${OS.joinToString()}")
            if (devices.findBySlug(pslug) != null) fail(HttpStatus.CONFLICT, "$pslug is a device")
            platforms.findBySlug(pslug)?.let { if (it.app.id == null || it.app.id != app.id) fail(HttpStatus.CONFLICT, "Another app has the platform $pslug") }
            val platform = app.platforms.firstOrNull { it.slug == pslug } ?: AppPlatform(app, pslug, "").also { app.platforms.add(it) }
            platform.label = p.label.trim(); platform.os = p.os; platform.arch = p.arch.trim(); platform.position = p.position
        }
        return apps.save(app)
    }

    fun delete(id: UUID) {
        val app = apps.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        if (releases.findAll().any { it.product == app.slug && it.status != ReleaseStatus.DELETED }) fail(HttpStatus.CONFLICT, "${app.name} has releases; delete them first")
        apps.delete(app)
    }

    companion object {
        val OS = listOf("windows", "macos", "linux", "android", "ios", "other")
        val REPO = Regex("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
    }
}

/** The ImageWriter, so that it can update itself from the start; changed or removed in the admin pages like any app */
@Component
class DefaultApps(private val apps: AppRepository, private val service: AppService, private val settings: ReleaseSettingsRepository) {
    @EventListener(ApplicationReadyEvent::class)
    @Transactional
    fun create() {
        // Only once: an app an admin deleted stays deleted
        val done = settings.findById(1).orElseGet { ReleaseSettings() }
        if (done.appsCreated) return
        done.appsCreated = true
        settings.save(done)
        if (apps.count() > 0) return
        service.save(null, AppInput("imagewriter", "ImageWriter", "OpenHD/OpenHD-ImageWriter", "Writes OpenHD images to cards", "bi-sd-card", 10, listOf(
            PlatformInput("imagewriter-windows", "Windows", "windows", "x86", 10),
            PlatformInput("imagewriter-macos-arm64", "macOS (Apple silicon)", "macos", "arm64", 20),
            PlatformInput("imagewriter-macos-x64", "macOS (Intel)", "macos", "x86_64", 30),
            PlatformInput("imagewriter-ubuntu-noble", "Ubuntu 24.04 (.deb)", "linux", "amd64", 40),
            PlatformInput("imagewriter-ubuntu-jammy", "Ubuntu 22.04 (.deb)", "linux", "amd64", 50),
        )))
    }
}

/** For the download page of an app, for apps that look for updates, and for CI; changing only for admins */
@RestController
class AppController(private val feed: AppFeed, private val service: AppService, private val testers: TesterService) {
    @GetMapping("/api/apps")
    fun list() = service.all().map { AppView(it) }

    @LogRequest(type = "LIST", origin = "AppFeed", description = "App updates")
    @GetMapping("/api/apps/{product}")
    fun feed(@PathVariable product: String, @RequestParam(required = false) channel: String?, @RequestParam(required = false) line: String?,
             @RequestHeader(TesterController.HEADER, required = false) token: String?): AppFeedView {
        val app = service.all().firstOrNull { it.slug == product } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "No such app")
        val wanted = if (channel == null) Channel.RELEASE else AppFeed.channelOf(channel)
            ?: throw ResponseStatusException(HttpStatus.BAD_REQUEST, "channel is stable, testing or development")
        val tester = token?.let { try { testers.tester(it) } catch (e: Exception) { null } } != null
        // Without an invitation the answer is for stable; its channel field says so
        return feed.feed(app.slug, tester, ServletUriComponentsBuilder.fromCurrentContextPath().toUriString(), wanted, line = line?.takeIf { it.isNotBlank() })
            ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, if (line.isNullOrBlank()) "${app.name} has no released version yet" else "${app.name} has no version in the line $line")
    }

    @PostMapping("/api/catalog/apps")
    fun create(@RequestBody input: AppInput) = AppView(service.save(null, input))

    @PutMapping("/api/catalog/apps/{id}")
    fun update(@PathVariable id: UUID, @RequestBody input: AppInput) = AppView(service.save(id, input))

    @DeleteMapping("/api/catalog/apps/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)
}
