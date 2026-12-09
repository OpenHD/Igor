package org.openhdfpv.angularbackend.release

import org.openhdfpv.angularbackend.catalog.CatalogService
import org.openhdfpv.angularbackend.catalog.DeviceService
import org.openhdfpv.angularbackend.catalog.LegacyImages
import org.openhdfpv.angularbackend.storage.StorageService
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import java.time.Instant
import java.util.UUID

data class NewRelease(val version: String = "", val channel: Channel? = null, val commit: String? = null, val buildUrl: String? = null)
data class NewFile(
    val filename: String = "", val size: Long = 0, val sha256: String = "",
    val extractSize: Long = 0, val extractSha256: String = "",
    val name: String = "", val description: String = "", val icon: String = "",
    /** Group in older ImageWriters; default: the name of the device */
    val category: String = "",
    val initFormat: String = "systemd",
    /** Slug of a device, see /api/devices */
    val device: String? = null,
    val kind: FileKind = FileKind.IMAGE
)

@Service
@Transactional
class ReleaseService(
    private val releases: ReleaseRepository,
    private val storage: StorageService,
    private val devices: DeviceService,
    private val legacy: LegacyImages,
    private val catalog: CatalogService
) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private fun check(ok: Boolean, message: String) = if (!ok) fail(HttpStatus.BAD_REQUEST, message) else Unit
    private fun primary() = storage.primary() ?: fail(HttpStatus.SERVICE_UNAVAILABLE, "No image storage configured")

    fun get(id: UUID): Release = releases.findById(id).filter { it.status != ReleaseStatus.DELETED }
        .orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such release") }

    private fun draft(id: UUID) = get(id).also {
        if (it.status != ReleaseStatus.DRAFT) fail(HttpStatus.CONFLICT, "${it.version} is already published")
    }

    /** Repeating a failed build continues the same draft. */
    fun create(new: NewRelease, createdBy: String): Release {
        primary()
        val channel = new.channel ?: fail(HttpStatus.BAD_REQUEST, "channel is required")
        check(NAME.matches(new.version), "version may only contain letters, digits and . _ -")
        check(new.buildUrl == null || new.buildUrl.length < 255 && new.buildUrl.startsWith("https://"), "buildUrl must be an https address")
        check((new.commit ?: "").length < 100, "commit is too long")
        releases.findByChannelAndVersionAndStatusNot(channel, new.version, ReleaseStatus.DELETED)?.let { return draft(it.id!!) }
        return releases.save(Release(new.version, channel, new.commit, new.buildUrl, createdBy))
    }

    /** Release of this version, a new one if there is none; for uploads in the admin pages, which may add to published ones */
    fun forUpload(version: String, channel: Channel, createdBy: String, releaseDate: java.time.LocalDate? = null): Release {
        check(NAME.matches(version), "version may only contain letters, digits and . _ -")
        check(releaseDate == null || !releaseDate.isAfter(java.time.LocalDate.now(java.time.ZoneOffset.UTC)), "the release date may not be in the future")
        val release = releases.findByChannelAndVersionAndStatusNot(channel, version, ReleaseStatus.DELETED)
            ?: releases.save(Release(version, channel, null, null, createdBy, autoPublish = true))
        // Kept until it is published; publish() takes it instead of the current time
        if (releaseDate != null && release.status == ReleaseStatus.DRAFT) {
            release.publishedAt = releaseDate.atStartOfDay(java.time.ZoneOffset.UTC).toInstant()
        }
        return release
    }

    /** Checks what describes a file, and makes the entry; the caller stores the file */
    fun newFile(release: Release, new: NewFile, checksums: Boolean): ReleaseFile {
        check(NAME.matches(new.filename), "filename may only contain letters, digits and . _ -")
        check(new.size in 1..MAX_SIZE, "size must be between 1 byte and 50 GiB")
        if (checksums) {
            check(new.extractSize > 0, "extractSize is required")
            check(SHA256.matches(new.sha256) && SHA256.matches(new.extractSha256), "sha256 and extractSha256 must be 64 lowercase hex digits")
        }
        val device = new.device?.let { devices.bySlug(it) ?: fail(HttpStatus.BAD_REQUEST, "There is no device $it, see /api/devices") }
        val category = new.category.trim().ifBlank { device?.name ?: "" }
        check(new.name.isNotBlank() && category.isNotBlank(), "name and device (or category) are required")
        check(listOf(new.name, new.description, new.icon, category, new.initFormat).all { it.length <= 255 }, "texts may have 255 characters")
        requireUniqueFilename(new.filename, release)
        release.files.filter { it.filename == new.filename }.forEach { old ->
            // A file deleted for good is only a record; uploading it again replaces it
            if (old.purgedAt == null && old.state != FileState.UPLOADING && old.state != FileState.FAILED) fail(HttpStatus.CONFLICT, "${new.filename} is already there")
            catalog.forget(old)
            release.files.remove(old)
        }
        val key = "${release.channel.endpoint}/${release.version}/${UUID.randomUUID()}/${new.filename}"
        return ReleaseFile(release, new.filename, key, new.size, new.sha256, new.extractSize, new.extractSha256,
            new.name.trim(), new.description, new.icon, category, new.initFormat,
            device = device?.slug, kind = new.kind, state = FileState.UPLOADING)
    }

    fun addFile(id: UUID, new: NewFile): Pair<ReleaseFile, Upload> {
        val bucket = storage.bucket(primary())
        val release = draft(id)
        check(new.size <= SINGLE_UPLOAD, "A single upload may have 5 GiB, larger files can be uploaded in the admin pages")
        val file = newFile(release, new, checksums = true)
        release.files.add(file)
        releases.saveAndFlush(release)
        return release.files.single { it.filename == new.filename } to bucket.presignPut(file.objectKey, new.size, new.sha256)
    }

    /** Downloads are found by file name, so two files must never share one. */
    fun requireUniqueFilename(filename: String, release: Release) {
        val taken = catalog.present().any { it.release.id != release.id && it.filename.equals(filename, ignoreCase = true) }
        if (taken) fail(HttpStatus.CONFLICT, "There already is a file with the name $filename")
    }

    fun publish(id: UUID): Release {
        val location = primary()
        val bucket = storage.bucket(location)
        val release = draft(id)
        check(release.files.isNotEmpty(), "The release has no files")
        for (file in release.files.filter { it.state == FileState.UPLOADING }) {
            requireUniqueFilename(file.filename, release)
            val stored = bucket.inspect(file.objectKey) ?: fail(HttpStatus.CONFLICT, "${file.filename} has not been uploaded")
            if (stored.size != file.size || stored.sha256 != file.sha256) fail(HttpStatus.CONFLICT, "${file.filename} was not uploaded correctly")
            file.state = FileState.READY
            catalog.stored(file, location)
        }
        if (release.files.any { it.state != FileState.READY }) fail(HttpStatus.CONFLICT, "Some files are still being checked")
        release.status = ReleaseStatus.PUBLISHED
        // An older image taken over keeps the day it was released
        release.publishedAt = release.publishedAt ?: Instant.now()
        release.files.forEach { activate(it) }
        return releases.save(release)
    }

    /** A checked file of a published release: offered from now on */
    fun activate(file: ReleaseFile) {
        if (file.release.status != ReleaseStatus.PUBLISHED || file.state != FileState.READY) return
        legacy.create(file, storage.bucket(primary()).url(file.objectKey))
    }

    /** Offers the same, tested files in another channel instead of building them again. */
    fun promote(id: UUID, channel: Channel): Release {
        val release = get(id)
        if (release.status != ReleaseStatus.PUBLISHED) fail(HttpStatus.CONFLICT, "${release.version} is not published yet")
        if (release.channel == channel) return release
        releases.findByChannelAndVersionAndStatusNot(channel, release.version, ReleaseStatus.DELETED)
            ?.let { fail(HttpStatus.CONFLICT, "${release.version} already exists in this channel") }
        release.files.forEach { legacy.move(it, release.channel, channel) }
        release.channel = channel
        return releases.save(release)
    }

    /** Unpublished: gone at once. Published: into the trash, where it can be taken back for a while. */
    fun delete(id: UUID) {
        val release = get(id)
        if (release.status == ReleaseStatus.DRAFT) {
            release.files.forEach { catalog.forget(it) }
            release.files.clear()
            release.status = ReleaseStatus.DELETED
        } else {
            release.files.filter { it.trashedAt == null }.forEach { catalog.trash(it) }
        }
        releases.save(release)
    }

    companion object {
        val NAME = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,119}")
        val SHA256 = Regex("[0-9a-f]{64}")
        const val MAX_SIZE = 50L shl 30
        const val SINGLE_UPLOAD = 5L shl 30 // limit of a single S3 upload
    }
}
