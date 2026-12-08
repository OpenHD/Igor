package org.openhdfpv.angularbackend.release

import org.springframework.http.HttpStatus
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.time.Instant
import java.util.UUID

data class FileView(val id: UUID, val filename: String, val name: String, val size: Long, val sha256: String, val imageId: UUID?)
data class ReleaseView(val id: UUID, val version: String, val channel: Channel, val status: ReleaseStatus, val commit: String?,
                       val buildUrl: String?, val createdBy: String, val createdAt: Instant, val publishedAt: Instant?, val files: List<FileView>) {
    constructor(r: Release) : this(r.id!!, r.version, r.channel, r.status, r.commitId, r.buildUrl, r.createdBy, r.createdAt, r.publishedAt,
        r.files.map { FileView(it.id!!, it.filename, it.name, it.size, it.sha256, it.imageId) })
}
data class FileUpload(val file: FileView, val upload: Upload)
data class Promotion(val channel: Channel)

/** For build pipelines, see ci/igor-publish.sh */
@RestController
@RequestMapping("/api/ci/releases")
class CiReleaseController(private val service: ReleaseService) {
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
        token.mayUse(service.get(id).channel)
        val (file, upload) = service.addFile(id, new)
        return FileUpload(FileView(file.id!!, file.filename, file.name, file.size, file.sha256, null), upload)
    }

    @PostMapping("/{id}/publish")
    fun publish(@PathVariable id: UUID, @AuthenticationPrincipal token: CiToken): ReleaseView {
        token.mayUse(service.get(id).channel)
        return ReleaseView(service.publish(id))
    }
}

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/releases")
class ReleaseController(private val service: ReleaseService, private val releases: ReleaseRepository) {
    @GetMapping
    fun list() = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).map { ReleaseView(it) }

    @PostMapping("/{id}/promote")
    fun promote(@PathVariable id: UUID, @RequestBody to: Promotion) = ReleaseView(service.promote(id, to.channel))

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)
}
