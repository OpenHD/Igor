package org.openhdfpv.angularbackend.release

import org.springframework.http.HttpStatus
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.time.Instant
import java.util.UUID

data class FileView(val id: UUID, val filename: String, val name: String, val size: Long, val sha256: String, val imageId: UUID?,
                    val device: String? = null, val build: String? = null, val state: FileState? = null, val trashed: Boolean = false)
data class ReleaseView(val id: UUID, val version: String, val channel: Channel, val status: ReleaseStatus, val commit: String?,
                       val buildUrl: String?, val createdBy: String, val createdAt: Instant, val publishedAt: Instant?, val files: List<FileView>,
                       val title: String = "", val notes: String = "", val branch: String? = null, val planned: Boolean = false, val overrideReason: String? = null,
                       val product: String = IMAGES, val line: String? = null) {
    constructor(r: Release) : this(r.id!!, r.version, r.channel, r.status, r.commitId, r.buildUrl, r.createdBy, r.createdAt, r.publishedAt,
        r.files.filter { it.purgedAt == null }.map { FileView(it.id!!, it.filename, it.name, it.size, it.sha256, it.imageId, it.device, it.build, it.state, it.trashedAt != null) },
        r.title, r.notes, r.branch, r.planned, r.overrideReason, r.product, r.line)
}
data class FileUpload(val file: FileView, val upload: Upload)
data class Promotion(val channel: Channel, val reason: String? = null)
data class PublishRequest(val files: Set<UUID>? = null)

/** For build pipelines, see ci/igor-publish.sh */
@RestController
@RequestMapping("/api/ci/releases")
class CiReleaseController(private val service: ReleaseService, private val lines: ReleaseLines) {
    private fun CiToken.mayUse(channel: Channel?) {
        if (channel !in channels) throw ResponseStatusException(HttpStatus.FORBIDDEN, "This token may not publish to $channel")
    }

    @PostMapping
    fun create(@RequestBody new: NewRelease, @AuthenticationPrincipal token: CiToken): ReleaseView {
        token.mayUse(new.channel)
        // Parallel build jobs must end up in the same draft
        return synchronized(this) { ReleaseView(service.create(new, token.name)) }
    }

    @GetMapping("/{id}")
    fun get(@PathVariable id: UUID, @AuthenticationPrincipal token: CiToken): ReleaseView {
        val release = service.get(id)
        token.mayUse(release.channel)
        return ReleaseView(release)
    }

    @PostMapping("/{id}/files")
    fun addFile(@PathVariable id: UUID, @RequestBody new: NewFile, @AuthenticationPrincipal token: CiToken): FileUpload {
        // A build that began before its line ended does not get in later
        val release = service.get(id).also { lines.requireOpen(it) }
        token.mayUse(release.channel)
        val (file, upload) = service.addFile(id, new)
        return FileUpload(FileView(file.id!!, file.filename, file.name, file.size, file.sha256, null), upload)
    }

    @PostMapping("/{id}/publish")
    fun publish(@PathVariable id: UUID, @RequestBody(required = false) request: PublishRequest?, @AuthenticationPrincipal token: CiToken): ReleaseView {
        val release = service.get(id).also { lines.requireOpen(it) }
        token.mayUse(release.channel)
        return ReleaseView(service.publish(id, request?.files?.takeIf { it.isNotEmpty() }))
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
