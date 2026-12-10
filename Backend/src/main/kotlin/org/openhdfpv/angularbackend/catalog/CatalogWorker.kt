package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.release.*
import org.openhdfpv.angularbackend.storage.StorageLocation
import org.openhdfpv.angularbackend.storage.StorageRole
import org.openhdfpv.angularbackend.storage.StorageService
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Lazy
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.tukaani.xz.XZInputStream
import java.io.BufferedInputStream
import java.io.InputStream
import java.security.DigestInputStream
import java.security.MessageDigest
import java.time.Duration
import java.time.Instant
import java.util.HexFormat
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.GZIPInputStream
import java.util.zip.ZipInputStream

data class Sums(val sha256: String, val extractSize: Long, val extractSha256: String)

/** What the ImageWriter checks: the checksum and size of the unpacked image. Unknown formats get none. */
fun sums(filename: String, input: InputStream, unpack: Boolean = true): Sums {
    val fileDigest = MessageDigest.getInstance("SHA-256")
    val file = DigestInputStream(BufferedInputStream(input, 1 shl 20), fileDigest)
    val name = filename.lowercase()
    val plain = PLAIN.any { name.endsWith(it) }
    val unpacked: InputStream? = when {
        !unpack -> null
        plain -> file
        name.endsWith(".xz") -> XZInputStream(file)
        name.endsWith(".gz") -> GZIPInputStream(file, 1 shl 16)
        name.endsWith(".zip") -> ZipInputStream(file).takeIf { it.nextEntry != null }
        else -> null
    }
    val buffer = ByteArray(1 shl 20)
    var extractSize = 0L
    var extractSha = ""
    if (unpacked != null) {
        val digest = MessageDigest.getInstance("SHA-256")
        while (true) {
            val n = unpacked.read(buffer)
            if (n < 0) break
            digest.update(buffer, 0, n)
            extractSize += n
        }
        extractSha = HexFormat.of().formatHex(digest.digest())
    }
    while (file.read(buffer) >= 0) Unit // the rest, for the checksum of the whole file
    return Sums(HexFormat.of().formatHex(fileDigest.digest()), extractSize, extractSha)
}

private val PLAIN = listOf(".img", ".iso", ".bin", ".raw")

/**
 * Work in the background: checksums of uploaded files, copies on all mirrors,
 * finding old files in storage, publishing uploads once they are checked.
 */
@Component
class CatalogWorker(
    private val files: ReleaseFileRepository,
    private val catalog: CatalogService,
    private val storage: StorageService,
    @Lazy private val releaseService: ReleaseService,
    private val releases: ReleaseRepository,
    @Value("\${igor.catalog.background:true}") private val background: Boolean
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private val executor = Executors.newSingleThreadExecutor { Thread(it, "catalog-worker").apply { isDaemon = true } }
    private val queued = AtomicBoolean(false)

    /**
     * Soon, not now: uploads should not wait for checksums. Always on its own thread, outside the caller's
     * transaction; in tests the caller waits for it.
     */
    fun kick() {
        if (!background) { executor.submit { run() }.get(); return }
        if (queued.compareAndSet(false, true)) executor.execute { queued.set(false); run() }
    }

    @Scheduled(fixedDelayString = "\${igor.catalog.interval:PT5M}", initialDelayString = "PT1M")
    fun scheduled() = kick()

    @Synchronized
    fun run() {
        try {
            discover()
            check()
            mirror()
            activate()
        } catch (e: Exception) {
            logger.warn("Catalog work failed, trying again later", e)
        }
    }

    private fun usable() = storage.all().filter { it.enabled }
    private fun targets() = usable().filter { it.role != StorageRole.SOURCE }

    /** Files from before copies were recorded: look where they are */
    private fun discover() {
        val locations = targets()
        for (file in catalog.present().filter { it.state == FileState.READY && it.trashedAt == null }) {
            if (catalog.copiesOf(file).isNotEmpty()) continue
            for (location in locations) try {
                if (storage.bucket(location).size(file.objectKey) == file.size) catalog.stored(file, location)
            } catch (e: Exception) {
                logger.info("Could not look into ${location.name}: ${e.message}")
            }
        }
    }

    /** Where to read a file from: the primary first, sources last */
    private fun source(file: ReleaseFile): Pair<StorageLocation, String>? {
        val locations = usable().associateBy { it.id!! }
        return catalog.copiesOf(file).filter { it.state == CopyState.OK }
            .mapNotNull { c -> locations[c.locationId]?.let { it to (c.objectKey ?: file.objectKey) } }
            .minByOrNull { it.first.role.ordinal }
    }

    private fun check() {
        for (file in files.findByState(FileState.CHECKING)) {
            if (file.purgedAt != null) continue
            val (location, key) = source(file) ?: continue
            try {
                val image = file.kind != FileKind.APP
                val sums = storage.bucket(location).open(key).use { sums(file.filename, it, unpack = image) }
                file.sha256 = sums.sha256
                file.extractSize = sums.extractSize
                file.extractSha256 = sums.extractSha256
                file.state = FileState.READY
                file.message = if (image && sums.extractSha256.isEmpty()) "Unknown format: the ImageWriter cannot check it after writing" else null
                logger.info("Checked ${file.filename}")
            } catch (e: Exception) {
                file.state = FileState.FAILED
                file.message = "Could not be read: ${e.message}".take(500)
                logger.warn("Could not check ${file.filename}", e)
            }
            files.save(file)
        }
    }

    private fun mirror() {
        val targets = targets()
        val wanted = catalog.present().filter {
            it.state == FileState.READY && it.trashedAt == null &&
                (it.release.status == ReleaseStatus.PUBLISHED || it.release.autoPublish)
        }
        for (file in wanted) {
            val copies = catalog.copiesOf(file).associateBy { it.locationId }
            for (target in targets) {
                val copy = copies[target.id]
                if (copy?.state == CopyState.OK) continue
                // Failed copies again after an hour, not every few minutes
                if (copy != null && copy.checkedAt > Instant.now() - Duration.ofHours(1)) continue
                val (from, key) = source(file) ?: break
                try {
                    val bucket = storage.bucket(target)
                    storage.bucket(from).open(key).use { bucket.put(file.objectKey, it, file.size) }
                    val size = bucket.size(file.objectKey)
                    if (size != file.size) error("has $size bytes instead of ${file.size}")
                    catalog.stored(file, target, file.objectKey)
                    if (file.imageId != null) catalog.addLegacyUrl(file, bucket.url(file.objectKey))
                    logger.info("Copied ${file.filename} to ${target.name}")
                } catch (e: Exception) {
                    catalog.stored(file, target, state = CopyState.FAILED, message = e.message ?: e.javaClass.simpleName)
                    logger.warn("Could not copy ${file.filename} to ${target.name}: ${e.message}")
                }
            }
        }
    }

    /** Checked uploads become visible once the primary has them */
    private fun activate() {
        val primary = storage.primary() ?: return
        fun inPrimary(file: ReleaseFile) = catalog.copiesOf(file).any { it.locationId == primary.id && it.state == CopyState.OK }
        for (release in releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED)) try {
            val ready = release.files.filter { it.state == FileState.READY && it.purgedAt == null }
            if (release.status == ReleaseStatus.DRAFT && release.autoPublish) {
                if (ready.isNotEmpty() && ready.size == release.files.size && ready.all(::inPrimary)) releaseService.publish(release.id!!)
            } else if (release.status == ReleaseStatus.PUBLISHED) {
                ready.filter { it.imageId == null && inPrimary(it) }.forEach {
                    releaseService.activate(it)
                    files.save(it)
                }
            }
        } catch (e: Exception) {
            logger.warn("Could not publish ${release.version}", e)
        }
    }
}
