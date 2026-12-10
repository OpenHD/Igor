package org.openhdfpv.angularbackend.tester

import jakarta.persistence.*
import jakarta.servlet.http.HttpServletRequest
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.core.io.InputStreamResource
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.*
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider
import software.amazon.awssdk.core.sync.RequestBody
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient
import software.amazon.awssdk.regions.Region
import software.amazon.awssdk.services.s3.S3Client
import software.amazon.awssdk.services.s3.S3Configuration
import software.amazon.awssdk.services.s3.model.S3Exception
import java.io.InputStream
import java.net.URI
import java.nio.file.Files
import java.nio.file.Path
import java.time.Duration
import java.time.Instant
import java.util.UUID

/** Photos are for everyone. Videos and logs can contain places or passwords: only for the team and who sent them. */
enum class FileType(val forAll: Boolean) { IMAGE(true), VIDEO(false), LOG(false), OTHER(false) }

/** A photo, video or log that a tester attached. */
@Entity
@Table(name = "tester_file")
class TesterFile(
    @Column(name = "owner_id", nullable = false, length = 40) var owner: String,
    @Column(nullable = false, length = 120) var name: String,
    @Enumerated(EnumType.STRING) @Column(name = "file_type", nullable = false, columnDefinition = "varchar(20)") var type: FileType,
    @Column(nullable = false) var mime: String,
    @Column(name = "file_size", nullable = false) var size: Long,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    @Id var id: UUID = UUID.randomUUID()
)

interface TesterFileRepository : JpaRepository<TesterFile, UUID> {
    fun findByOwner(owner: String): List<TesterFile>
}

/** Where attached files are. Never public: they are only handed out by Igor itself. */
interface TesterFileStore {
    val enabled: Boolean
    fun put(key: String, file: Path)
    fun get(key: String): InputStream
    fun delete(key: String)
}

@Component
class S3TesterFileStore(
    @Value("\${igor.s3.files-bucket}") private val bucket: String,
    @Value("\${igor.s3.bucket}") imageBucket: String,
    @Value("\${igor.s3.region}") private val region: String,
    @Value("\${igor.s3.access-key}") private val accessKey: String,
    @Value("\${igor.s3.secret-key}") private val secretKey: String,
    @Value("\${igor.s3.endpoint}") private val endpoint: String,
    @Value("\${igor.s3.create-bucket}") private val createBucket: Boolean
) : TesterFileStore {
    override val enabled = bucket.isNotBlank()

    init {
        require(!enabled || listOf(accessKey, secretKey, endpoint).all { it.isNotBlank() }) {
            "S3_FILES_BUCKET is set, so S3_ENDPOINT, S3_ACCESS_KEY and S3_SECRET_KEY are required"
        }
        require(!enabled || bucket != imageBucket) { "S3_FILES_BUCKET must not be the public S3_BUCKET" }
    }

    private val client: S3Client by lazy {
        S3Client.builder().endpointOverride(URI(endpoint)).region(Region.of(region))
            .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create(accessKey, secretKey)))
            .serviceConfiguration(S3Configuration.builder().pathStyleAccessEnabled(true).build())
            .httpClientBuilder(UrlConnectionHttpClient.builder()).build().also { s3 ->
                if (createBucket) try {
                    s3.headBucket { it.bucket(bucket) }
                } catch (e: S3Exception) {
                    if (e.statusCode() != 404) throw e
                    s3.createBucket { it.bucket(bucket) }
                }
            }
    }

    override fun put(key: String, file: Path) { client.putObject({ it.bucket(bucket).key(key) }, RequestBody.fromFile(file)) }
    override fun get(key: String): InputStream = client.getObject { it.bucket(bucket).key(key) }
    override fun delete(key: String) { client.deleteObject { it.bucket(bucket).key(key) } }
}

data class FileView(val id: UUID, val name: String, val type: FileType, val size: Long) {
    constructor(f: TesterFile) : this(f.id, f.name, f.type, f.size)
}

@Service
class TesterFileService(
    private val files: TesterFileRepository, private val store: TesterFileStore,
    private val testers: TesterRepository, private val entries: TesterEntryRepository,
    private val modules: org.openhdfpv.angularbackend.modules.Modules,
    @Value("\${igor.tester.max-file-mb}") maxMb: Long
) {
    private val log = LoggerFactory.getLogger(javaClass)
    val maxSize = maxMb * 1024 * 1024
    val enabled get() = store.enabled
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun add(owner: String, rawName: String, length: Long, input: InputStream): TesterFile {
        if (!enabled) fail(HttpStatus.SERVICE_UNAVAILABLE, "Files are switched off")
        if (length > maxSize) fail(HttpStatus.CONTENT_TOO_LARGE, "Too large")
        val mine = files.findByOwner(owner)
        if (mine.size >= MAX_FILES || mine.sumOf { it.size } + maxOf(length, 0) > MAX_TOTAL) fail(HttpStatus.TOO_MANY_REQUESTS, "Too many files")
        // Only the name, without a path or anything that confuses a computer
        val name = rawName.substringAfterLast('/').substringAfterLast('\\').filter { !it.isISOControl() && Character.getType(it) != Character.FORMAT.toInt() }
            .trim().takeLast(120).ifEmpty { "file" }
        val temp = Files.createTempFile("igor", null)
        try {
            val size = Files.newOutputStream(temp).use { out -> input.copyAtMost(out) }
            if (size == 0L) fail(HttpStatus.BAD_REQUEST, "Empty file")
            val (type, mime) = kind(name, Files.newInputStream(temp).use { it.readNBytes(4096) })
            val file = TesterFile(owner, name, type, mime, size)
            // First the row: a row without a file can be cleaned up, a file without a row would be forgotten
            files.save(file)
            store.put(file.id.toString(), temp)
            return file
        } finally {
            Files.deleteIfExists(temp)
        }
    }

    private fun InputStream.copyAtMost(out: java.io.OutputStream): Long {
        val buffer = ByteArray(64 * 1024)
        var total = 0L
        while (true) {
            val n = read(buffer)
            if (n < 0) return total
            total += n
            if (total > maxSize) fail(HttpStatus.CONTENT_TOO_LARGE, "Too large")
            out.write(buffer, 0, n)
        }
    }

    /** Looks at the content, as a name can say anything. */
    private fun kind(name: String, start: ByteArray): Pair<FileType, String> {
        val text = String(start, Charsets.ISO_8859_1)
        val ending = name.substringAfterLast('.', "").lowercase()
        return when {
            text.startsWith("ÿØÿ") -> FileType.IMAGE to "image/jpeg"
            text.startsWith("\u0089PNG\r\n") -> FileType.IMAGE to "image/png"
            text.startsWith("GIF8") -> FileType.IMAGE to "image/gif"
            text.startsWith("RIFF") && text.drop(8).startsWith("WEBP") -> FileType.IMAGE to "image/webp"
            text.drop(4).startsWith("ftypqt") -> FileType.VIDEO to "video/quicktime"
            text.drop(4).startsWith("ftyp") && ending in setOf("mp4", "m4v", "mov") -> FileType.VIDEO to "video/mp4"
            text.startsWith("\u001aEß£") -> FileType.VIDEO to if (ending == "mkv") "video/x-matroska" else "video/webm"
            // Also packed ones
            ending == "gz" && text.startsWith("\u001f\u008b") && !name.lowercase().endsWith(".tar.gz") -> FileType.LOG to "application/gzip"
            ending in setOf("log", "txt", "json", "csv", "conf", "ini", "cfg", "md") && start.none { it == 0.toByte() } -> FileType.LOG to "text/plain"
            else -> FileType.OTHER to "application/octet-stream"
        }
    }

    fun get(id: UUID): TesterFile = files.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }

    fun send(file: TesterFile): ResponseEntity<InputStreamResource> {
        val input = try {
            store.get(file.id.toString())
        } catch (e: Exception) {
            log.warn("Attached file {} cannot be read: {}", file.id, e.message)
            fail(HttpStatus.NOT_FOUND, "Not there")
        }
        // Never shown as a page of Igor, whatever is inside
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(file.mime)).contentLength(file.size)
            .header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(file.name, Charsets.UTF_8).build().toString())
            .header(HttpHeaders.CACHE_CONTROL, "private, max-age=3600").body(InputStreamResource(input))
    }

    /** Those of this tester, as they really are. */
    fun own(owner: String, ids: List<UUID>): List<FileView> {
        val mine = files.findByOwner(owner).associateBy { it.id }
        return ids.distinct().mapNotNull { mine[it] }.map { FileView(it) }
    }

    /** After something was deleted: what only that contained. */
    fun removeUnused(owner: String, ids: List<UUID>) {
        val bodies = entries.findAllByOrderByCreatedAt().filter { it.owner == owner }.map { it.body }
        files.findByOwner(owner).filter { f -> f.id in ids && bodies.none { f.id.toString() in it } }.forEach { remove(it) }
    }

    fun removeAll(owner: String) = files.findByOwner(owner).forEach { remove(it) }

    private fun remove(file: TesterFile) = try {
        if (enabled) store.delete(file.id.toString())
        files.delete(file)
    } catch (e: Exception) {
        log.warn("Attached file {} cannot be deleted, trying again tomorrow: {}", file.id, e.message)
    }

    /** Pauses while the tester module is off: nothing is sent then, and whoever left is still cleaned up later */
    @Scheduled(cron = "0 40 4 * * *")
    fun cleanup() { if (modules.on(org.openhdfpv.angularbackend.modules.Module.TESTER)) cleanup(Instant.now()) }

    /** Files of testers who left, and those chosen but never sent. A draft may wait a week. */
    fun cleanup(now: Instant) {
        if (!enabled) return
        val bodies = entries.findAll().map { it.body }
        val people = testers.findAll().map { it.id.toString() }.toSet()
        files.findAll().filter { f -> f.owner !in people || f.createdAt < now - Duration.ofDays(7) && bodies.none { f.id.toString() in it } }
            .forEach { remove(it) }
    }

    private companion object {
        const val MAX_FILES = 300
        const val MAX_TOTAL = 1024L * 1024 * 1024
    }
}

data class FileSettings(val enabled: Boolean, val maxSize: Long)

@RestController
class TesterFileController(private val service: TesterFileService, private val testers: TesterService) {
    @GetMapping("/api/tester/files")
    fun settings() = FileSettings(service.enabled, service.maxSize)

    /** The body is the file. */
    @PostMapping("/api/tester/files")
    fun add(@RequestHeader(TesterController.HEADER, required = false) token: String?, @RequestParam name: String, request: HttpServletRequest): FileView =
        FileView(service.add(testers.tester(token).id.toString(), name, request.contentLengthLong, request.inputStream))

    @GetMapping("/api/tester/files/{id}")
    fun get(@RequestHeader(TesterController.HEADER, required = false) token: String?, @PathVariable id: UUID): ResponseEntity<InputStreamResource> {
        val me = testers.tester(token).id.toString()
        val file = service.get(id)
        if (!file.type.forAll && file.owner != me) throw ResponseStatusException(HttpStatus.NOT_FOUND)
        return service.send(file)
    }

    /** For admins, see SecurityConfig */
    @GetMapping("/api/tester-team/files/{id}")
    fun getForTeam(@PathVariable id: UUID) = service.send(service.get(id))
}
