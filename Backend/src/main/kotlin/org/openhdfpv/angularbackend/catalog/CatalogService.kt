package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.release.*
import org.openhdfpv.angularbackend.storage.StorageLocation
import org.openhdfpv.angularbackend.storage.StorageRole
import org.openhdfpv.angularbackend.storage.StorageService
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import java.time.Duration
import java.time.Instant
import java.util.UUID

data class CopyView(val locationId: UUID, val location: String, val role: StorageRole, val state: CopyState, val message: String?, val checkedAt: Instant)
data class EntryView(
    val id: UUID, val releaseId: UUID, val version: String, val channel: Channel, val releaseStatus: ReleaseStatus,
    val filename: String, val name: String, val description: String, val device: String?, val category: String,
    val kind: FileKind, val state: FileState, val message: String?, val size: Long, val sha256: String,
    val extractSize: Long, val extractSha256: String, val pinned: Boolean, val trashedAt: Instant?,
    val createdAt: Instant?, val publishedAt: Instant?, val downloads: Long, val createdBy: String,
    val commit: String?, val buildUrl: String?, val copies: List<CopyView>,
    val branch: String? = null, val build: String? = null, val product: String = IMAGES
)
data class RuleInput(val channel: Channel? = null, val device: String? = null, val keepCount: Int = 0, val keepDays: Int = 0, val enabled: Boolean = true)
data class RuleView(val id: UUID, val channel: Channel, val device: String?, val keepCount: Int, val keepDays: Int, val enabled: Boolean) {
    constructor(r: RetentionRule) : this(r.id!!, r.channel, r.device, r.keepCount, r.keepDays, r.enabled)
}
/** A file a rule would put into the trash */
data class PlannedRemoval(val fileId: UUID, val version: String, val channel: Channel, val device: String?, val filename: String, val ruleId: UUID)

private data class Group(val channel: Channel, val device: String?, val category: String, val branch: String, val line: String)

@Service
@Transactional
class CatalogService(
    private val files: ReleaseFileRepository,
    private val releases: ReleaseRepository,
    private val copies: FileCopyRepository,
    private val parts: UploadPartRepository,
    private val rules: RetentionRuleRepository,
    private val runRules: RunRetentionRuleRepository,
    private val marks: RunMarkRepository,
    private val settings: org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository,
    private val storage: StorageService,
    private val legacy: LegacyImages,
    @Value("\${igor.catalog.trash-days:14}") private val trashDays: Long
) {
    private val logger = LoggerFactory.getLogger(javaClass)
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun present(): List<ReleaseFile> = files.findAllPresent().filter { it.release.status != ReleaseStatus.DELETED }
    fun file(id: UUID): ReleaseFile = files.findById(id).filter { it.purgedAt == null }
        .orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such file") }

    fun entries(): List<EntryView> {
        val all = present()
        val byFile = copies.findByFileIdIn(all.map { it.id!! }).groupBy { it.fileId }
        val locations = storage.all().associateBy { it.id!! }
        return all.sortedWith(compareByDescending<ReleaseFile> { it.release.publishedAt ?: it.release.createdAt }.thenBy { it.filename })
            .map { f ->
                val r = f.release
                EntryView(f.id!!, r.id!!, r.version, r.channel, r.status, f.filename, f.name, f.description, f.device, f.category,
                    f.kind, f.state, f.message, f.size, f.sha256, f.extractSize, f.extractSha256, f.pinned, f.trashedAt,
                    f.createdAt, r.publishedAt, f.downloads, r.createdBy, r.commitId, r.buildUrl,
                    byFile[f.id].orEmpty().mapNotNull { c ->
                        locations[c.locationId]?.let { CopyView(it.id!!, it.name, it.role, c.state, c.message, c.checkedAt) }
                    }, r.branch, f.build, r.product)
            }
    }

    /** The file is in this location */
    fun stored(file: ReleaseFile, location: StorageLocation, key: String? = null, state: CopyState = CopyState.OK, message: String? = null) {
        val copy = copies.findByFileIdAndLocationId(file.id!!, location.id!!) ?: FileCopy(file.id!!, location.id!!, state)
        copy.state = state; copy.message = message?.take(500); copy.checkedAt = Instant.now()
        if (key != null) copy.objectKey = key
        copies.save(copy)
    }

    fun addLegacyUrl(file: ReleaseFile, url: String) = legacy.addUrl(file, url)

    fun copiesOf(file: ReleaseFile): List<FileCopy> = copies.findByFileId(file.id!!)

    fun pin(id: UUID, pinned: Boolean): ReleaseFile = file(id).also { it.pinned = pinned; files.save(it) }

    fun trash(file: ReleaseFile, at: Instant = Instant.now()) {
        if (file.trashedAt != null) return
        file.trashedAt = at
        legacy.show(file, false)
        files.save(file)
    }

    fun trash(id: UUID) = trash(file(id))

    fun restore(id: UUID) {
        val file = file(id)
        file.trashedAt = null
        legacy.show(file, true)
        files.save(file)
    }

    /** Removes the file from all storage Igor may change; what is in sources stays */
    private fun removeStored(file: ReleaseFile) {
        val locations = storage.all().associateBy { it.id!! }
        for (copy in copies.findByFileId(file.id!!)) {
            val location = locations[copy.locationId]
            if (location != null && location.role != StorageRole.SOURCE) {
                val key = copy.objectKey ?: file.objectKey
                storage.bucket(location).delete(key)
                legacy.removeUrl(file, storage.bucket(location).url(key))
            }
            copies.delete(copy)
        }
        val primary = storage.primary()
        if (primary != null && (file.state == FileState.UPLOADING || file.state == FileState.FAILED)) {
            // Uploads by CI that never got as far as being recorded
            try { storage.bucket(primary).delete(file.objectKey) } catch (e: Exception) { logger.info("Could not delete ${file.objectKey}: ${e.message}") }
        }
        file.uploadId?.let { id -> primary?.let { storage.bucket(it).abortParts(file.objectKey, id) } }
        file.uploadId = null
        parts.deleteByFileId(file.id!!)
    }

    /** A file that was never offered: removed for good (failed builds, broken uploads) */
    fun forget(file: ReleaseFile) {
        if (file.id == null) return
        removeStored(file)
        legacy.show(file, false)
    }

    /** Removed from all storage, can no longer be taken back */
    fun purge(file: ReleaseFile) {
        if (file.purgedAt != null) return
        removeStored(file)
        legacy.show(file, false)
        file.purgedAt = Instant.now()
        files.save(file)
        val release = file.release
        if (release.files.all { it.purgedAt != null }) {
            release.status = ReleaseStatus.DELETED
            releases.save(release)
        }
    }

    fun purgeNow(id: UUID) {
        val file = file(id)
        if (file.trashedAt == null) fail(HttpStatus.CONFLICT, "Only files in the trash can be deleted for good")
        purge(file)
    }

    /** Files that have been in the trash long enough */
    fun purgeDue(now: Instant) {
        for (file in present().filter { it.trashedAt != null && it.trashedAt!! < now - Duration.ofDays(trashDays) }) try {
            purge(file)
            logger.info("Deleted ${file.release.channel} ${file.release.version} ${file.filename}")
        } catch (e: Exception) {
            logger.warn("Could not delete ${file.filename}, trying again later", e)
        }
    }

    // Retention

    fun rules(): List<RetentionRule> = rules.findAll().sortedWith(compareBy({ it.channel.ordinal }, { it.device ?: "" }))

    fun saveRule(id: UUID?, input: RuleInput): RetentionRule {
        val channel = input.channel ?: fail(HttpStatus.BAD_REQUEST, "channel is required")
        if (input.keepCount < 1) fail(HttpStatus.BAD_REQUEST, "At least one file has to stay")
        if (input.keepDays < 0 || input.keepDays > 3650) fail(HttpStatus.BAD_REQUEST, "keepDays must be between 0 and 3650")
        val device = input.device?.takeIf { it.isNotBlank() }
        val other = rules.findAll().firstOrNull { it.id != id && it.channel == channel && it.device == device }
        if (other != null) fail(HttpStatus.CONFLICT, "There already is a rule for this channel and device")
        val rule = id?.let { rules.findById(it).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) } }
            ?: RetentionRule(channel, device, input.keepCount, input.keepDays)
        rule.channel = channel; rule.device = device; rule.keepCount = input.keepCount; rule.keepDays = input.keepDays; rule.enabled = input.enabled
        return rules.save(rule)
    }

    fun deleteRule(id: UUID) = rules.deleteById(id)

    /** Runs whose files stay whatever the rules say: pinned ones and those a stage was cut from */
    private fun protectedRuns(): Set<String> {
        val s = settings.findById(1).orElseGet { org.openhdfpv.angularbackend.ci.ReleaseSettings() }
        val pinned = if (s.keepPinnedRuns) marks.findAll().filter { it.pinned }.map { it.runKey } else emptyList()
        val stages = if (s.keepStageRuns) releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).mapNotNull { it.fromRun } else emptyList()
        return (pinned + stages).toSet()
    }

    /** What the rules would put into the trash now. Pinned files, stages, the runs behind them and files in the trash are left alone. */
    fun plan(now: Instant): List<PlannedRemoval> {
        val active = rules.findAll().filter { it.enabled }
        // Once runs have retention rules of their own, nightly files of a run follow those (RunService)
        val byRuns = runRules.count() > 0
        val kept = protectedRuns()
        val candidates = present().filter { it.offered && !it.pinned && it.release.stage == null && it.build?.let(::runKey) !in kept && !(byRuns && it.release.channel == Channel.NIGHTLY && it.build != null) }
            // Files from before devices existed: by their category. Each branch and each release line keeps its own builds,
            // so that a run of 3.0 nightlies does not push out the last fix of 2.6.
            .groupBy { Group(it.release.channel, it.device, if (it.device == null) it.category else "", it.release.branch ?: "", it.release.line ?: "") }
        val result = mutableListOf<PlannedRemoval>()
        for ((group, list) in candidates) {
            val (channel, device) = group
            val rule = active.firstOrNull { it.channel == channel && it.device == device && device != null }
                ?: active.firstOrNull { it.channel == channel && it.device == null } ?: continue
            list.sortedWith(compareByDescending<ReleaseFile> { it.release.publishedAt }.thenByDescending { it.createdAt })
                .drop(rule.keepCount)
                .filter { it.release.publishedAt!! < now - Duration.ofDays(rule.keepDays.toLong()) }
                .forEach { result += PlannedRemoval(it.id!!, it.release.version, channel, device, it.filename, rule.id!!) }
        }
        return result.sortedWith(compareBy({ it.channel.ordinal }, { it.device ?: "" }, { it.version }))
    }

    fun applyRules(now: Instant): Int {
        val planned = plan(now)
        planned.forEach { trash(file(it.fileId), now) }
        return planned.size
    }

    fun countDownload(file: ReleaseFile) {
        file.downloads++
        files.save(file)
    }
}
