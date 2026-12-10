package org.openhdfpv.angularbackend.report

import jakarta.persistence.*
import jakarta.servlet.http.HttpServletRequest
import org.openhdfpv.angularbackend.tester.TesterController
import org.openhdfpv.angularbackend.tester.TesterFileStore
import org.openhdfpv.angularbackend.tester.TesterRepository
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.core.io.InputStreamResource
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.*
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import tools.jackson.core.JacksonException
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.io.InputStream
import java.nio.file.Files
import java.security.MessageDigest
import java.security.SecureRandom
import java.time.Duration
import java.time.Instant
import java.util.HexFormat
import java.util.UUID

/*
 * Diagnostic reports: sent by QOpenHD, OpenHD, the ImageWriter … with one tap, also by people who are no testers.
 * Two steps, so that a device without a good connection can try the big part again:
 *   1. POST /api/reports with the manifest (JSON, see ReportManifest) → a code for the person and a key for the upload
 *   2. PUT /api/reports/{code}/bundle with the key, the body is the archive (tar.gz, zip …) as the device made it
 * The person can look up the state with the code. The archive is only for the team: logs can hold places or names.
 */

enum class ReportState { NEW, SEEN, LINKED, FIXED, IGNORED }

/** What a device says about itself and the problem. Only the manifest is read by Igor; the archive is kept as it is. */
data class ReportManifest(
    val format: Int = 1,
    /** What sent it: qopenhd, openhd, imagewriter, web … */
    val source: String = "",
    val app: Named = Named(),
    /** The OpenHD image or package version on the device */
    val openhd: String = "",
    /** air, ground, both, or empty when it does not apply (ImageWriter) */
    val side: String = "",
    val platform: Platform = Platform(),
    /** Found by the device: wifi cards, cameras … Short lists of words */
    val hardware: Map<String, List<String>> = emptyMap(),
    /** Sent after a crash, without the person asking */
    val crash: Boolean = false,
    /** What failed, the same for the same fault: a crash line, the first error … Used to group reports. */
    val signature: String = "",
    /** In the words of the person */
    val text: String = "",
    /** If the person wants an answer: a name in Discord, Telegram … */
    val contact: String = "",
    /** What is in the archive, so that the team knows before downloading */
    val files: List<BundleFile> = emptyList(),
    /** When the device made it, seconds since 1970; it may have waited for a connection */
    val createdAt: Long = 0
)
data class Named(val name: String = "", val version: String = "")
data class Platform(val board: String = "", val os: String = "", val kernel: String = "", val arch: String = "")
data class BundleFile(val name: String = "", val size: Long = 0, val what: String = "")

@Entity
@Table(name = "diagnostic_report")
class DiagnosticReport(
    /** Shown to the person, who can look up the state with it. Hard to guess. */
    @Column(nullable = false, unique = true, length = 20) var code: String,
    /** Hash of the key for the upload of the archive */
    @Column(nullable = false, length = 64) var uploadKey: String,
    @Column(nullable = false, length = 30) var source: String,
    @Column(nullable = false, length = 60) var version: String,
    @Column(nullable = false, length = 60) var board: String,
    @Column(nullable = false, length = 10) var side: String,
    @Column(nullable = false) var crash: Boolean,
    @Column(nullable = false, length = 300) var signature: String,
    /** Same for the same fault of the same program; empty without a signature */
    @Column(nullable = false, length = 16) var fingerprint: String,
    @Column(nullable = false, length = ReportService.MAX_MANIFEST) var manifest: String,
    /** The tester who sent it, if one did */
    @Column(name = "tester_id", length = 40) var tester: String? = null,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var state: ReportState = ReportState.NEW,
    /** A problem in the tester portal (ref of a REPORT or TEAM_PROBLEM) or any address */
    @Column(nullable = false, length = 600) var problem: String = "",
    @Column(nullable = false, length = 60) var fixedIn: String = "",
    @Column(nullable = false, length = 2000) var note: String = "",
    @Column(nullable = false, length = 120) var bundleName: String = "",
    @Column(nullable = false) var bundleSize: Long = 0,
    var bundleAt: Instant? = null,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    @Id var id: UUID = UUID.randomUUID()
)

interface DiagnosticReportRepository : JpaRepository<DiagnosticReport, UUID> {
    fun findByCode(code: String): DiagnosticReport?
    fun findAllByOrderByCreatedAtDesc(): List<DiagnosticReport>
    fun findByFingerprint(fingerprint: String): List<DiagnosticReport>
    fun countByCreatedAtAfter(after: Instant): Long
}

data class Received(val code: String, val key: String, val maxSize: Long, val status: String, val similar: Int)
/** For the person who sent it: no text of others, no files */
data class PublicState(val code: String, val state: ReportState, val createdAt: Instant, val bundle: Boolean, val similar: Int, val fixedIn: String, val problem: String)
data class ReportView(val id: UUID, val code: String, val source: String, val version: String, val board: String, val side: String, val crash: Boolean,
                      val signature: String, val fingerprint: String, val state: ReportState, val problem: String, val fixedIn: String, val note: String,
                      val tester: String?, val bundleName: String, val bundleSize: Long, val bundleAt: Instant?, val createdAt: Instant, val similar: Int,
                      val manifest: JsonNode)
data class ReportGroup(val fingerprint: String, val signature: String, val source: String, val count: Int, val versions: List<String>, val boards: List<String>,
                       val first: Instant, val last: Instant, val state: ReportState, val problem: String)
data class ReportChange(val state: ReportState? = null, val problem: String? = null, val fixedIn: String? = null, val note: String? = null)

@Service
class ReportService(
    private val reports: DiagnosticReportRepository, private val store: TesterFileStore, private val testers: TesterRepository,
    private val json: JsonMapper,
    @Value("\${igor.reports.max-mb:30}") maxMb: Long,
    @Value("\${igor.reports.keep-days:90}") private val keepDays: Long,
    @Value("\${igor.reports.per-day:2000}") private val perDay: Long,
    @Value("\${igor.public-url:}") private val publicUrl: String
) {
    private val log = LoggerFactory.getLogger(javaClass)
    val maxSize = maxMb * 1024 * 1024
    private val random = SecureRandom()
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private fun hash(s: String) = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray()))

    @Transactional
    /** The manifest as sent, read only up to its size limit: nothing big is parsed for anybody */
    fun receive(input: InputStream, length: Long, testerToken: String?): Received {
        if (length > MAX_MANIFEST) fail(HttpStatus.CONTENT_TOO_LARGE, "Manifest too long")
        val raw = input.readNBytes(MAX_MANIFEST + 1)
        if (raw.size > MAX_MANIFEST) fail(HttpStatus.CONTENT_TOO_LARGE, "Manifest too long")
        val body = try { json.readTree(raw) } catch (e: JacksonException) { fail(HttpStatus.BAD_REQUEST, "Bad manifest") }
        if (body == null || !body.isObject) fail(HttpStatus.BAD_REQUEST, "Bad manifest")
        return receive(body, testerToken)
    }

    fun receive(body: JsonNode, testerToken: String?): Received {
        // A safety net, should many devices loop on a fault
        if (reports.countByCreatedAtAfter(Instant.now() - Duration.ofDays(1)) >= perDay) fail(HttpStatus.SERVICE_UNAVAILABLE, "Too many reports today")
        val m = try { json.treeToValue(body, ReportManifest::class.java) } catch (e: JacksonException) { fail(HttpStatus.BAD_REQUEST, "Bad manifest") }
        // Stored as Igor read it: known fields with their types, so the team pages get what they expect
        val text = json.writeValueAsString(m)
        if (text.length > MAX_MANIFEST) fail(HttpStatus.CONTENT_TOO_LARGE, "Manifest too long")
        val source = word(m.source, 30) ?: fail(HttpStatus.BAD_REQUEST, "Source missing")
        if (m.format != 1) fail(HttpStatus.BAD_REQUEST, "Unknown format")
        if (m.side !in SIDES) fail(HttpStatus.BAD_REQUEST, "Bad side")
        if (m.text.length > 4000 || m.contact.length > 200 || m.signature.length > 300) fail(HttpStatus.BAD_REQUEST, "Too long")
        if (m.text.isBlank() && !m.crash && m.signature.isBlank()) fail(HttpStatus.BAD_REQUEST, "Nothing to report")
        val tester = testerToken?.takeIf { it.isNotBlank() }?.let { testers.findByHash(hash(it))?.id?.toString() }
        val key = HexFormat.of().formatHex(ByteArray(24).also { random.nextBytes(it) })
        val signature = clean(m.signature, 300)
        val report = DiagnosticReport(
            code = newCode(), uploadKey = hash(key), source = source,
            version = clean(m.openhd.ifBlank { m.app.version }, 60), board = clean(m.platform.board, 60), side = m.side,
            crash = m.crash, signature = signature, fingerprint = fingerprint(source, signature), manifest = text, tester = tester
        )
        // Known fault that the team already looked at: the new one joins it
        (if (report.fingerprint.isEmpty()) emptyList() else reports.findByFingerprint(report.fingerprint))
            .filter { it.state != ReportState.NEW }?.maxByOrNull { it.createdAt }
            ?.let { if (it.state != ReportState.IGNORED) { report.state = it.state; report.problem = it.problem; report.fixedIn = it.fixedIn } }
        reports.save(report)
        return Received(report.code, key, maxSize, statusLink(report.code), similar(report))
    }

    private fun statusLink(code: String) = publicUrl.trimEnd('/') + "/report/" + code

    fun upload(code: String, key: String?, rawName: String?, length: Long, input: InputStream) {
        val report = reports.findByCode(code) ?: fail(HttpStatus.NOT_FOUND, "Unknown report")
        if (key == null || !MessageDigest.isEqual(hash(key).toByteArray(), report.uploadKey.toByteArray())) fail(HttpStatus.FORBIDDEN, "Wrong key")
        if (report.bundleAt != null) fail(HttpStatus.CONFLICT, "Already there")
        if (!store.enabled) fail(HttpStatus.SERVICE_UNAVAILABLE, "Files are switched off")
        if (length > maxSize) fail(HttpStatus.CONTENT_TOO_LARGE, "Too large")
        val name = (rawName ?: "").substringAfterLast('/').substringAfterLast('\\')
            .filter { it.isLetterOrDigit() || it in "._-" }.takeLast(120).ifEmpty { "report.tar.gz" }
        val temp = Files.createTempFile("igor-report", null)
        try {
            var total = 0L
            Files.newOutputStream(temp).use { out ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    total += n
                    if (total > maxSize) fail(HttpStatus.CONTENT_TOO_LARGE, "Too large")
                    out.write(buffer, 0, n)
                }
            }
            if (total == 0L) fail(HttpStatus.BAD_REQUEST, "Empty")
            store.put(storeKey(report), temp)
            try {
                saveBundle(report.id, name, total)
            } catch (e: Exception) {
                // No archive without its report: nothing could ever delete it
                runCatching { store.delete(storeKey(report)) }
                throw e
            }
        } finally {
            Files.deleteIfExists(temp)
        }
    }

    private fun saveBundle(id: UUID, name: String, size: Long) {
        val r = reports.findById(id).orElseThrow()
        r.bundleName = name; r.bundleSize = size; r.bundleAt = Instant.now()
        reports.save(r)
    }

    fun state(code: String): PublicState {
        val r = reports.findByCode(code) ?: fail(HttpStatus.NOT_FOUND, "Unknown report")
        // Only problems in the portal are named: an address the team wrote down may be internal
        val problem = r.problem.takeIf { it.matches(Regex("[rq]\\d{10,16}[a-z0-9-]{0,20}")) } ?: ""
        return PublicState(r.code, r.state, r.createdAt, r.bundleAt != null, similar(r), r.fixedIn, problem)
    }

    private fun similar(r: DiagnosticReport) = if (r.fingerprint.isEmpty()) 0 else reports.findByFingerprint(r.fingerprint).count { it.id != r.id }

    // For the team

    fun all(): List<ReportView> {
        val list = reports.findAllByOrderByCreatedAtDesc()
        val counts = list.filter { it.fingerprint.isNotEmpty() }.groupingBy { it.fingerprint }.eachCount()
        return list.map { view(it, (counts[it.fingerprint] ?: 1) - 1) }
    }

    fun one(id: UUID): ReportView = get(id).let { view(it, similar(it)) }

    private fun view(r: DiagnosticReport, similar: Int) = ReportView(r.id, r.code, r.source, r.version, r.board, r.side, r.crash, r.signature, r.fingerprint,
        r.state, r.problem, r.fixedIn, r.note, r.tester, r.bundleName, r.bundleSize, r.bundleAt, r.createdAt, similar, json.readTree(r.manifest))

    /** The same fault, newest first. Reports without a signature stay alone. */
    fun groups(): List<ReportGroup> = reports.findAllByOrderByCreatedAtDesc().filter { it.fingerprint.isNotEmpty() }.groupBy { it.fingerprint }.map { (f, list) ->
        val newest = list.first()
        ReportGroup(f, newest.signature, newest.source, list.size, list.map { it.version }.distinct().take(10), list.map { it.board }.distinct().take(10),
            list.minOf { it.createdAt }, newest.createdAt, newest.state, newest.problem)
    }

    private fun get(id: UUID) = reports.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }

    /** [all]: also the other reports of the same fault */
    @Transactional
    fun change(id: UUID, change: ReportChange, all: Boolean): ReportView {
        val r = get(id)
        val targets = if (all && r.fingerprint.isNotEmpty()) reports.findByFingerprint(r.fingerprint) else listOf(r)
        change.problem?.let { if (it.length > 600) fail(HttpStatus.BAD_REQUEST, "Too long") }
        change.fixedIn?.let { if (it.length > 60) fail(HttpStatus.BAD_REQUEST, "Too long") }
        change.note?.let { if (it.length > 2000) fail(HttpStatus.BAD_REQUEST, "Too long") }
        for (t in targets) {
            change.problem?.let { t.problem = it.trim() }
            change.fixedIn?.let { t.fixedIn = it.trim() }
            change.state?.let { t.state = it }
            // A problem without a state of its own means: linked
            if (change.state == null && change.problem?.isNotBlank() == true && t.state in setOf(ReportState.NEW, ReportState.SEEN)) t.state = ReportState.LINKED
        }
        change.note?.let { r.note = it }
        return view(r, similar(r))
    }

    @Transactional
    fun remove(id: UUID) {
        val r = get(id)
        try {
            remove(r)
        } catch (e: Exception) {
            log.warn("Archive of report {} cannot be deleted: {}", r.code, e.message)
            fail(HttpStatus.SERVICE_UNAVAILABLE, "The archive cannot be deleted now, please try again")
        }
    }

    /**
     * The archive first, then the row: a row without an archive is harmless, an archive without a row is lost.
     * Also tried without bundleAt, in case an upload stored it but could not note it.
     */
    private fun remove(r: DiagnosticReport) {
        if (store.enabled) store.delete(storeKey(r))
        // Files switched off: an archive may still be in S3, and only this row leads to it
        else if (r.bundleAt != null) error("files are switched off, the archive of ${r.code} cannot be deleted")
        reports.delete(r)
    }

    fun bundle(id: UUID): ResponseEntity<InputStreamResource> {
        val r = get(id)
        if (r.bundleAt == null) fail(HttpStatus.NOT_FOUND, "No archive")
        val input = try { store.get(storeKey(r)) } catch (e: Exception) { fail(HttpStatus.NOT_FOUND, "Not there") }
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM).contentLength(r.bundleSize)
            .header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "sandbox; default-src 'none'")
            .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename("${r.code}-${r.bundleName}", Charsets.UTF_8).build().toString())
            .header(HttpHeaders.CACHE_CONTROL, "private, no-store").body(InputStreamResource(input))
    }

    @Scheduled(cron = "0 50 4 * * *")
    fun cleanup() = cleanup(Instant.now())

    /**
     * Reports are kept [keepDays] days; those linked to an open problem as long as it is open.
     * Fixed and ignored ones a month, empty uploads (no archive after a day) are only the manifest and stay.
     */
    @Transactional
    fun cleanup(now: Instant) {
        reports.findAll().filter { r ->
            when (r.state) {
                ReportState.LINKED -> false
                ReportState.FIXED, ReportState.IGNORED -> r.createdAt < now - Duration.ofDays(minOf(30, keepDays))
                else -> r.createdAt < now - Duration.ofDays(keepDays)
            }
        }.forEach {
            try {
                remove(it)
            } catch (e: Exception) {
                log.warn("Archive of report {} cannot be deleted, trying again tomorrow: {}", it.code, e.message)
            }
        }
    }

    private fun storeKey(r: DiagnosticReport) = "report/${r.id}"

    private fun newCode(): String {
        // No letters that look alike: the code may be read out or typed from a screen
        while (true) {
            val code = (1..10).map { ALPHABET[random.nextInt(ALPHABET.length)] }.joinToString("")
            if (reports.findByCode(code) == null) return code
        }
    }

    companion object {
        const val MAX_MANIFEST = 20_000
        val SIDES = setOf("", "air", "ground", "both")
        private const val ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"

        private fun word(s: String, max: Int) = s.trim().lowercase().takeIf { it.matches(Regex("[a-z0-9][a-z0-9._-]{0,${max - 1}}")) }
        private fun clean(s: String, max: Int) = s.filter { !it.isISOControl() || it == ' ' }.trim().take(max)

        /**
         * Numbers, addresses and paths differ from device to device; what is left names the fault.
         * "Segfault at 0x7f3a… in /usr/bin/openhd (pid 1234)" and the same with other numbers give the same.
         */
        fun normalize(signature: String): String = signature.lowercase()
            .replace(Regex("0x[0-9a-f]+"), "0x_")
            .replace(Regex("\\b[0-9a-f]{8,}\\b"), "_")
            .replace(Regex("\\d+"), "#")
            .replace(Regex("(/[\\w.-]+)+/"), "/")
            .replace(Regex("\\s+"), " ").trim()

        fun fingerprint(source: String, signature: String): String {
            val n = normalize(signature)
            if (n.isEmpty()) return ""
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest("$source\n$n".toByteArray())).take(16)
        }
    }
}

/** For everyone: devices, apps and people without an account. Limited in RateLimitFilter. */
@RestController
@RequestMapping("/api/reports")
class ReportController(private val service: ReportService) {
    @PostMapping
    /** The body is the manifest (JSON); read by the service only up to its size limit */
    fun receive(request: HttpServletRequest, @RequestHeader(TesterController.HEADER, required = false) tester: String?) =
        service.receive(request.inputStream, request.contentLengthLong, tester)

    /** The body is the archive. */
    @PutMapping("/{code}/bundle")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun upload(@PathVariable code: String, @RequestHeader(KEY, required = false) key: String?, @RequestParam(required = false) name: String?, request: HttpServletRequest) =
        service.upload(code.uppercase(), key, name, request.contentLengthLong, request.inputStream)

    @GetMapping("/{code}")
    fun state(@PathVariable code: String) = service.state(code.trim().uppercase())

    companion object { const val KEY = "X-Igor-Report-Key" }
}

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/tester-team/reports")
class ReportTeamController(private val service: ReportService) {
    @GetMapping
    fun all() = service.all()

    @GetMapping("/groups")
    fun groups() = service.groups()

    @GetMapping("/{id}")
    fun one(@PathVariable id: UUID) = service.one(id)

    @PatchMapping("/{id}")
    fun change(@PathVariable id: UUID, @RequestBody change: ReportChange, @RequestParam(defaultValue = "false") all: Boolean) = service.change(id, change, all)

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun remove(@PathVariable id: UUID) = service.remove(id)

    @GetMapping("/{id}/bundle")
    fun bundle(@PathVariable id: UUID) = service.bundle(id)
}
