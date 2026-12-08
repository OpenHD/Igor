package org.openhdfpv.angularbackend.release

import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.buildartefact.ImageEntity
import org.openhdfpv.angularbackend.buildartefact.ImageUrl
import org.openhdfpv.angularbackend.imager.ImagesList
import org.openhdfpv.angularbackend.imager.ImagesListRepository
import org.openhdfpv.angularbackend.oscategory.OsCategory
import org.openhdfpv.angularbackend.oscategory.OsCategoryService
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.HttpStatus
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.UUID

data class NewRelease(val version: String = "", val channel: Channel? = null, val commit: String? = null, val buildUrl: String? = null)
data class NewFile(
    val filename: String = "", val size: Long = 0, val sha256: String = "",
    val extractSize: Long = 0, val extractSha256: String = "",
    val name: String = "", val description: String = "", val icon: String = "", val category: String = "",
    val initFormat: String = "systemd"
)

@Service
@Transactional
class ReleaseService(
    private val releases: ReleaseRepository,
    private val images: BuildImagesRepository,
    private val lists: ImagesListRepository,
    private val categories: OsCategoryService,
    private val store: ImageStore
) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private fun check(ok: Boolean, message: String) = if (!ok) fail(HttpStatus.BAD_REQUEST, message) else Unit
    private fun requireStore() {
        if (!store.enabled) fail(HttpStatus.SERVICE_UNAVAILABLE, "No image storage configured")
    }

    fun get(id: UUID): Release = releases.findById(id).filter { it.status != ReleaseStatus.DELETED }
        .orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such release") }

    private fun draft(id: UUID) = get(id).also {
        if (it.status != ReleaseStatus.DRAFT) fail(HttpStatus.CONFLICT, "${it.version} is already published")
    }

    /** Repeating a failed build continues the same draft. */
    fun create(new: NewRelease, createdBy: String): Release {
        requireStore()
        val channel = new.channel ?: fail(HttpStatus.BAD_REQUEST, "channel is required")
        check(NAME.matches(new.version), "version may only contain letters, digits and . _ -")
        check(new.buildUrl == null || new.buildUrl.length < 255 && new.buildUrl.startsWith("https://"), "buildUrl must be an https address")
        check((new.commit ?: "").length < 100, "commit is too long")
        releases.findByChannelAndVersionAndStatusNot(channel, new.version, ReleaseStatus.DELETED)?.let { return draft(it.id!!) }
        return releases.save(Release(new.version, channel, new.commit, new.buildUrl, createdBy))
    }

    fun addFile(id: UUID, new: NewFile): Pair<ReleaseFile, Upload> {
        requireStore()
        val release = draft(id)
        check(NAME.matches(new.filename), "filename may only contain letters, digits and . _ -")
        check(new.size in 1..MAX_SIZE, "size must be between 1 byte and 5 GiB")
        check(new.extractSize > 0, "extractSize is required")
        check(SHA256.matches(new.sha256) && SHA256.matches(new.extractSha256), "sha256 and extractSha256 must be 64 lowercase hex digits")
        check(new.name.isNotBlank() && new.category.isNotBlank(), "name and category are required")
        check(listOf(new.name, new.description, new.icon, new.category, new.initFormat).all { it.length <= 255 }, "texts may have 255 characters")
        requireUniqueFilename(new.filename, release)

        release.files.filter { it.filename == new.filename }.forEach { old ->
            store.delete(old.objectKey)
            release.files.remove(old)
        }
        val key = "${release.channel.endpoint}/${release.version}/${UUID.randomUUID()}/${new.filename}"
        val file = ReleaseFile(release, new.filename, key, new.size, new.sha256, new.extractSize, new.extractSha256,
            new.name.trim(), new.description, new.icon, new.category.trim(), new.initFormat)
        release.files.add(file)
        releases.saveAndFlush(release)
        return release.files.single { it.filename == new.filename } to store.upload(key, new.size, new.sha256)
    }

    /** Downloads are found by file name, so two images must never share one. */
    private fun requireUniqueFilename(filename: String, release: Release) {
        val own = release.files.mapNotNull { it.imageId }.toSet()
        val taken = images.findByIsDeletedFalse().any { image ->
            image.id !in own && image.urls.any { it.url.substringAfterLast('/').equals(filename, ignoreCase = true) }
        }
        if (taken) fail(HttpStatus.CONFLICT, "There already is an image with the file name $filename")
    }

    fun publish(id: UUID): Release {
        requireStore()
        val release = draft(id)
        check(release.files.isNotEmpty(), "The release has no files")
        for (file in release.files) {
            requireUniqueFilename(file.filename, release)
            val stored = store.inspect(file.objectKey) ?: fail(HttpStatus.CONFLICT, "${file.filename} has not been uploaded")
            if (stored.size != file.size || stored.sha256 != file.sha256) {
                fail(HttpStatus.CONFLICT, "${file.filename} was not uploaded correctly")
            }
        }
        for (file in release.files) {
            val category = categories.findCategoryByName(file.category)
                ?: categories.createOsCategory(OsCategory(name = file.category, icon = file.icon))
            val image = images.save(ImageEntity(
                name = file.name, description = file.description, icon = file.icon,
                urls = mutableListOf(ImageUrl(store.downloadUrl(file.objectKey), isAvailable = true, isDefault = true)),
                extractSize = file.extractSize, extractSha256 = file.extractSha256, imageDownloadSize = file.size,
                releaseDate = LocalDate.now(ZoneOffset.UTC).toString(), initFormat = file.initFormat, category = category
            ))
            file.imageId = image.id
        }
        list(release.channel).imageEntities.addAll(imagesOf(release))
        release.status = ReleaseStatus.PUBLISHED
        release.publishedAt = Instant.now()
        return releases.save(release)
    }

    /** Offers the same, tested files in another channel instead of building them again. */
    fun promote(id: UUID, channel: Channel): Release {
        val release = get(id)
        if (release.status != ReleaseStatus.PUBLISHED) fail(HttpStatus.CONFLICT, "${release.version} is not published yet")
        if (release.channel == channel) return release
        releases.findByChannelAndVersionAndStatusNot(channel, release.version, ReleaseStatus.DELETED)
            ?.let { fail(HttpStatus.CONFLICT, "${release.version} already exists in this channel") }
        val ids = release.files.mapNotNull { it.imageId }.toSet()
        list(release.channel).imageEntities.removeIf { it.id in ids }
        list(channel).imageEntities.addAll(imagesOf(release))
        release.channel = channel
        return releases.save(release)
    }

    fun delete(id: UUID) {
        val release = get(id)
        // First the storage: if that fails, everything stays and can be tried again
        release.files.forEach { store.delete(it.objectKey) }
        val ids = release.files.mapNotNull { it.imageId }.toSet()
        list(release.channel).imageEntities.removeIf { it.id in ids }
        imagesOf(release).forEach { it.isDeleted = true }
        release.status = ReleaseStatus.DELETED
        releases.save(release)
    }

    private fun imagesOf(release: Release) = images.findAllById(release.files.mapNotNull { it.imageId })

    private fun list(channel: Channel) = lists.findByEndpoint(channel.endpoint) ?: lists.save(
        ImagesList(name = "CI ${channel.endpoint}", endpoint = channel.endpoint, description = "Filled by CI")
    )

    companion object {
        private val NAME = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,119}")
        private val SHA256 = Regex("[0-9a-f]{64}")
        private const val MAX_SIZE = 5L shl 30 // limit of a single S3 upload
    }
}

@Component
class ReleaseCleanup(
    private val releases: ReleaseRepository,
    private val service: ReleaseService,
    private val store: ImageStore,
    @Value("\${igor.nightly.keep-days}") private val keepDays: Long,
    @Value("\${igor.nightly.keep-count}") private val keepCount: Int
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    @Scheduled(cron = "0 30 3 * * *")
    fun run() = run(Instant.now())

    fun run(now: Instant) {
        if (!store.enabled) return
        val nightlies = releases.findByChannelAndStatusOrderByPublishedAtDesc(Channel.NIGHTLY, ReleaseStatus.PUBLISHED)
            .drop(keepCount).filter { it.publishedAt!! < now - Duration.ofDays(keepDays) }
        // Builds that failed half-way
        val drafts = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED)
            .filter { it.status == ReleaseStatus.DRAFT && it.createdAt < now - Duration.ofDays(2) }
        for (release in nightlies + drafts) try {
            service.delete(release.id!!)
            logger.info("Deleted ${release.channel} ${release.version}")
        } catch (e: Exception) {
            logger.warn("Could not delete ${release.channel} ${release.version}, trying again tomorrow", e)
        }
    }
}
