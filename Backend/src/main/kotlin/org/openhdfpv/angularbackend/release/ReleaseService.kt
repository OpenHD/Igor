package org.openhdfpv.angularbackend.release

import org.openhdfpv.angularbackend.catalog.CatalogService
import org.openhdfpv.angularbackend.catalog.DeviceService
import org.openhdfpv.angularbackend.catalog.LegacyImages
import org.openhdfpv.angularbackend.storage.StorageService
import org.openhdfpv.angularbackend.storage.StoredPart
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import java.time.Instant
import java.util.UUID

data class NewRelease(val version: String = "", val channel: Channel? = null, val commit: String? = null, val buildUrl: String? = null,
                      /** CI run; with it, a published test or nightly release takes the files of a new build */
                      val build: String? = null, val branch: String? = null,
                      /** IMAGES, or the slug of an app, see /api/apps */
                      val product: String = IMAGES)
/** Made or changed in Igor. Null leaves a field as it is. */
data class ReleaseEdit(val version: String? = null, val channel: Channel? = null, val title: String? = null, val notes: String? = null, val branch: String? = null,
                       /** Only when it is planned */
                       val product: String? = null,
                       /** Slug of a release line; empty: none. Null: found from the version (when planned or renamed) */
                       val line: String? = null)
data class NewFile(
    val filename: String = "", val size: Long = 0, val sha256: String = "",
    val extractSize: Long = 0, val extractSha256: String = "",
    val name: String = "", val description: String = "", val icon: String = "",
    /** Group in older ImageWriters; default: the name of the device */
    val category: String = "",
    val initFormat: String = "systemd",
    /** Slug of a device, see /api/devices; for apps one of its platforms, see /api/apps */
    val device: String? = null,
    val kind: FileKind = FileKind.IMAGE,
    /** CI run the file comes from */
    val build: String? = null,
    /** Upload in parts, see PART; small files are still sent in one piece */
    val parts: Boolean = false
)
data class PartInput(val sha256: String = "")
data class PartsDone(val parts: List<StoredPart> = emptyList())

@Service
@Transactional
class ReleaseService(
    private val releases: ReleaseRepository,
    private val storage: StorageService,
    private val devices: DeviceService,
    private val legacy: LegacyImages,
    private val catalog: CatalogService,
    private val apps: AppRepository,
    private val lines: ReleaseLines,
    private val stages: Stages,
    private val gate: StageGate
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
    /** IMAGES or an app that exists */
    private fun product(slug: String): String = slug.also {
        if (it != IMAGES && apps.findBySlug(it) == null) fail(HttpStatus.BAD_REQUEST, "There is no app $it, see /api/apps")
    }
    private fun app(release: Release) = apps.findBySlug(release.product) ?: fail(HttpStatus.CONFLICT, "The app ${release.product} was deleted")

    /** [run]: the GitHub run that proved to send it, if it did */
    fun create(new: NewRelease, createdBy: String, run: Long? = null): Release {
        primary()
        product(new.product)
        val channel = new.channel ?: fail(HttpStatus.BAD_REQUEST, "channel is required")
        check(NAME.matches(new.version), "version may only contain letters, digits and . _ -")
        check(new.buildUrl == null || new.buildUrl.length < 255 && new.buildUrl.startsWith("https://"), "buildUrl must be an https address")
        check((new.commit ?: "").length < 100, "commit is too long")
        check(new.build == null || BUILD.matches(new.build), "build may only contain letters, digits and . _ -")
        check(new.branch == null || BRANCH.matches(new.branch), "branch is not a branch name")
        if (channel != Channel.RELEASE && releases.findByProductAndChannelAndVersionAndStatusNot(new.product, Channel.RELEASE, new.version, ReleaseStatus.DELETED) != null)
            fail(HttpStatus.CONFLICT, "${new.version} is already released; build a new version")
        releases.findByProductAndChannelAndVersionAndStatusNot(new.product, channel, new.version, ReleaseStatus.DELETED)?.let { found ->
            notWithdrawn(found)
            gate.requireOwnRun(found, new.build, run)
            val release = if (new.build != null && open(found, new.build)) found else draft(found.id!!)
            // The newest build says where it comes from; a stage keeps the commit of the run it was cut from
            if (release.fromRun == null) new.commit?.let { release.commitId = it }
            new.buildUrl?.let { release.buildUrl = it }
            if (release.branch == null) release.branch = new.branch
            lines.assign(release)
            lines.requireOpen(release)
            stages.attach(release)
            return releases.save(release)
        }
        val release = Release(new.version, channel, new.commit, new.buildUrl, createdBy, branch = new.branch, product = new.product)
        lines.assign(release)
        lines.requireOpen(release)
        // 3.0.0-beta2 built by CI without Igor still joins 3.0.0
        stages.attach(release)
        return releases.save(release)
    }

    /** The final version Igor had built and that waits for a person, if there is one of this name */
    fun awaitingPerson(product: String, channel: Channel, version: String): Release? =
        releases.findByProductAndChannelAndVersionAndStatusNot(product, channel, version, ReleaseStatus.DELETED)?.takeIf { it.awaitsPerson }

    /** Testers were told it is gone: late jobs of its build bring nothing back */
    private fun notWithdrawn(r: Release) { if (r.withdrawnAt != null) fail(HttpStatus.CONFLICT, "${r.version} was withdrawn") }

    /** Takes files: a draft, or a published test or nightly release that gets a new build */
    private fun open(r: Release) = r.status == ReleaseStatus.DRAFT || (r.status == ReleaseStatus.PUBLISHED && r.channel != Channel.RELEASE)

    /**
     * Also takes files of [build] when the release has others of it: the jobs of one build publish one after the other,
     * and a stable release that the first job published still waits for the rest. Other builds stay out of it.
     */
    private fun open(r: Release, build: String?, except: ReleaseFile? = null) = open(r) ||
        (r.status == ReleaseStatus.PUBLISHED && build != null &&
            // A build that was replaced stays out, even though its files are still on record
            r.files.any { it !== except && it.build == build && it.purgedAt == null && it.trashedAt == null })

    /** Made in Igor before anything is built, e.g. the next release with its text */
    fun plan(edit: ReleaseEdit, createdBy: String): Release {
        val version = edit.version?.trim() ?: fail(HttpStatus.BAD_REQUEST, "version is required")
        check(NAME.matches(version), "version may only contain letters, digits and . _ -")
        val channel = edit.channel ?: Channel.TESTING
        val product = product(edit.product ?: IMAGES)
        if (releases.findByProductAndChannelAndVersionAndStatusNot(product, channel, version, ReleaseStatus.DELETED) != null) fail(HttpStatus.CONFLICT, "$version already exists in this channel")
        val release = Release(version, channel, null, null, createdBy, planned = true, product = product)
        texts(release, edit)
        line(release, edit.line)
        return releases.save(release)
    }

    /** Title, text and branch always; the version only as long as nobody could have seen it */
    fun edit(id: UUID, edit: ReleaseEdit): Release {
        val release = get(id)
        val version = edit.version?.trim()?.takeIf { it != release.version }
        val channel = edit.channel?.takeIf { it != release.channel }
        version?.let {
            if (release.status != ReleaseStatus.DRAFT) fail(HttpStatus.CONFLICT, "A published version keeps its name")
            check(NAME.matches(it), "version may only contain letters, digits and . _ -")
        }
        if (channel != null && release.status != ReleaseStatus.DRAFT) fail(HttpStatus.CONFLICT, "Use promote for published releases")
        if (version != null || channel != null) {
            // The pair it ends up with, not each change on its own
            val target = version ?: release.version
            releases.findByProductAndChannelAndVersionAndStatusNot(release.product, channel ?: release.channel, target, ReleaseStatus.DELETED)
                ?.takeIf { it.id != release.id }
                ?.let { fail(HttpStatus.CONFLICT, "$target already exists in this channel") }
            version?.let { release.version = it }
            channel?.let { release.channel = it }
        }
        texts(release, edit)
        if (edit.line != null) line(release, edit.line) else if (version != null) lines.assign(release, again = true)
        return releases.save(release)
    }

    /** Chosen by hand, or found from the version */
    private fun line(release: Release, slug: String?) {
        when {
            slug == null -> lines.assign(release, again = true)
            slug.isEmpty() -> release.line = ReleaseLines.NONE
            else -> release.line = (lines.bySlug(release.product, slug) ?: fail(HttpStatus.BAD_REQUEST, "There is no line $slug")).slug
        }
    }

    private fun texts(release: Release, edit: ReleaseEdit) {
        edit.title?.let { check(it.length <= 255, "the title may have 255 characters"); release.title = it.trim() }
        edit.notes?.let { check(it.length <= MAX_NOTES, "the text may have $MAX_NOTES characters"); release.notes = it }
        edit.branch?.let { check(it.isEmpty() || BRANCH.matches(it), "branch is not a branch name"); release.branch = it.ifEmpty { null } }
    }

    /** Release of this version, a new one if there is none; for uploads in the admin pages, which may add to published ones */
    fun forUpload(version: String, channel: Channel, createdBy: String, releaseDate: java.time.LocalDate? = null, product: String = IMAGES): Release {
        product(product)
        check(NAME.matches(version), "version may only contain letters, digits and . _ -")
        check(releaseDate == null || !releaseDate.isAfter(java.time.LocalDate.now(java.time.ZoneOffset.UTC)), "the release date may not be in the future")
        val release = releases.findByProductAndChannelAndVersionAndStatusNot(product, channel, version, ReleaseStatus.DELETED)
            ?: releases.save(Release(version, channel, null, null, createdBy, autoPublish = true, product = product).also { lines.assign(it); stages.attach(it) })
        notWithdrawn(release)
        stages.attach(release)
        // An admin who uploads into a planned release wants it out once the files are checked
        if (release.status == ReleaseStatus.DRAFT) release.autoPublish = true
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
        if (release.isApp) return newAppFile(release, new, checksums)
        if (checksums) {
            check(new.extractSize > 0, "extractSize is required")
            check(SHA256.matches(new.sha256) && SHA256.matches(new.extractSha256), "sha256 and extractSha256 must be 64 lowercase hex digits")
        }
        check(new.kind != FileKind.APP, "Apps are released as their own product")
        val device = new.device?.let { devices.bySlug(it) ?: fail(HttpStatus.BAD_REQUEST, "There is no device $it, see /api/devices") }
        val category = new.category.trim().ifBlank { device?.name ?: "" }
        check(new.name.isNotBlank() && category.isNotBlank(), "name and device (or category) are required")
        check(listOf(new.name, new.description, new.icon, category, new.initFormat).all { it.length <= 255 }, "texts may have 255 characters")
        replaceable(release, new.filename, new.build)
        return ReleaseFile(release, new.filename, key(release, new.filename), new.size, new.sha256, new.extractSize, new.extractSha256,
            new.name.trim(), new.description, new.icon, category, new.initFormat,
            device = device?.slug, kind = new.kind, state = FileState.UPLOADING, build = new.build)
    }

    /** An installer: one per platform; nothing to unpack, so only the checksum of the file */
    private fun newAppFile(release: Release, new: NewFile, checksums: Boolean): ReleaseFile {
        val app = app(release)
        val platform = app.platforms.firstOrNull { it.slug == new.device }
            ?: fail(HttpStatus.BAD_REQUEST, "device must be one of ${app.platforms.joinToString { it.slug }.ifEmpty { "the platforms of ${app.name}, which has none yet" }}")
        if (checksums) check(SHA256.matches(new.sha256), "sha256 must be 64 lowercase hex digits")
        check(listOf(new.name, new.description).all { it.length <= 255 }, "texts may have 255 characters")
        replaceable(release, new.filename, new.build)
        return ReleaseFile(release, new.filename, key(release, new.filename), new.size, new.sha256, 0, "",
            new.name.trim().ifBlank { "${app.name} ${release.version} for ${platform.label}" }, new.description, "",
            app.name, "", device = platform.slug, kind = FileKind.APP, state = FileState.UPLOADING, build = new.build)
    }

    private fun key(release: Release, filename: String) =
        (if (release.isApp) "apps/${release.product}/" else "") + "${release.channel.endpoint}/${release.version}/${UUID.randomUUID()}/$filename"

    private fun replaceable(release: Release, filename: String, build: String? = null) {
        requireUniqueFilename(filename, release)
        release.files.filter { it.filename == filename }.forEach { old ->
            val kept = old.purgedAt == null && old.state != FileState.UPLOADING && old.state != FileState.FAILED
            // A newer build may keep the name: the old file stays offered (under its own id and key) until the new one
            // is checked and supersedes it
            if (kept && build != null && old.build != null && old.build != build) return@forEach
            // A file deleted for good is only a record; uploading it again replaces it
            if (kept) fail(HttpStatus.CONFLICT, "$filename is already there")
            catalog.forget(old)
            release.files.remove(old)
        }
    }

    /** The upload is null for a file that comes in parts */
    fun addFile(id: UUID, new: NewFile, run: Long? = null): Pair<ReleaseFile, Upload?> {
        val bucket = storage.bucket(primary())
        val release = get(id)
        notWithdrawn(release)
        gate.requireOwnRun(release, new.build, run)
        if (!open(release, new.build) || (release.status == ReleaseStatus.PUBLISHED && new.build == null))
            fail(HttpStatus.CONFLICT, "${release.version} is already published")
        check(new.build == null || BUILD.matches(new.build), "build may only contain letters, digits and . _ -")
        check(new.size <= SINGLE_UPLOAD, "A single upload may have 5 GiB, larger files can be uploaded in the admin pages")
        val file = newFile(release, new, checksums = true)
        release.files.add(file)
        val inParts = new.parts && new.size > PART
        if (inParts) file.uploadId = bucket.startCheckedParts(file.objectKey)
        releases.saveAndFlush(release)
        return release.files.single { it.objectKey == file.objectKey } to if (inParts) null else bucket.presignPut(file.objectKey, new.size, new.sha256)
    }

    fun requireOwnRun(release: Release, run: Long?) = gate.requireOwnRun(release, run)

    private fun inParts(id: UUID, fileId: UUID): ReleaseFile {
        val release = get(id)
        notWithdrawn(release)
        val file = release.files.firstOrNull { it.id == fileId } ?: fail(HttpStatus.NOT_FOUND, "No such file in ${release.version}")
        if (file.state != FileState.UPLOADING || file.uploadId == null) fail(HttpStatus.CONFLICT, "${file.filename} is not being uploaded in parts")
        return file
    }

    /** Permission for one part, asked for when its turn comes: a slow upload does not outlive it. Again for a part that failed. */
    fun part(id: UUID, fileId: UUID, number: Int, sha256: String): Upload {
        val file = inParts(id, fileId)
        val total = partsOf(file.size)
        check(number in 1..total, "part must be between 1 and $total")
        check(SHA256.matches(sha256), "sha256 must be 64 lowercase hex digits")
        return storage.bucket(primary()).presignPart(file.objectKey, file.uploadId!!, number, if (number < total) PART else file.size - (total - 1) * PART, sha256)
    }

    /** Storage puts the parts together; it takes only those whose checksum was right */
    fun finishParts(id: UUID, fileId: UUID, parts: List<StoredPart>): ReleaseFile {
        val file = inParts(id, fileId)
        check(parts.size == partsOf(file.size) && parts.all { it.etag.isNotBlank() && it.etag.length <= 200 && SHA256.matches(it.sha256) },
            "etag and sha256 of all ${partsOf(file.size)} parts are required")
        val bucket = storage.bucket(primary())
        try { bucket.finishCheckedParts(file.objectKey, file.uploadId!!, parts) }
        // Asked again because the first answer got lost: storage no longer knows the upload, but has the file
        catch (e: Exception) { if (runCatching { bucket.size(file.objectKey) }.getOrNull() != file.size) throw e }
        if (bucket.size(file.objectKey) != file.size) fail(HttpStatus.CONFLICT, "${file.filename} was not uploaded correctly")
        file.uploadId = null
        file.checkedParts = true
        return file
    }

    /** Downloads are found by file name, so two files must never share one. */
    fun requireUniqueFilename(filename: String, release: Release) {
        val taken = catalog.present().any { it.release.id != release.id && it.filename.equals(filename, ignoreCase = true) }
        if (taken) fail(HttpStatus.CONFLICT, "There already is a file with the name $filename")
    }

    /**
     * Checks the uploaded files and offers them. [only]: just these files, so that each build job can publish its own
     * and a failed job does not hold back the others.
     */
    fun publish(id: UUID, only: Set<UUID>? = null): Release {
        val location = primary()
        val bucket = storage.bucket(location)
        val release = get(id)
        notWithdrawn(release)
        only?.let { ids -> check(ids.all { i -> release.files.any { it.id == i } }, "These files are not part of ${release.version}") }
        val waiting = release.files.filter { it.state == FileState.UPLOADING && (only == null || it.id in only) }
        // A published test or nightly release with files of a new build
        val again = release.status == ReleaseStatus.PUBLISHED && waiting.isNotEmpty() && waiting.all { open(release, it.build, except = it) }
        if (!again) draft(id)
        check(release.files.isNotEmpty(), "The release has no files")
        for (file in waiting) {
            requireUniqueFilename(file.filename, release)
            if (file.uploadId != null) fail(HttpStatus.CONFLICT, "${file.filename} has not been uploaded completely")
            val missing = { fail(HttpStatus.CONFLICT, "${file.filename} has not been uploaded") }
            // Reading gigabytes again would take minutes; each part was checked when it arrived
            val stored = if (file.checkedParts) StoredFile(bucket.size(file.objectKey) ?: missing(), file.sha256) else bucket.inspect(file.objectKey) ?: missing()
            if (stored.size != file.size || stored.sha256 != file.sha256) fail(HttpStatus.CONFLICT, "${file.filename} was not uploaded correctly")
            file.state = FileState.READY
            catalog.stored(file, location)
        }
        val chosen = if (only == null) release.files else release.files.filter { it.id in only }
        if (chosen.any { it.state != FileState.READY && it.purgedAt == null }) fail(HttpStatus.CONFLICT, "Some files are still being checked")
        // Its other jobs are still at work, or a person has to look first: see letOut
        if (gate.holds(release)) return releases.save(release)
        if (!again) {
            release.status = ReleaseStatus.PUBLISHED
            // An older image taken over keeps the day it was released
            release.publishedAt = release.publishedAt ?: Instant.now()
            stages.published(release)
        }
        // Files offered before are not offered twice
        (if (again) waiting else release.files).forEach { activate(it) }
        return releases.save(release)
    }

    /** Puts out a stage that was held back, with all files of its run that arrived whole. What broke off or came from an earlier run is dropped. */
    fun letOut(release: Release): Release {
        if (!gate.holds(release)) fail(HttpStatus.CONFLICT, "${release.version} is not waiting to go out")
        val own = gate.files(release).filter { it.state == FileState.READY }
        val rest = release.files.filter { it.purgedAt == null && it !in own }
        rest.forEach { catalog.forget(it); release.files.remove(it) }
        if (release.files.none { it.purgedAt == null && it.trashedAt == null }) fail(HttpStatus.CONFLICT, "${release.version} has no files")
        release.status = ReleaseStatus.PUBLISHED
        release.publishedAt = Instant.now()
        stages.published(release)
        // Oldest first: a file built again by a second attempt takes the place of the first
        release.files.filter { it.trashedAt == null }.sortedBy { it.createdAt ?: Instant.EPOCH }.forEach { activate(it) }
        return releases.save(release)
    }

    /** A checked file of a published release: offered from now on */
    fun activate(file: ReleaseFile) {
        if (file.release.status != ReleaseStatus.PUBLISHED || file.state != FileState.READY) return
        // Older ImageWriters list images only
        if (!file.release.isApp) legacy.create(file, storage.bucket(primary()).url(file.objectKey))
        supersede(file)
    }

    /** A file of a newer build replaces those of older builds for the same device; they go into the trash */
    private fun supersede(file: ReleaseFile) {
        val build = file.build ?: return
        file.release.files.filter {
            it !== file && it.build != null && it.build != build && it.trashedAt == null && it.purgedAt == null && it.kind == file.kind &&
                (if (file.device != null) it.device == file.device else it.device == null && it.category == file.category) &&
                (it.createdAt ?: Instant.EPOCH) < (file.createdAt ?: Instant.now())
        }.forEach { catalog.trash(it) }
    }

    /** Offers the same, tested files in another channel instead of building them again. */
    fun promote(id: UUID, channel: Channel, reason: String? = null): Release {
        val release = get(id)
        if (release.status != ReleaseStatus.PUBLISHED) fail(HttpStatus.CONFLICT, "${release.version} is not published yet")
        if (release.channel == channel) return release
        if (channel == Channel.RELEASE && release.files.any { it.purgedAt == null && it.trashedAt == null && it.state != FileState.READY })
            fail(HttpStatus.CONFLICT, "A build is still arriving; wait until its files are checked")
        check((reason ?: "").length <= 500, "the reason may have 500 characters")
        reason?.trim()?.takeIf { it.isNotEmpty() }?.let { release.overrideReason = it }
        releases.findByProductAndChannelAndVersionAndStatusNot(release.product, channel, release.version, ReleaseStatus.DELETED)
            ?.let { fail(HttpStatus.CONFLICT, "${release.version} already exists in this channel") }
        release.files.forEach { legacy.move(it, release.channel, channel) }
        release.channel = channel
        // A test build moved out as it is (the way before stages) is the final version of its release
        if (channel == Channel.RELEASE && release.stage != null) { release.stage = StageKind.FINAL; release.stageNumber = 0; stages.published(release) }
        else {
            stages.attach(release)
            if (release.stage == StageKind.FINAL) stages.published(release)
        }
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
        val BUILD = Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,99}")
        val BRANCH = Regex("[A-Za-z0-9][A-Za-z0-9._/-]{0,199}")
        const val MAX_NOTES = 100_000
        const val MAX_SIZE = 50L shl 30
        /** Size of a part of an upload by CI; they go to storage directly */
        const val PART = 32L shl 20
        fun partsOf(size: Long) = ((size + PART - 1) / PART).toInt()
        const val SINGLE_UPLOAD = 5L shl 30 // limit of a single S3 upload
    }
}
