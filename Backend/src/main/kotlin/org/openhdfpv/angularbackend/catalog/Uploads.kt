package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.release.*
import org.openhdfpv.angularbackend.storage.ObjectInfo
import org.openhdfpv.angularbackend.storage.StorageService
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager
import org.springframework.web.server.ResponseStatusException
import java.io.InputStream
import java.util.UUID

/** What describes a file that is uploaded or taken over in the admin pages */
data class FileInput(
    val version: String = "", val channel: Channel? = null, val device: String? = null, val kind: FileKind = FileKind.IMAGE,
    val name: String = "", val description: String = "", val initFormat: String = "systemd", val category: String = "",
    /** When an older image is taken over: the day it was released, shown in the ImageWriter instead of today */
    val releaseDate: java.time.LocalDate? = null,
    /** "openhd" for images, or the slug of an app */
    val product: String = IMAGES
)
data class UploadStart(val file: FileInput = FileInput(), val filename: String = "", val size: Long = 0)
data class UploadTicket(val fileId: UUID, val releaseId: UUID, val partSize: Long, val parts: Int)
data class AdoptRequest(val locationId: UUID? = null, val key: String = "", val file: FileInput = FileInput())
data class SourceObject(val key: String, val size: Long, val modified: java.time.Instant, val taken: Boolean)

@Service
@Transactional
class UploadService(
    private val releaseService: ReleaseService,
    private val releases: ReleaseRepository,
    private val files: ReleaseFileRepository,
    private val parts: UploadPartRepository,
    private val catalog: CatalogService,
    private val storage: StorageService,
    private val worker: CatalogWorker
) {
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private fun primary() = storage.primary() ?: fail(HttpStatus.SERVICE_UNAVAILABLE, "No image storage configured")
    private fun count(size: Long) = ((size + PART - 1) / PART).toInt()

    private fun entry(input: FileInput, filename: String, size: Long, user: String): ReleaseFile {
        val channel = input.channel ?: fail(HttpStatus.BAD_REQUEST, "channel is required")
        val release = releaseService.forUpload(input.version, channel, user, input.releaseDate, input.product)
        val file = releaseService.newFile(release, NewFile(filename, size, "", 0, "", input.name.ifBlank { filename }, input.description, "",
            input.category, input.initFormat, input.device, input.kind), checksums = false)
        release.files.add(file)
        return releases.saveAndFlush(release).files.single { it.objectKey == file.objectKey }
    }

    fun start(request: UploadStart, user: String): UploadTicket {
        val bucket = storage.bucket(primary())
        val file = entry(request.file, request.filename, request.size, user)
        file.uploadId = bucket.startParts(file.objectKey)
        files.save(file)
        return UploadTicket(file.id!!, file.release.id!!, PART, count(file.size))
    }

    private fun uploading(id: UUID): ReleaseFile = catalog.file(id).also {
        if (it.state != FileState.UPLOADING || it.uploadId == null) fail(HttpStatus.CONFLICT, "${it.filename} is not being uploaded")
    }

    fun part(id: UUID, number: Int, input: InputStream, length: Long) {
        val file = uploading(id)
        val total = count(file.size)
        if (number !in 1..total) fail(HttpStatus.BAD_REQUEST, "part must be between 1 and $total")
        val expected = if (number < total) PART else file.size - (total - 1) * PART
        if (length != expected) fail(HttpStatus.BAD_REQUEST, "part $number must have $expected bytes")
        val etag = storage.bucket(primary()).putPart(file.objectKey, file.uploadId!!, number, input, length)
        parts.findByFileIdOrderByNumber(id).filter { it.number == number }.forEach { parts.delete(it) }
        parts.save(UploadPart(id, number, etag, length))
    }

    fun finish(id: UUID): ReleaseFile {
        val file = uploading(id)
        val location = primary()
        val bucket = storage.bucket(location)
        val done = parts.findByFileIdOrderByNumber(id)
        if (done.map { it.number } != (1..count(file.size)).toList()) fail(HttpStatus.CONFLICT, "Not all parts have arrived")
        bucket.finishParts(file.objectKey, file.uploadId!!, done.map { it.etag })
        file.uploadId = null
        parts.deleteByFileId(id)
        if (bucket.size(file.objectKey) != file.size) fail(HttpStatus.CONFLICT, "The stored file has the wrong size")
        catalog.stored(file, location)
        file.state = FileState.CHECKING
        files.save(file)
        afterCommit { worker.kick() }
        return file
    }

    fun abort(id: UUID) {
        val file = catalog.file(id)
        if (file.state != FileState.UPLOADING && file.state != FileState.FAILED) fail(HttpStatus.CONFLICT, "Only unfinished uploads can be stopped")
        catalog.forget(file)
        val release = file.release
        release.files.remove(file)
        if (release.files.isEmpty() && release.status == ReleaseStatus.DRAFT) release.status = ReleaseStatus.DELETED
        releases.save(release)
    }

    /** Files in a bucket; taken: already in the catalog */
    fun browse(locationId: UUID, prefix: String): List<SourceObject> {
        val location = storage.get(locationId)
        val keys = catalog.present().flatMap { f ->
            catalog.copiesOf(f).filter { it.locationId == locationId }.map { it.objectKey ?: f.objectKey }
        }.toSet()
        return storage.bucket(location).list(prefix).take(LIMIT).map { o: ObjectInfo -> SourceObject(o.key, o.size, o.modified, o.key in keys) }.toList()
    }

    /** Takes a file that is already in a bucket into the catalog; Igor checks it and copies it to the primary */
    fun adopt(request: AdoptRequest, user: String): ReleaseFile {
        val location = storage.get(request.locationId ?: fail(HttpStatus.BAD_REQUEST, "locationId is required"))
        val size = storage.bucket(location).size(request.key) ?: fail(HttpStatus.NOT_FOUND, "There is no ${request.key}")
        val filename = request.key.substringAfterLast('/')
        if (!ReleaseService.NAME.matches(filename)) fail(HttpStatus.BAD_REQUEST, "The file name may only contain letters, digits and . _ - ; copy it to a better name first")
        val file = entry(request.file, filename, size, user)
        file.state = FileState.CHECKING
        files.save(file)
        catalog.stored(file, location, key = request.key)
        afterCommit { worker.kick() }
        return file
    }

    companion object {
        /** Igor is behind Cloudflare, which takes at most 100 MB per request */
        const val PART = 16L shl 20
        private const val LIMIT = 5000
    }
}

/** After the transaction: the worker must see what was just stored */
private fun afterCommit(block: () -> Unit) {
    if (!TransactionSynchronizationManager.isSynchronizationActive()) return block()
    TransactionSynchronizationManager.registerSynchronization(object : TransactionSynchronization {
        override fun afterCommit() = block()
    })
}
