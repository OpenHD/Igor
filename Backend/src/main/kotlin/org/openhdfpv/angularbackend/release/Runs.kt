package org.openhdfpv.angularbackend.release

import org.openhdfpv.angularbackend.catalog.CatalogService
import org.openhdfpv.angularbackend.ci.CiRun
import org.openhdfpv.angularbackend.ci.CiRunRepository
import org.openhdfpv.angularbackend.ci.CiWorkflow
import org.openhdfpv.angularbackend.ci.CiWorkflowRepository
import org.openhdfpv.angularbackend.ci.ReleaseSettings
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.openhdfpv.angularbackend.integrations.IntegrationRepoRepository
import org.slf4j.LoggerFactory
import org.springframework.http.HttpStatus
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.time.Duration
import java.time.Instant
import java.util.UUID

/** Why a run stays, or that it goes: STAGE (a stage was cut from it or built by it), PINNED, NEWEST (n), YOUNG (until),
 *  KEPT (no rule fits), TONIGHT (goes at the next clean-up), REMOVED (its files are gone), NOTHING (it stored no files), RUNNING */
enum class KeepReason { STAGE, PINNED, NEWEST, YOUNG, KEPT, TONIGHT, REMOVED, NOTHING, RUNNING }
data class Keep(val why: KeepReason, val n: Int? = null, val until: Instant? = null, val stage: String? = null)
/** 4711 for build 4711-2 (GitHub run and attempt); a name given by hand (upload-jan) stays whole */
fun runKey(build: String): String = Regex("(\\d+)-\\d+").matchEntire(build)?.groupValues?.get(1) ?: build
/** The run whose files a release offers; null when none are offered or they come from several runs */
fun offeredRun(r: Release): String? = r.files.filter { it.offered }.mapNotNull { it.build }.map(::runKey).distinct().singleOrNull()

/** STAGE: Igor built it for a stage; HAND: moved there; NAME: its title names a stage of it; BRANCH: the release worked on
 *  from its branch then; BASE: by the branch its pull request goes into */
enum class AssignedBy { STAGE, HAND, NAME, BRANCH, BASE, NONE }

/** A stage named in the title of a run Igor did not start: "OpenHD 3.0-albatros-rc4 (all)" is release candidate 4 of 3.0.0 */
data class NamedStage(val base: String, val kind: StageKind, val number: Int, /** As written: 3.0-albatros-rc4 */ val label: String) {
    companion object {
        // Not part of a longer number: 13.0-rc1 is not 3.0, and rc3.5 is neither rc3 nor rc5
        private val NAME = Regex("(?<![\\w.])(\\d+)\\.(\\d+)(?:\\.(\\d+))?(?:-[A-Za-z]+)?-(beta|rc)(\\d{1,4})(?![\\w]|\\.\\d)", RegexOption.IGNORE_CASE)
        fun of(title: String): NamedStage? = NAME.find(title)?.let { m ->
            val (major, minor, patch, kind, n) = m.destructured
            NamedStage("$major.$minor.${patch.ifEmpty { "0" }}", if (kind.equals("rc", true)) StageKind.RC else StageKind.BETA, n.toInt(), m.value)
        }
    }
}
data class RunFileView(val id: UUID, val device: String?, val filename: String, val size: Long, val trashed: Boolean)
data class RunView(
    /** GitHub run id, or the build name of an upload without a known run */
    val key: String, val runId: Long?, val workflow: String?, val repo: String?, val title: String, val branch: String?, val base: String?,
    val sha: String?, val event: String?, val actor: String?, val status: String, val conclusion: String?, val url: String?,
    val createdAt: Instant, val updatedAt: Instant, val product: String,
    /** Version written into its images (of the release its files went to) */
    val version: String?, val releaseId: UUID?, val files: List<RunFileView>, val pinned: Boolean,
    val targetId: UUID?, val assignedBy: AssignedBy,
    /** The stage it built, if Igor started it for one */
    val stageId: UUID?, val stageVersion: String?, val keep: Keep,
    /** Whether Igor has its package list (image-manifest); null if its workflow builds no images */
    val packages: Boolean? = null,
    /** Makes something people get (images, an app); false for checks, component builds and pull requests */
    val delivers: Boolean = true,
    /** The stage its title names, for builds started on GitHub */
    val names: NamedStage? = null
)
data class RetentionRuleView(val id: UUID?, val branch: String, val keepCount: Int, val keepDays: Int, val enabled: Boolean)
data class RetentionView(val keepStageRuns: Boolean, val keepPinnedRuns: Boolean, val rules: List<RetentionRuleView>)
data class PinInput(val pinned: Boolean = true)
data class AssignInput(val targetId: UUID? = null)

/**
 * Runs as the team sees them: every CI run of the watched workflows, with the files it stored, the release it belongs to,
 * and whether retention keeps it. Runs are not releases; only stages are.
 */
@Service
@Transactional
class RunService(
    private val ciRuns: CiRunRepository,
    private val workflows: CiWorkflowRepository,
    private val releases: ReleaseRepository,
    private val targets: ReleaseTargetRepository,
    private val marks: RunMarkRepository,
    private val rules: RunRetentionRuleRepository,
    private val settings: ReleaseSettingsRepository,
    private val catalog: CatalogService,
    private val manifests: RunManifestRepository,
    private val repos: IntegrationRepoRepository,
    private val lines: ReleaseLines
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    /** One run's facts, from GitHub or from the files of an upload */
    private class Raw(val key: String, val run: CiRun?, val files: List<ReleaseFile>) {
        val container get() = files.map { it.release }.maxByOrNull { it.createdAt }
        val createdAt get() = run?.createdAt ?: files.minOfOrNull { it.createdAt ?: Instant.EPOCH } ?: Instant.EPOCH
        val branch get() = run?.branch ?: container?.branch
        val running get() = run != null && run.status != "completed"
    }

    fun keyOf(build: String) = runKey(build)
    fun ciRun(key: String): CiRun? = key.toLongOrNull()?.let { ciRuns.findByRunId(it) }
    /** The commit a run built: GitHub's, or the one its upload named */
    fun commitOf(key: String): String? = ciRun(key)?.sha
        ?: releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED)
            .firstOrNull { r -> r.files.any { it.build?.let(::keyOf) == key } }
            // A release names the commit of its newest build only; for an older one it is not known
            ?.takeIf { r -> r.files.filter { it.build != null }.maxByOrNull { it.createdAt ?: Instant.EPOCH }?.let { keyOf(it.build!!) } == key }?.commitId

    private fun raws(): List<Raw> {
        val byKey = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).flatMap { it.files }
            .filter { it.build != null && it.purgedAt == null }.groupBy { keyOf(it.build!!) }
        val runs = ciRuns.findAll()
        val known = runs.map { it.runId.toString() }.toSet()
        return runs.map { Raw(it.runId.toString(), it, byKey[it.runId.toString()].orEmpty()) } +
            byKey.filterKeys { it !in known }.map { (k, files) -> Raw(k, null, files) }
    }

    /** Whether a run of [w] makes something people get. Pull requests only try whether it still builds. */
    private fun delivers(w: CiWorkflow?, run: CiRun?) =
        w != null && (w.buildsImages || w.role == "BUILDS" || w.role == "PUBLISHES") && run?.event?.startsWith("pull_request") != true
    private fun named(w: CiWorkflow?, run: CiRun?): NamedStage? = run?.takeIf { delivers(w, it) && w!!.buildsImages }?.let { NamedStage.of(it.title) }

    /** Numbers of betas or release candidates of [t] that were built on GitHub without Igor */
    fun namedNumbers(t: ReleaseTarget, kind: StageKind): Set<Int> {
        if (t.product != IMAGES) return emptySet()
        return workflows.findAll().filter { it.buildsImages }.flatMap { w -> ciRuns.findByWorkflowId(w.id!!).filter { it.releaseId == null }.mapNotNull { named(w, it) } }
            .filter { it.base == t.version && it.kind == kind }.map { it.number }.toSet()
    }
    fun namedBy(key: String): NamedStage? = ciRun(key)?.let { run -> named(workflows.findById(run.workflowId).orElse(null), run) }

    /** [checks]: also runs that make nothing people get. [limit]: per product, and builds and checks apart, so that none crowds out another */
    fun list(product: String? = null, limit: Int = 500, checks: Boolean = true): List<RunView> {
        val raws = raws().sortedByDescending { it.createdAt }
        val wf = workflows.findAll().associateBy { it.id }
        val productOfRepo = repos.findAll().associate { it.fullName.lowercase() to it.product }
        val all = targets.findAll()
        val branches = branches(all)
        val stages = releases.findByStatusNotOrderByCreatedAtDesc(ReleaseStatus.DELETED).filter { it.stage != null }
        val markOf = marks.findAll().associateBy { it.runKey }
        val keep = keep(raws, stages, markOf)
        val listed = manifests.runIds().toSet()
        return raws.map { r ->
            val w = r.run?.let { wf[it.workflowId] }
            val built = stages.firstOrNull { s -> (r.run?.releaseId == s.id) || r.files.any { it.release.id == s.id } }
            val productOf = r.container?.product ?: built?.product ?: w?.let { productOfRepo[it.repo.lowercase()] } ?: IMAGES
            val name = if (built == null) named(w, r.run) else null
            val mark = markOf[r.key]
            val (target, by) = when {
                built != null -> all.firstOrNull { it.id == built.targetId } to AssignedBy.STAGE
                // Unless that release was deleted since
                mark?.targetId != null && all.any { it.id == mark.targetId } -> all.first { it.id == mark.targetId } to AssignedBy.HAND
                name != null && all.any { it.product == productOf && it.version == name.base } ->
                    all.first { it.product == productOf && it.version == name.base } to AssignedBy.NAME
                else -> pick(all, branches, productOf, r.branch, r.createdAt)?.let { it to AssignedBy.BRANCH }
                    ?: pick(all, branches, productOf, r.run?.baseBranch, r.createdAt)?.let { it to AssignedBy.BASE } ?: (null to AssignedBy.NONE)
            }
            val c = r.container
            RunView(r.key, r.run?.runId, w?.name, w?.repo, r.run?.title ?: c?.let { "${it.version} (upload)" } ?: r.key, r.branch, r.run?.baseBranch,
                r.run?.sha ?: c?.commitId, r.run?.event, r.run?.actor ?: c?.createdBy, r.run?.status ?: "completed",
                r.run?.conclusion ?: (if (r.files.isNotEmpty()) "success" else null), r.run?.url ?: c?.buildUrl, r.createdAt,
                r.run?.updatedAt ?: r.createdAt, productOf, c?.version, c?.id,
                r.files.map { RunFileView(it.id!!, it.device, it.filename, it.size, it.trashedAt != null) }, mark?.pinned == true,
                target?.id, if (target == null) AssignedBy.NONE else by, built?.id, built?.version, keep[r.key] ?: Keep(KeepReason.NOTHING),
                if (w?.buildsImages == true) r.run!!.runId in listed else null,
                delivers(w, r.run) || built != null || r.files.isNotEmpty(), name)
        }.filter { (product == null || it.product == product) && (checks || it.delivers) }
            .groupBy { it.product to it.delivers }.values.flatMap { it.take(limit) }.sortedByDescending { it.createdAt }
    }

    /**
     * The release a run of [branch] made at [at] belongs to: one worked on from that branch which was not out yet then;
     * of several, the one that comes first (2.6.5 before 2.6.6, 3.0.0 before 3.1.0).
     */
    private fun pick(all: List<ReleaseTarget>, branches: Map<UUID?, String?>, product: String, branch: String?, at: Instant): ReleaseTarget? = branch?.let { b ->
        all.filter { it.product == product && branches[it.id] == b && (it.state != TargetState.RELEASED || (it.releasedAt ?: Instant.EPOCH) >= at) }
            .minWithOrNull(compareBy<ReleaseTarget, String>(org.openhdfpv.angularbackend.catalog.Versions) { it.version })
    }

    /** The branch each release is worked on from: its own, or the one of its line */
    private fun branches(all: List<ReleaseTarget>): Map<UUID?, String?> {
        val known = lines.all().associateBy { it.product to it.slug }
        return all.associate { it.id to (it.branch ?: known[it.product to it.line]?.branch) }
    }

    private fun settings(): ReleaseSettings = settings.findById(1).orElseGet { ReleaseSettings() }

    /**
     * Retention: per branch the newest runs that stored files stay, and all younger than the days of the first rule that
     * fits; runs a stage was cut from or built by, and pinned ones, always stay (unless switched off).
     */
    private fun keep(raws: List<Raw>, stages: List<Release>, marks: Map<String, RunMark>, now: Instant = Instant.now()): Map<String, Keep> {
        val s = settings()
        val active = rules.findAllByOrderByPositionAsc().filter { it.enabled }
        val stageFrom = stages.filter { it.fromRun != null }.associateBy { it.fromRun!! }
        val stageIds = stages.associateBy { it.id }
        val out = mutableMapOf<String, Keep>()
        for ((branch, list) in raws.groupBy { it.branch ?: "" }) {
            val rule = active.firstOrNull { it.fits(branch) }
            var counted = 0
            for (r in list.sortedByDescending { it.createdAt }) {
                val built = r.files.firstNotNullOfOrNull { stageIds[it.release.id] } ?: r.run?.releaseId?.let { stageIds[it] }
                val from = stageFrom[r.key]
                out[r.key] = when {
                    r.running -> Keep(KeepReason.RUNNING)
                    built != null -> Keep(KeepReason.STAGE, stage = built.version)
                    r.files.isEmpty() -> Keep(KeepReason.NOTHING)
                    r.files.all { it.trashedAt != null } -> Keep(KeepReason.REMOVED)
                    from != null && s.keepStageRuns -> Keep(KeepReason.STAGE, stage = from.version)
                    marks[r.key]?.pinned == true && s.keepPinnedRuns -> Keep(KeepReason.PINNED)
                    rule == null -> Keep(KeepReason.KEPT)
                    ++counted <= rule.keepCount -> Keep(KeepReason.NEWEST, n = rule.keepCount)
                    r.createdAt + Duration.ofDays(rule.keepDays.toLong()) > now -> Keep(KeepReason.YOUNG, until = r.createdAt + Duration.ofDays(rule.keepDays.toLong()))
                    else -> Keep(KeepReason.TONIGHT)
                }
            }
        }
        return out
    }

    fun pin(key: String, pinned: Boolean): RunView {
        val m = marks.findById(key).orElseGet { RunMark(key) }
        m.pinned = pinned
        marks.save(m)
        return list(limit = Int.MAX_VALUE).firstOrNull { it.key == key } ?: fail(HttpStatus.NOT_FOUND, "No such run")
    }

    fun assign(key: String, targetId: UUID?): RunView {
        targetId?.let { id -> targets.findById(id).orElseThrow { ResponseStatusException(HttpStatus.BAD_REQUEST, "No such release") } }
        val m = marks.findById(key).orElseGet { RunMark(key) }
        m.targetId = targetId
        marks.save(m)
        return list(limit = Int.MAX_VALUE).firstOrNull { it.key == key } ?: fail(HttpStatus.NOT_FOUND, "No such run")
    }

    fun retention(): RetentionView = settings().let { s ->
        RetentionView(s.keepStageRuns, s.keepPinnedRuns, rules.findAllByOrderByPositionAsc().map { RetentionRuleView(it.id, it.branch, it.keepCount, it.keepDays, it.enabled) })
    }

    /** Replaces all rules, in the order given */
    fun saveRetention(view: RetentionView): RetentionView {
        if (view.rules.size > 50) fail(HttpStatus.BAD_REQUEST, "At most 50 rules")
        for (r in view.rules) {
            if (!(r.branch == "*" || BRANCH_PATTERN.matches(r.branch))) fail(HttpStatus.BAD_REQUEST, "${r.branch} is not a branch or pattern like release/*")
            if (r.keepCount !in 0..1000 || r.keepDays !in 0..3650) fail(HttpStatus.BAD_REQUEST, "keep 0–1000 runs and 0–3650 days")
        }
        if (view.rules.map { it.branch }.toSet().size != view.rules.size) fail(HttpStatus.BAD_REQUEST, "Each branch pattern once")
        val s = settings()
        s.keepStageRuns = view.keepStageRuns; s.keepPinnedRuns = view.keepPinnedRuns
        settings.save(s)
        rules.deleteAll(); rules.flush()
        view.rules.forEachIndexed { i, r -> rules.save(RunRetentionRule(i, r.branch, r.keepCount, r.keepDays, r.enabled)) }
        return retention()
    }

    /** Runs whose files go at the next clean-up */
    fun plan(): List<RunView> = list(limit = Int.MAX_VALUE).filter { it.keep.why == KeepReason.TONIGHT }

    /** Puts the files of runs that go into the trash; stage releases are never touched */
    fun apply(): Int {
        val going = plan().map { it.key }.toSet()
        if (going.isEmpty()) return 0
        var n = 0
        for (r in raws().filter { it.key in going }) for (f in r.files.filter { it.trashedAt == null && it.release.stage == null && !it.pinned }) { catalog.trash(f); n++ }
        log.info("Run retention: {} runs, {} files into the trash", going.size, n)
        return n
    }

    @Scheduled(cron = "\${igor.runs.retention-cron:0 40 3 * * *}")
    fun nightly() { if (rules.count() > 0) apply() }

    companion object {
        val BRANCH_PATTERN = Regex("[A-Za-z0-9][A-Za-z0-9._/-]{0,198}\\*?")
    }
}

/** For admins, see SecurityConfig */
@RestController
class RunController(private val service: RunService, private val manifests: ManifestService) {
    @GetMapping("/api/runs")
    fun list(@RequestParam(required = false) product: String?, @RequestParam(defaultValue = "true") checks: Boolean) = service.list(product, checks = checks)

    /** Exact packages of each image of the run (image-manifest), read from GitHub the first time */
    @GetMapping("/api/runs/{key}/packages")
    fun packages(@PathVariable key: String, user: java.security.Principal): ManifestView {
        val runId = key.toLongOrNull() ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Only GitHub runs have package lists")
        val found = try { manifests.of(runId, user.name) } catch (e: Exception) {
            throw ResponseStatusException(HttpStatus.BAD_GATEWAY, "The package list of run $runId could not be read: ${e.message}")
        }
        return found?.let { manifests.view(runId) } ?: throw ResponseStatusException(HttpStatus.NOT_FOUND, "Run $runId has no package list")
    }

    @PostMapping("/api/runs/{key}/pin")
    fun pin(@PathVariable key: String, @RequestBody input: PinInput) = service.pin(key, input.pinned)

    @PostMapping("/api/runs/{key}/target")
    fun assign(@PathVariable key: String, @RequestBody input: AssignInput) = service.assign(key, input.targetId)

    @GetMapping("/api/run-retention")
    fun retention() = service.retention()

    @PutMapping("/api/run-retention")
    fun save(@RequestBody view: RetentionView) = service.saveRetention(view)

    @GetMapping("/api/run-retention/plan")
    fun plan() = service.plan()

    @PostMapping("/api/run-retention/apply")
    fun apply() = mapOf("trashed" to service.apply())
}
