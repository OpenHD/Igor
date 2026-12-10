package org.openhdfpv.angularbackend.catalog

import jakarta.servlet.http.HttpServletRequest
import org.openhdfpv.angularbackend.imager.ImagesListRepository
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.LineStatus
import org.openhdfpv.angularbackend.release.Release
import org.openhdfpv.angularbackend.release.ReleaseLine
import org.openhdfpv.angularbackend.release.ReleaseLines
import org.openhdfpv.angularbackend.release.isApp
import org.openhdfpv.angularbackend.release.IMAGES
import org.openhdfpv.angularbackend.release.lineSlug
import org.openhdfpv.angularbackend.release.ReleaseFile
import org.openhdfpv.angularbackend.requeststats.LogRequest
import org.openhdfpv.angularbackend.storage.StorageRole
import org.openhdfpv.angularbackend.storage.StorageService
import org.openhdfpv.angularbackend.tester.TesterController
import org.openhdfpv.angularbackend.tester.Tester
import org.openhdfpv.angularbackend.tester.TesterService
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import org.springframework.web.servlet.support.ServletUriComponentsBuilder
import java.time.ZoneOffset
import java.util.UUID

/**
 * What the ImageWriter shows, with everything it needs spelled out: no guessing from names.
 * Without invitation only released versions; testers (X-Igor-Tester) also get testing and nightly builds.
 */
@RestController
class ImageWriterFeed(
    private val catalog: CatalogService,
    private val links: FileLinks,
    private val apps: AppFeed,
    private val devices: DeviceService,
    private val testers: TesterService,
    private val lists: ImagesListRepository,
    private val manufacturers: Manufacturers,
    private val lines: ReleaseLines
) {
    private fun tester(token: String?) = token?.let { try { testers.tester(it) } catch (e: Exception) { null } }
    private fun where(file: ReleaseFile) = links.where(file)

    @LogRequest(type = "LIST", origin = "ImageWriterCatalog", description = "ImageWriter catalog")
    @GetMapping("/api/imagewriter/catalog")
    fun catalog(@RequestHeader(TesterController.HEADER, required = false) token: String?): Map<String, Any?> = build(tester(token))

    /** The catalog for a tester (all channels) or for everybody (null: released versions only) */
    fun build(tester: Tester?, present: List<ReleaseFile> = catalog.present()): Map<String, Any?> {
        val channels = if (tester != null) Channel.entries.toSet() else setOf(Channel.RELEASE)
        val known = devices.all()
        val byslug = known.associateBy { it.slug }
        val base = ServletUriComponentsBuilder.fromCurrentContextPath().toUriString()
        val offered = present.filter { it.offered && !it.release.isApp && it.release.channel in channels && where(it) != null }
        val release = lists.findByEndpoint(Channel.RELEASE.endpoint)
        // Newer ImageWriters update themselves from their own releases in Igor; the version in the old list is the fallback
        // Stable here, if the ImageWriter is an app in Igor; ImageWriters with an update channel ask /api/apps/<slug>
        val update = apps.feed(IMAGEWRITER, false, base, present = present)
        val imageLines = lines.all(IMAGES)
        val lineOf = imageLines.associateBy { it.slug }
        fun line(r: Release) = r.line?.let { lineOf[it] }
        val recommended = recommended(offered, lineOf)
        val newestFirst = compareBy<ReleaseFile, String>(Versions) { it.release.version }.thenBy { it.release.publishedAt }.reversed()
        return mapOf(
            "imager" to (update?.let { imagerBlock(it) } ?: mapOf("latest_version" to (release?.latestVersion ?: ""), "url" to (release?.url ?: ""))),
            "tester" to tester?.let { mapOf("name" to it.name) },
            "manufacturers" to manufacturers.all().map {
                mapOf("slug" to it.slug, "name" to it.name, "description" to it.description, "icon" to it.icon, "position" to it.position)
            },
            // Release lines with something offered, stable first: the ImageWriter shows older lines below the current one
            "lines" to imageLines.filter { l -> offered.any { it.release.line == l.slug } }.map { lineView(it) },
            // What is new in each offered version; Markdown
            "releases" to offered.sortedWith(newestFirst).map { it.release }.distinctBy { it.id }.map { r ->
                mapOf("version" to r.version, "channel" to channelName(r.channel), "title" to r.title, "notes" to r.notes, "branch" to r.branch,
                    "line" to r.lineSlug, "line_name" to line(r)?.name, "line_status" to line(r)?.status?.name?.lowercase(),
                    "release_date" to r.publishedAt?.atOffset(ZoneOffset.UTC)?.toLocalDate()?.toString())
            },
            "devices" to known.map {
                mapOf("slug" to it.slug, "name" to it.name, "manufacturer" to it.manufacturer, "manufacturer_name" to it.manufacturerName,
                    "description" to it.description, "icon" to it.icon, "position" to it.position)
            },
            "images" to offered.sortedWith(newestFirst.thenBy { it.filename }).map { f ->
                val device = byslug[f.device]
                mapOf(
                    "id" to f.id, "name" to f.name, "description" to f.description, "version" to f.release.version,
                    "channel" to channelName(f.release.channel), "branch" to f.release.branch, "build" to f.build,
                    "line" to f.release.lineSlug, "line_name" to line(f.release)?.name, "line_status" to line(f.release)?.status?.name?.lowercase(),
                    "supported" to (line(f.release)?.status?.supported ?: true),
                    // The one to pick for this device: the newest stable version of the stable line
                    "recommended" to (f.id in recommended),
                    "kind" to f.kind.name.lowercase(),
                    "device" to f.device, "platform" to f.device, "board_name" to device?.name,
                    "manufacturer" to device?.manufacturer, "manufacturer_name" to device?.manufacturerName,
                    "category" to f.category,
                    "url" to "$base/download/file/${f.id}/${f.filename}",
                    "extract_size" to f.extractSize, "extract_sha256" to f.extractSha256, "image_download_size" to f.size,
                    "release_date" to f.release.publishedAt?.atOffset(ZoneOffset.UTC)?.toLocalDate()?.toString(),
                    "init_format" to f.initFormat, "icon" to f.icon
                )
            }
        )
    }

    private fun lineView(l: ReleaseLine) = mapOf("slug" to l.slug, "name" to l.name, "status" to l.status.name.lowercase(),
        "supported" to l.status.supported, "branch" to l.branch, "description" to l.description,
        "target_date" to l.targetDate?.toString(), "support_until" to l.supportUntil?.toString())

    /**
     * For each device (or category, for files without one) and kind: the newest released file of the stable line.
     * Without a stable line, or when the stable line has nothing for it: the newest released file.
     */
    private fun recommended(offered: List<ReleaseFile>, lineOf: Map<String, ReleaseLine>): Set<java.util.UUID> {
        val released = offered.filter { it.release.channel == Channel.RELEASE && it.kind == org.openhdfpv.angularbackend.release.FileKind.IMAGE }
        val newest = compareBy<ReleaseFile, String>(Versions) { it.release.version }.thenBy { it.release.publishedAt }
        return released.groupBy { it.device ?: "category:${it.category}" }.values.mapNotNull { files ->
            val stable = files.filter { f -> f.release.line?.let { lineOf[it] }?.status == LineStatus.STABLE }
            (stable.ifEmpty { files.filter { f -> f.release.line?.let { lineOf[it] }?.status?.supported ?: true }.ifEmpty { files } })
                .maxWithOrNull(newest)?.id
        }.toSet()
    }

    /** latest_version and url as older ImageWriters read them; the rest lets newer ones download the installer of their platform */
    private fun imagerBlock(feed: AppFeedView) = mapOf(
        "latest_version" to feed.latest.version, "url" to feed.page,
        "channel" to feed.latest.channel, "title" to feed.latest.title, "release_date" to feed.latest.releaseDate,
        "releases" to feed.releases.map { mapOf("version" to it.version, "channel" to it.channel, "title" to it.title, "notes" to it.notes, "release_date" to it.releaseDate) },
        "files" to feed.platforms.associate { it.slug to mapOf("version" to it.version, "url" to it.url, "filename" to it.filename, "size" to it.size, "sha256" to it.sha256) }
    )

    companion object { const val IMAGEWRITER = "imagewriter" }

    private fun channelName(c: Channel) = when (c) { Channel.RELEASE -> "stable"; Channel.TESTING -> "testing"; Channel.NIGHTLY -> "development" }

    /** Sends people to a storage location that has the file, and counts the download */
    @LogRequest(type = "DOWNLOAD", origin = "CatalogDownload", relatedEntity = true, description = "Catalog file")
    @GetMapping("/download/file/{id}/{filename}")
    fun download(@PathVariable id: UUID, @PathVariable filename: String, request: HttpServletRequest): ResponseEntity<Any> {
        val file = try { catalog.file(id) } catch (e: Exception) { null }
        if (file == null || !file.offered || file.filename != filename) return ResponseEntity.status(HttpStatus.NOT_FOUND).build()
        val url = where(file) ?: return ResponseEntity.status(HttpStatus.GONE).build()
        file.imageId?.let { request.setAttribute(LogRequest.IMAGE_ID, it) }
        catalog.countDownload(file)
        return ResponseEntity.status(HttpStatus.FOUND).header("Location", url).build()
    }
}
