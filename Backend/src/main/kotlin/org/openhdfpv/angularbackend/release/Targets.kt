package org.openhdfpv.angularbackend.release

import jakarta.persistence.*
import org.openhdfpv.angularbackend.catalog.CatalogService
import org.openhdfpv.angularbackend.catalog.Versions
import org.openhdfpv.angularbackend.ci.CiService
import org.openhdfpv.angularbackend.ci.CiWorkflowRepository
import org.openhdfpv.angularbackend.ci.Dispatch
import org.openhdfpv.angularbackend.ci.ReleaseSettings
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.slf4j.LoggerFactory
import org.springframework.boot.context.event.ApplicationReadyEvent
import org.springframework.context.event.EventListener
import org.springframework.core.annotation.Order
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import java.security.Principal
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.util.UUID

/** PLANNED: nothing cut yet. DEVELOPMENT: stages are being cut. RELEASED: the final version is out. */
enum class TargetState { PLANNED, DEVELOPMENT, RELEASED }

/**
 * A release as the team thinks of it, e.g. 3.0.0 Albatros or the bugfix release 2.6.5: what runs work towards, with its
 * stages (3.0.0-beta1 … 3.0.0-rc2, 3.0.0), each of which is a [Release] of its own with files, as before.
 */
@Entity
@Table(name = "release_target", uniqueConstraints = [UniqueConstraint(columnNames = ["product", "version"])])
class ReleaseTarget(
    /** IMAGES, or the slug of an app */
    @Column(nullable = false, length = 60) var product: String,
    /** x.y.z; its stages are called x.y.z-betaN, x.y.z-rcN and x.y.z */
    @Column(nullable = false, length = 60) var version: String,
    @Column(nullable = false) var title: String = "",
    /** Slug of its release line */
    @Column(name = "release_line", length = 60) var line: String? = null,
    /** Runs of this branch count towards it */
    var branch: String? = null,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var state: TargetState = TargetState.PLANNED,
    var dueDate: LocalDate? = null,
    /** Text of the final version, written while the stages are cut */
    @Column(nullable = false, columnDefinition = "text default '' not null") var notes: String = "",
    var releasedAt: Instant? = null,
    @Column(nullable = false) var createdBy: String,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) {
    /** A bugfix release: x.y.z with z > 0, no betas expected */
    val fix get() = !version.endsWith(".0")
}

/** What the team said about a run: keep it, or it belongs to another release than Igor would think */
@Entity
@Table(name = "run_mark")
class RunMark(
    /** GitHub run id, or the build name of an upload */
    @Id @Column(length = 100) var runKey: String,
    @Column(nullable = false) var pinned: Boolean = false,
    var targetId: UUID? = null
)

/** How many runs of a branch stay; the first rule (by position) that fits a branch counts */
@Entity
@Table(name = "run_retention_rule")
class RunRetentionRule(
    @Column(nullable = false) var position: Int,
    /** dev-release, a prefix ending in a star (release/ then star: all that start with release/), or a star alone (all) */
    @Column(nullable = false, length = 200) var branch: String,
    @Column(nullable = false) var keepCount: Int,
    @Column(nullable = false) var keepDays: Int,
    @Column(nullable = false) var enabled: Boolean = true,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) {
    fun fits(b: String) = branch == "*" || (branch.endsWith("*") && b.startsWith(branch.dropLast(1))) || branch == b
}

interface ReleaseTargetRepository : JpaRepository<ReleaseTarget, UUID> {
    fun findByProductAndVersion(product: String, version: String): ReleaseTarget?
    fun findByProduct(product: String): List<ReleaseTarget>
    /** Holds the release until the transaction ends, so that two cuts come one after the other */
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("select t from ReleaseTarget t where t.id = :id")
    fun lock(id: UUID): ReleaseTarget?
}
interface RunMarkRepository : JpaRepository<RunMark, String>
interface RunRetentionRuleRepository : JpaRepository<RunRetentionRule, UUID> {
    fun findAllByOrderByPositionAsc(): List<RunRetentionRule>
}

/**
 * PLANNED: only its name exists, nothing was started. FAILED: its last build failed. EMPTY: its build is through, but none of its files came to Igor.
 * READY: built, its files are here, nobody gets it yet: a person has to let it out.
 */
enum class StageState { PLANNED, BUILDING, FAILED, EMPTY, READY, TESTING, OUT, WITHDRAWN;
    /** Only a name so far: holds nothing up, can be dropped or built now */
    val idle get() = this == PLANNED || this == EMPTY
}
data class StageView(val id: UUID, val kind: StageKind, val number: Int, val version: String, val state: StageState, val commit: String?,
                     val fromRun: String?, val createdBy: String, val createdAt: Instant, val publishedAt: Instant?, val notes: String,
                     val overrideReason: String?, val files: Int, val withdrawnAt: Instant?,
                     /** Run whose files it holds (GitHub run id) */
                     val buildRun: String?,
                     /** Built from the exact package list of its run (image-manifest), not from the newest packages */
                     val pinned: Boolean = false,
                     /** Devices the version before it has files for and this one does not; only while it is not out */
                     val missing: List<String> = emptyList(),
                     /** Devices it has checked files for */
                     val devices: List<String> = emptyList(),
                     /** A person can let it out now: built, or its build failed but some files came */
                     val releasable: Boolean = false) {
    constructor(r: Release, state: StageState = stateOf(r), missing: List<String> = emptyList(), ready: List<ReleaseFile> = emptyList(), releasable: Boolean = false) : this(r.id!!, r.stage!!, r.stageNumber, r.version, state, r.commitId, r.fromRun, r.createdBy, r.createdAt,
        r.publishedAt, r.notes, r.overrideReason, r.files.count { it.purgedAt == null && it.trashedAt == null }, r.withdrawnAt,
        // Nothing offered (building, withdrawn): the newest build it has
        if (r.files.any { it.offered }) offeredRun(r) else r.files.filter { it.purgedAt == null && it.build != null }.maxByOrNull { it.createdAt ?: Instant.EPOCH }?.build?.let(::runKey), r.components != null,
        missing, devicesOf(ready), releasable)
    companion object {
        fun devicesOf(files: List<ReleaseFile>): List<String> = files.mapNotNull { it.device }.distinct().sorted()
        fun stateOf(r: Release) = when {
            r.withdrawnAt != null -> StageState.WITHDRAWN
            r.status == ReleaseStatus.DRAFT -> StageState.BUILDING
            r.stage == StageKind.FINAL -> StageState.OUT
            else -> StageState.TESTING
        }
    }
}
data class TargetView(val id: UUID, val product: String, val version: String, val title: String, val line: String?, val branch: String?,
                      val state: TargetState, val dueDate: LocalDate?, val notes: String, val releasedAt: Instant?, val createdAt: Instant,
                      val fix: Boolean, val stages: List<StageView>,
                      /** Highest number of a beta and release candidate built on GitHub without Igor: the next one counts on from it */
                      val named: Map<StageKind, Int> = emptyMap())
data class TargetInput(val product: String = IMAGES, val version: String? = null, val title: String? = null, val branch: String? = null,
                       val dueDate: LocalDate? = null, val notes: String? = null,
                       /** Only on change: clears the due date */
                       val clearDue: Boolean = false)
data class CutInput(val kind: StageKind = StageKind.BETA,
                    /** Run whose commit is built; not for the final version, which takes the commit of the last release candidate */
                    val fromRun: String? = null,
                    /** Workflow that builds it; default: the one of the run */
                    val workflowId: UUID? = null,
                    val notes: String = "", val overrideReason: String? = null)
/** Why it goes out although its build failed or devices are missing */
data class ReleaseStageInput(val reason: String? = null)
data class CutResult(val stage: StageView, val started: Boolean, val message: String)

/** Gives versions their place among the stages of a release; used by ReleaseService whenever a version appears or goes out */
@Component
class Stages(private val targets: ReleaseTargetRepository, private val lines: ReleaseLines) {
    /**
     * A version that looks like a stage (3.0.0-beta2, 3.0.0-rc1, 3.0.0 as release) joins its release, which is made if
     * there is none: CI may build stages without Igor. Test builds named like the final version (as before stages) are
     * kept as release candidate 0.
     */
    fun attach(r: Release) {
        if (r.targetId != null || r.channel == Channel.NIGHTLY || r.status == ReleaseStatus.DELETED) return
        val m = STAGE.matchEntire(r.version)
        val (base, kind, n) = when {
            m != null && r.channel == Channel.TESTING -> Triple(m.groupValues[1], if (m.groupValues[2].lowercase() == "rc") StageKind.RC else StageKind.BETA,
                // A number nobody can count to: stays a version of its own
                m.groupValues[3].toIntOrNull() ?: return)
            // Only x.y.z versions are releases with stages; any other stays a version of its own, as before
            !SEMVER.matches(r.version) -> return
            r.channel == Channel.RELEASE -> Triple(r.version, StageKind.FINAL, 0)
            else -> Triple(r.version, StageKind.RC, 0)
        }
        val target = targets.findByProductAndVersion(r.product, base)
            ?: targets.save(ReleaseTarget(r.product, base, r.title, r.line ?: lines.lineFor(r.product, base, r.branch, lines.all(r.product))?.slug, r.branch,
                TargetState.DEVELOPMENT, createdBy = r.createdBy, createdAt = r.createdAt))
        r.targetId = target.id; r.stage = kind; r.stageNumber = n
    }

    /** A stage went out: the release is in development, or released with its final version */
    fun published(r: Release) {
        val target = r.targetId?.let { targets.findById(it).orElse(null) } ?: return
        if (r.stage == StageKind.FINAL) { target.state = TargetState.RELEASED; target.releasedAt = r.publishedAt ?: Instant.now() }
        else if (target.state == TargetState.PLANNED) target.state = TargetState.DEVELOPMENT
        targets.save(target)
    }

    companion object {
        val STAGE = Regex("(\\d+\\.\\d+\\.\\d+)[-.](beta|rc|BETA|RC)\\.?(\\d+)")
        val SEMVER = Regex("\\d+\\.\\d+\\.\\d+")
    }
}

@Service
@Transactional
class TargetService(
    private val targets: ReleaseTargetRepository,
    private val releases: ReleaseRepository,
    private val lines: ReleaseLines,
    private val stages: Stages,
    private val runs: RunService,
    private val ci: CiService,
    private val workflows: CiWorkflowRepository,
    private val catalog: CatalogService,
    private val apps: AppRepository,
    private val manifests: ManifestService,
    private val gate: StageGate,
    private val releaseService: ReleaseService
) {
    private companion object {
        /** After the end of its run; the files are only checked by then */
        val ARRIVES_WITHIN: Duration = Duration.ofHours(6)
    }
    private val log = LoggerFactory.getLogger(javaClass)
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)
    private fun check(ok: Boolean, message: String) = if (!ok) fail(HttpStatus.BAD_REQUEST, message) else Unit

    fun get(id: UUID): ReleaseTarget = targets.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such release") }
    fun stagesOf(t: ReleaseTarget): List<Release> = releases.findByTargetIdAndStatusNot(t.id!!, ReleaseStatus.DELETED)
        .sortedWith(compareBy<Release> { it.stage?.ordinal ?: 0 }.thenBy { it.stageNumber }.thenBy { it.createdAt })
    fun view(t: ReleaseTarget) = TargetView(t.id!!, t.product, t.version, t.title, t.line, t.branch ?: lines.bySlug(t.product, t.line)?.branch, t.state,
        t.dueDate, t.notes, t.releasedAt, t.createdAt, t.fix, stagesOf(t).let { all -> all.map { view(it, all) } },
        // One that is out gets no more stages
        if (t.state == TargetState.RELEASED) emptyMap() else listOf(StageKind.BETA, StageKind.RC).mapNotNull { k -> runs.namedNumbers(t, k).maxOrNull()?.let { k to it } }.toMap())

    /** A draft waits for its build; whether one was started, and how it went, only its runs know */
    fun stateOf(r: Release): StageState {
        val state = StageView.stateOf(r)
        if (state != StageState.BUILDING) return state
        val last = gate.lastRun(r)
        val files = gate.files(r).isNotEmpty()
        val asked = gate.asked(r)
        return when {
            gate.awaited(r) -> state
            last != null && last.status == "completed" && last.conclusion != "success" -> StageState.FAILED
            // Files are sent during the run; what is not here hours later does not come any more
            last != null && last.status == "completed" && !files && last.updatedAt < Instant.now() - ARRIVES_WITHIN -> StageState.EMPTY
            last == null && asked == null && r.planned && r.fromRun == null && !files -> StageState.PLANNED
            // All its jobs are through; or CI filled it without Igor knowing the run, then a person has to know when it is whole
            gate.holds(r) && ready(r).isNotEmpty() && (last?.status == "completed" || (last == null && asked == null)) -> StageState.READY
            else -> state
        }
    }

    /** Its checked files; an upload may name a category instead of a device, so this is not the list of devices */
    private fun ready(r: Release) = gate.files(r).filter { it.state == FileState.READY && it.trashedAt == null }
    private fun view(r: Release, all: List<Release>): StageView {
        val state = stateOf(r); val ready = ready(r)
        return StageView(r, state, missing(r, all), ready, gate.holds(r) && ready.isNotEmpty() && (state == StageState.READY || state == StageState.FAILED))
    }

    /**
     * Devices testers or people had in the version before it (the last stage that is out) and that it has nothing for, and
     * devices whose upload broke off. Someone with such a device would be left behind.
     */
    private fun missing(r: Release, all: List<Release>): List<String> {
        if (!gate.holds(r)) return emptyList()
        val before = all.filter { it.id != r.id && it.status == ReleaseStatus.PUBLISHED && it.withdrawnAt == null && it.files.any { f -> f.offered } }
            .maxWithOrNull(compareBy<Release>({ it.stage?.ordinal ?: 0 }, { it.stageNumber }))
        val expected = before?.files.orEmpty().filter { it.offered }.mapNotNull { it.device } +
            gate.files(r).filter { it.trashedAt == null && it.state != FileState.READY }.mapNotNull { it.device }
        return (expected.toSet() - StageView.devicesOf(ready(r)).toSet()).sorted()
    }

    /** Lets a stage out that is built. Not whole: only with a reason, which stays with it. */
    fun letOut(id: UUID, stageId: UUID, input: ReleaseStageInput, user: String): StageView {
        val t = targets.lock(id) ?: fail(HttpStatus.NOT_FOUND, "No such release")
        val all = stagesOf(t)
        val stage = all.firstOrNull { it.id == stageId } ?: fail(HttpStatus.NOT_FOUND, "No such stage")
        val state = stateOf(stage)
        val why = input.reason?.trim()?.ifEmpty { null }
        check((why ?: "").length <= 500, "the reason may have 500 characters")
        when {
            stage.withdrawnAt != null -> fail(HttpStatus.CONFLICT, "${stage.version} was withdrawn")
            stage.status == ReleaseStatus.PUBLISHED -> fail(HttpStatus.CONFLICT, "${stage.version} is out already")
            state != StageState.READY && state != StageState.FAILED -> fail(HttpStatus.CONFLICT, "${stage.version} is not built yet")
            ready(stage).isEmpty() -> fail(HttpStatus.CONFLICT, "${stage.version} has no files")
        }
        val gone = missing(stage, all)
        if (why == null && (state == StageState.FAILED || gone.isNotEmpty())) fail(HttpStatus.CONFLICT,
            listOfNotNull("Its build failed".takeIf { state == StageState.FAILED }, "nothing for ${gone.joinToString()}".takeIf { gone.isNotEmpty() })
                .joinToString("; ").replaceFirstChar { it.uppercase() } + ". Give a reason to let ${stage.version} out anyway.")
        // Why it was cut like that stays readable next to why it went out
        if (why != null) stage.overrideReason = listOfNotNull(stage.overrideReason, why).distinct().joinToString(" · ").take(500)
        releaseService.letOut(stage)
        log.info("{} let out {} ({})", user, stage.version, why ?: "complete")
        return StageView(stage)
    }

    /** A beta or release candidate whose build is through and whole goes to testers by itself; true if it did */
    fun settle(id: UUID, stageId: UUID): Boolean {
        val t = targets.lock(id) ?: return false
        val all = stagesOf(t)
        val stage = all.firstOrNull { it.id == stageId } ?: return false
        if (stage.stage == StageKind.FINAL || !gate.holds(stage) || stateOf(stage) != StageState.READY || missing(stage, all).isNotEmpty()) return false
        releaseService.letOut(stage)
        return true
    }

    fun list(product: String?): List<TargetView> = (if (product == null) targets.findAll() else targets.findByProduct(product))
        .sortedWith(compareBy<ReleaseTarget, String>(Versions) { it.version }.reversed()).map { view(it) }

    fun plan(input: TargetInput, user: String): ReleaseTarget {
        val product = input.product.trim().ifEmpty { IMAGES }
        check(product == IMAGES || apps.findBySlug(product) != null, "There is no app $product")
        val version = input.version?.trim() ?: fail(HttpStatus.BAD_REQUEST, "version is required")
        check(Stages.SEMVER.matches(version), "version must look like 3.1.0 (a new release) or 2.6.6 (a bugfix release)")
        targets.findByProductAndVersion(product, version)?.let { fail(HttpStatus.CONFLICT, "$version already exists") }
        val line = lines.lineFor(product, version, input.branch?.trim()?.ifEmpty { null }, lines.all(product))
        val t = ReleaseTarget(product, version, createdBy = user, line = line?.slug, branch = line?.branch)
        texts(t, input)
        return targets.save(t)
    }

    fun edit(id: UUID, input: TargetInput): ReleaseTarget = get(id).also { texts(it, input); targets.save(it) }

    private fun texts(t: ReleaseTarget, input: TargetInput) {
        input.title?.let { check(it.length <= 255, "the title may have 255 characters"); t.title = it.trim() }
        input.notes?.let { check(it.length <= ReleaseService.MAX_NOTES, "the text may have ${ReleaseService.MAX_NOTES} characters"); t.notes = it }
        input.branch?.let { check(it.isEmpty() || ReleaseService.BRANCH.matches(it), "branch is not a branch name"); t.branch = it.trim().ifEmpty { null } }
        input.dueDate?.let { t.dueDate = it }
        if (input.clearDue) t.dueDate = null
    }

    fun delete(id: UUID) {
        val t = get(id)
        if (stagesOf(t).isNotEmpty()) fail(HttpStatus.CONFLICT, "${t.version} has stages already")
        targets.delete(t)
    }

    /**
     * 3.0.0-beta3, 3.0.0-rc1 or 3.0.0. Candidates built on GitHub without Igor count as well; cut from one of them, the
     * stage keeps its number, so that rc4 is the same thing everywhere. One only planned does not count: it is built now.
     */
    fun nextVersion(t: ReleaseTarget, kind: StageKind, from: String? = null): String {
        if (kind == StageKind.FINAL) return t.version
        val taken = stagesOf(t).filter { it.stage == kind && !stateOf(it).idle }.map { it.stageNumber }.toSet()
        val own = from?.let { runs.namedBy(it) }?.takeIf { it.base == t.version && it.kind == kind }?.number
        val n = own?.takeIf { it !in taken } ?: (((taken + runs.namedNumbers(t, kind)).maxOrNull() ?: 0) + 1)
        return "${t.version}-${kind.suffix}$n"
    }

    /**
     * Cuts the next stage: a release of its own, built by the workflow of the run from that run's commit with the stage
     * version written in. The final version is built from the commit of the last release candidate testers had.
     */
    fun cut(id: UUID, input: CutInput, user: String): CutResult {
        val t = targets.lock(id) ?: fail(HttpStatus.NOT_FOUND, "No such release")
        if (t.state == TargetState.RELEASED) fail(HttpStatus.CONFLICT, "${t.version} is released; plan a bugfix release")
        val existing = stagesOf(t)
        existing.firstOrNull { it.status == ReleaseStatus.DRAFT && it.withdrawnAt == null && !stateOf(it).idle }
            ?.let { fail(HttpStatus.CONFLICT, when (stateOf(it)) {
                StageState.FAILED -> "The build of ${it.version} failed; withdraw it first"
                StageState.READY -> "${it.version} is built and waits; let it out or withdraw it"
                else -> "${it.version} is still being built; wait for it or withdraw it"
            }) }
        check((input.overrideReason ?: "").length <= 500, "the reason may have 500 characters")
        check(input.notes.length <= ReleaseService.MAX_NOTES, "the text may have ${ReleaseService.MAX_NOTES} characters")
        var lastRc: Release? = null
        val (from, commit) = if (input.kind == StageKind.FINAL) {
            val rc = existing.filter { it.stage == StageKind.RC && it.status == ReleaseStatus.PUBLISHED && it.withdrawnAt == null }
                .maxByOrNull { it.stageNumber * 1_000_000_000L + it.createdAt.epochSecond }
                ?: fail(HttpStatus.CONFLICT, "The final version is built from a release candidate; cut one first")
            lastRc = rc
            (rc.fromRun ?: offeredRun(rc)) to (rc.commitId ?: fail(HttpStatus.CONFLICT, "${rc.version} does not say which commit it was built from"))
        } else {
            val key = input.fromRun?.trim()?.ifEmpty { null } ?: fail(HttpStatus.BAD_REQUEST, "fromRun is required: the run whose commit is built")
            key to (runs.commitOf(key) ?: fail(HttpStatus.BAD_REQUEST, "Igor does not know the commit of run $key"))
        }
        val version = nextVersion(t, input.kind, input.fromRun?.trim())
        // Planned by name before: that one is built now
        val planned = releases.findByProductAndChannelAndVersionAndStatusNot(t.product, input.kind.channel, version, ReleaseStatus.DELETED)
        if (planned != null && ((planned.targetId != null && planned.targetId != t.id) || !stateOf(planned).idle)) fail(HttpStatus.CONFLICT, "$version already exists")
        val run = from?.let { runs.ciRun(it) }
        val workflow = (input.workflowId ?: run?.workflowId)?.let { workflows.findById(it).orElse(null) }
        val starts = workflow != null && workflow.dispatchable && workflow.present
        // Images are rebuilt with exactly the packages of the run testers had: the final one with those of the last
        // release candidate, which already was built from its run's list
        val components = if (workflow?.buildsImages != true) null else packagesFor(lastRc, from, user)
        val reason = input.overrideReason?.trim()?.ifEmpty { null }
        if (starts && workflow!!.buildsImages && components == null && reason == null)
            fail(HttpStatus.CONFLICT, "Igor has no package list (image-manifest) of run ${from ?: "?"}, so $version would get the newest " +
                "packages instead of the tested ones. Give a reason to build it like that anyway.")
        val stage = planned?.apply {
            createdAt = Instant.now(); createdBy = user; commitId = commit; branch = run?.branch ?: branch ?: t.branch; notes = input.notes; fromRun = from; overrideReason = reason
            this.components = components; targetId = t.id; stage = input.kind
            stageNumber = if (input.kind == StageKind.FINAL) 0 else version.substringAfterLast(input.kind.suffix).toInt()
        } ?: Release(version, input.kind.channel, commit, null, user, branch = run?.branch ?: t.branch, planned = true, product = t.product,
            line = t.line, title = t.title, notes = input.notes, targetId = t.id, stage = input.kind,
            stageNumber = if (input.kind == StageKind.FINAL) 0 else version.substringAfterLast(input.kind.suffix).toInt(), fromRun = from,
            overrideReason = reason, components = components)
        releases.saveAndFlush(stage)
        if (t.state == TargetState.PLANNED) { t.state = TargetState.DEVELOPMENT; targets.save(t) }
        if (!starts) {
            log.info("{} cut {} without starting a build", user, version)
            return CutResult(StageView(stage), false, if (workflow == null) "No workflow is known for this run: a CI build with version $version fills it."
                else "${workflow.name} may not be started from Igor: a CI build with version $version fills it.")
        }
        // If GitHub refuses, nothing is kept: the whole cut is one transaction
        ci.dispatch(workflow!!.id!!, Dispatch(stage.branch ?: workflow.defaultRef, emptyMap(), stage.id), user)
        log.info("{} cut {} from {} ({}, {})", user, version, from, commit, if (components != null) "pinned packages" else "newest packages")
        return CutResult(StageView(stage), true, "${workflow.name} builds $version from $commit" +
            if (components != null) " with the packages of run $from." else " with the newest packages ($reason).")
    }

    /**
     * Package list for a stage: that of the run it is cut from. For the final version what the release candidate was built
     * from or holds; never that of its source run, which testers may not have got.
     */
    private fun packagesFor(rc: Release?, from: String?, user: String): String? {
        rc?.components?.let { return it }
        val runId = (if (rc != null) offeredRun(rc) else from)?.toLongOrNull() ?: return null
        return try { manifests.of(runId, user) } catch (e: Exception) {
            fail(HttpStatus.BAD_GATEWAY, "The package list of run $runId could not be read: ${e.message}")
        }
    }

    /** Testers stop getting it: its files go into the trash */
    fun withdraw(id: UUID, stageId: UUID): StageView {
        val stage = releases.findById(stageId).filter { it.targetId == id && it.status != ReleaseStatus.DELETED }
            .orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such stage") }
        if (stage.stage == StageKind.FINAL && stage.status == ReleaseStatus.PUBLISHED) fail(HttpStatus.CONFLICT, "A released version is not withdrawn; release a bugfix")
        if (stage.withdrawnAt != null) return StageView(stage)
        // Nobody ever got anything of it: only the name goes, its number is free again
        if (stateOf(stage).idle) { stage.status = ReleaseStatus.DELETED; return StageView(releases.save(stage), StageState.WITHDRAWN) }
        stage.withdrawnAt = Instant.now()
        // Betas and release candidates count on; the final version has one name, which its replacement needs
        if (stage.stage == StageKind.FINAL) {
            val n = releases.findByTargetIdAndStatusNot(id, ReleaseStatus.DELETED).count { it.stage == StageKind.FINAL && it.withdrawnAt != null }
            stage.version = "${stage.version}-withdrawn$n"
        }
        stage.files.filter { it.trashedAt == null && it.purgedAt == null }.forEach { catalog.trash(it) }
        return StageView(releases.save(stage))
    }
}

/**
 * Once, for installations from before stages: every version that went to testers or out joins its release (3.0.0-beta2 → 3.0.0),
 * planned versions without files become planned releases. Nightlies stay as they are: they are runs.
 */
@Component
class DefaultTargets(private val releases: ReleaseRepository, private val targets: ReleaseTargetRepository, private val stages: Stages,
                     private val lines: ReleaseLines, private val settings: ReleaseSettingsRepository) {
    @EventListener(ApplicationReadyEvent::class)
    @Order(300)
    @Transactional
    fun create() {
        val done = settings.findById(1).orElseGet { ReleaseSettings() }
        if (done.targetsCreated) return
        done.targetsCreated = true
        settings.save(done)
        val all = releases.findAll().filter { it.status != ReleaseStatus.DELETED && it.channel != Channel.NIGHTLY && it.targetId == null }
            .sortedBy { it.createdAt }
        for (r in all) {
            if (r.status == ReleaseStatus.DRAFT && r.planned && r.files.isEmpty() && r.channel == Channel.TESTING && Stages.SEMVER.matches(r.version)
                && targets.findByProductAndVersion(r.product, r.version) == null) {
                targets.save(ReleaseTarget(r.product, r.version, r.title, r.line ?: lines.lineFor(r.product, r.version, r.branch, lines.all(r.product))?.slug, r.branch,
                    TargetState.PLANNED, notes = r.notes, createdBy = r.createdBy, createdAt = r.createdAt))
                r.status = ReleaseStatus.DELETED
            } else {
                stages.attach(r)
                if (r.status == ReleaseStatus.PUBLISHED) stages.published(r)
            }
            releases.save(r)
        }
    }
}

/** For admins, see SecurityConfig */
@RestController
@RequestMapping("/api/release-targets")
class TargetController(private val service: TargetService) {
    @GetMapping
    fun list(@RequestParam(required = false) product: String?) = service.list(product)

    @GetMapping("/{id}")
    fun get(@PathVariable id: UUID) = service.view(service.get(id))

    @PostMapping
    fun plan(@RequestBody input: TargetInput, user: Principal) = service.view(service.plan(input, user.name))

    @PutMapping("/{id}")
    fun edit(@PathVariable id: UUID, @RequestBody input: TargetInput) = service.view(service.edit(id, input))

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = service.delete(id)

    @PostMapping("/{id}/stages")
    fun cut(@PathVariable id: UUID, @RequestBody input: CutInput, user: Principal) = service.cut(id, input, user.name)

    /** To testers, or to everyone if it is the final version */
    @PostMapping("/{id}/stages/{stage}/release")
    fun letOut(@PathVariable id: UUID, @PathVariable stage: UUID, @RequestBody(required = false) input: ReleaseStageInput?, user: Principal) =
        service.letOut(id, stage, input ?: ReleaseStageInput(), user.name)

    @PostMapping("/{id}/stages/{stage}/withdraw")
    fun withdraw(@PathVariable id: UUID, @PathVariable stage: UUID) = service.withdraw(id, stage)
}
