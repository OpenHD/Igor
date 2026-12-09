package org.openhdfpv.angularbackend.catalog

import jakarta.servlet.http.HttpServletRequest
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.openhdfpv.angularbackend.release.ReleaseService
import org.openhdfpv.angularbackend.release.ReleaseStatus
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.http.HttpStatus
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.web.bind.annotation.*
import java.security.Principal
import java.time.Duration
import java.time.Instant
import java.util.UUID

data class Pin(val pinned: Boolean = false)

/** The catalog in the admin pages; only for admins, see SecurityConfig */
@RestController
@RequestMapping("/api/catalog")
class CatalogController(
    private val catalog: CatalogService,
    private val uploads: UploadService,
    private val worker: CatalogWorker
) {
    @GetMapping("/entries")
    fun entries() = catalog.entries()

    @PostMapping("/files/{id}/pin")
    fun pin(@PathVariable id: UUID, @RequestBody pin: Pin) { catalog.pin(id, pin.pinned) }

    @PostMapping("/files/{id}/trash")
    fun trash(@PathVariable id: UUID) = catalog.trash(id)

    @PostMapping("/files/{id}/restore")
    fun restore(@PathVariable id: UUID) = catalog.restore(id)

    /** For good, from all storage; only from the trash */
    @DeleteMapping("/files/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun purge(@PathVariable id: UUID) = catalog.purgeNow(id)

    @GetMapping("/rules")
    fun rules() = catalog.rules().map { RuleView(it) }

    @PostMapping("/rules")
    fun createRule(@RequestBody input: RuleInput) = RuleView(catalog.saveRule(null, input))

    @PutMapping("/rules/{id}")
    fun updateRule(@PathVariable id: UUID, @RequestBody input: RuleInput) = RuleView(catalog.saveRule(id, input))

    @DeleteMapping("/rules/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun deleteRule(@PathVariable id: UUID) = catalog.deleteRule(id)

    /** What the rules would put into the trash tonight */
    @GetMapping("/rules/plan")
    fun plan() = catalog.plan(Instant.now())

    /** Now instead of tonight */
    @PostMapping("/rules/apply")
    fun apply() = mapOf("trashed" to catalog.applyRules(Instant.now()))

    @PostMapping("/uploads")
    fun start(@RequestBody request: UploadStart, user: Principal) = uploads.start(request, user.name)

    @PutMapping("/uploads/{id}/parts/{number}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun part(@PathVariable id: UUID, @PathVariable number: Int, request: HttpServletRequest) =
        uploads.part(id, number, request.inputStream, request.contentLengthLong)

    @PostMapping("/uploads/{id}/finish")
    fun finish(@PathVariable id: UUID) { uploads.finish(id) }

    @DeleteMapping("/uploads/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun abort(@PathVariable id: UUID) = uploads.abort(id)

    /** Files in a bucket, e.g. an old one, to take over into the catalog */
    @GetMapping("/storage/{id}/objects")
    fun browse(@PathVariable id: UUID, @RequestParam(defaultValue = "") prefix: String) = uploads.browse(id, prefix)

    @PostMapping("/adopt")
    fun adopt(@RequestBody request: AdoptRequest, user: Principal) { uploads.adopt(request, user.name) }

    /** Checksums and copies now instead of in a few minutes */
    @PostMapping("/work")
    @ResponseStatus(HttpStatus.ACCEPTED)
    fun work() = worker.kick()
}

/** Every night: rules, trash, failed builds */
@Component
class CatalogJobs(
    private val catalog: CatalogService,
    private val releases: ReleaseRepository,
    private val releaseService: ReleaseService,
    private val rules: RetentionRuleRepository,
    @Value("\${igor.nightly.keep-days}") private val keepDays: Int,
    @Value("\${igor.nightly.keep-count}") private val keepCount: Int
) {
    private val logger = LoggerFactory.getLogger(javaClass)

    /** Until rules are set in the admin pages, nightlies follow NIGHTLY_KEEP_DAYS and NIGHTLY_KEEP_COUNT */
    @EventListener(ApplicationReadyEvent::class)
    fun defaultRule() {
        if (rules.count() == 0L) rules.save(RetentionRule(org.openhdfpv.angularbackend.release.Channel.NIGHTLY, null, keepCount, keepDays))
    }

    @Scheduled(cron = "0 30 3 * * *")
    fun nightly() = run(Instant.now())

    fun run(now: Instant) {
        // Builds and uploads that stopped half-way
        releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED)
            .filter { it.status == ReleaseStatus.DRAFT && !it.planned && it.createdAt < now - Duration.ofDays(2) }
            .forEach {
                try { releaseService.delete(it.id!!) } catch (e: Exception) { logger.warn("Could not delete draft ${it.version}", e) }
            }
        try {
            val trashed = catalog.applyRules(now)
            if (trashed > 0) logger.info("Retention rules put $trashed files into the trash")
        } catch (e: Exception) {
            logger.warn("Retention rules failed", e)
        }
        catalog.purgeDue(now)
    }
}
