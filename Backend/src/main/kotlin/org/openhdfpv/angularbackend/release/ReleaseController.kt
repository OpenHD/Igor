package org.openhdfpv.angularbackend.release

import org.springframework.http.HttpStatus
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.time.Instant
import java.util.UUID

data class FileView(val id: UUID, val filename: String, val name: String, val size: Long, val sha256: String, val imageId: UUID?,
                    val device: String? = null, val build: String? = null, val state: FileState? = null, val trashed: Boolean = false,
                    val createdAt: Instant? = null)
data class ReleaseView(val id: UUID, val version: String, val channel: Channel, val status: ReleaseStatus, val commit: String?,
                       val buildUrl: String?, val createdBy: String, val createdAt: Instant, val publishedAt: Instant?, val files: List<FileView>,
                       val title: String = "", val notes: String = "", val branch: String? = null, val planned: Boolean = false, val overrideReason: String? = null,
                       val product: String = IMAGES, val line: String? = null) {
    constructor(r: Release) : this(r.id!!, r.version, r.channel, r.status, r.commitId, r.buildUrl, r.createdBy, r.createdAt, r.publishedAt,
        r.files.filter { it.purgedAt == null }.map { FileView(it.id!!, it.filename, it.name, it.size, it.sha256, it.imageId, it.device, it.build, it.state, it.trashedAt != null, it.createdAt) },
        r.title, r.notes, r.branch, r.planned, r.overrideReason, r.product, r.line)
}
/** Either upload, or partSize and parts: the file goes to storage in that many parts */
data class FileUpload(val file: FileView, val upload: Upload?, val partSize: Long? = null, val parts: Int? = null)
data class Promotion(val channel: Channel, val reason: String? = null)
data class PublishRequest(val files: Set<UUID>? = null)

/** For build pipelines, see ci/igor-publish.sh; with a CI token or GitHub's OIDC token */
@RestController
@RequestMapping("/api/ci/releases")
class CiReleaseController(private val service: ReleaseService, private val lines: ReleaseLines,
                          private val integrations: org.openhdfpv.angularbackend.integrations.IntegrationService) {
    /** Checks, and keeps a refusal on the page of the repository */
    private fun CiPublisher.allow(channel: Channel?, release: Release?, product: String, version: String?) {
        try { check(channel, release, product) } catch (e: ResponseStatusException) {
            repository?.let { r -> integrations.event(r, "rejected") { this.version = version; this.channel = channel?.name; branch = this@allow.branch; how = this@allow.how; detail = e.reason; link = buildUrl } }
            throw e
        }
    }

    @PostMapping
    fun create(@RequestBody new: NewRelease, @AuthenticationPrincipal who: CiPublisher): ReleaseView {
        // The release Igor asked this run to build, if that is what it uploads
        val asked = who.requestedRelease?.let { runCatching { service.get(it) }.getOrNull() }
            ?.takeIf { it.version == new.version && it.product == new.product && it.channel == (new.channel ?: it.channel) }
            ?: new.channel?.let { service.awaitingPerson(new.product, it, new.version) }
        who.allow(new.channel, asked, new.product, new.version)
        // A run that proved who it is: branch, commit and run come from GitHub, not from what it says
        val made = if (who.repository != null) new.copy(branch = new.branch ?: who.branch, commit = new.commit ?: who.commit, buildUrl = new.buildUrl ?: who.buildUrl) else new
        // Parallel build jobs must end up in the same draft
        return synchronized(this) { ReleaseView(service.create(made, who.publisherName, who.runId)) }
    }

    @GetMapping("/{id}")
    fun get(@PathVariable id: UUID, @AuthenticationPrincipal who: CiPublisher): ReleaseView {
        val release = service.get(id)
        who.allow(release.channel, release, release.product, release.version)
        return ReleaseView(release)
    }

    @PostMapping("/{id}/files")
    fun addFile(@PathVariable id: UUID, @RequestBody new: NewFile, @AuthenticationPrincipal who: CiPublisher): FileUpload {
        // A build that began before its line ended does not get in later
        val release = service.get(id).also { lines.requireOpen(it) }
        who.allow(release.channel, release, release.product, release.version)
        val (file, upload) = service.addFile(id, new, who.runId)
        val view = FileView(file.id!!, file.filename, file.name, file.size, file.sha256, null)
        return if (upload != null) FileUpload(view, upload) else FileUpload(view, null, ReleaseService.PART, ReleaseService.partsOf(file.size))
    }

    @PostMapping("/{id}/files/{file}/parts/{number}")
    fun part(@PathVariable id: UUID, @PathVariable file: UUID, @PathVariable number: Int, @RequestBody part: PartInput, @AuthenticationPrincipal who: CiPublisher): Upload {
        val release = service.get(id)
        who.allow(release.channel, release, release.product, release.version)
        service.requireOwnRun(release, who.runId)
        return service.part(id, file, number, part.sha256)
    }

    @PostMapping("/{id}/files/{file}/finish")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun finish(@PathVariable id: UUID, @PathVariable file: UUID, @RequestBody done: PartsDone, @AuthenticationPrincipal who: CiPublisher) {
        val release = service.get(id)
        who.allow(release.channel, release, release.product, release.version)
        service.requireOwnRun(release, who.runId)
        service.finishParts(id, file, done.parts)
    }

    @PostMapping("/{id}/publish")
    fun publish(@PathVariable id: UUID, @RequestBody(required = false) request: PublishRequest?, @AuthenticationPrincipal who: CiPublisher): ReleaseView {
        val release = service.get(id).also { lines.requireOpen(it) }
        who.allow(release.channel, release, release.product, release.version)
        service.requireOwnRun(release, who.runId)
        val only = request?.files?.takeIf { it.isNotEmpty() }
        val done = service.publish(id, only)
        // A stage that is held back until its build is through is not out yet
        if (done.status == ReleaseStatus.PUBLISHED) who.repository?.let { r ->
            integrations.event(r, "published") {
                version = done.version; channel = done.channel.name; branch = who.branch; how = who.how; link = who.buildUrl; releaseId = done.id
                files = only?.size ?: done.files.count { it.purgedAt == null && it.trashedAt == null }
            }
        }
        return ReleaseView(done)
    }
}

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/releases")
class ReleaseController(private val service: ReleaseService, private val releases: ReleaseRepository) {
    @GetMapping
    fun list() = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).map { ReleaseView(it) }

    /** The next release, before anything is built */
    @PostMapping
    fun plan(@RequestBody edit: ReleaseEdit, user: java.security.Principal) = ReleaseView(service.plan(edit, user.name))

    @GetMapping("/{id}")
    fun get(@PathVariable id: UUID) = ReleaseView(service.get(id))

    @PutMapping("/{id}")
    fun edit(@PathVariable id: UUID, @RequestBody edit: ReleaseEdit) = ReleaseView(service.edit(id, edit))

    @PostMapping("/{id}/promote")
    fun promote(@PathVariable id: UUID, @RequestBody to: Promotion) = ReleaseView(service.promote(id, to.channel, to.reason))

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)
}
