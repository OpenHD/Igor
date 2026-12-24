package org.openhdfpv.angularbackend.release

import org.openhdfpv.angularbackend.ci.BuildRequest
import org.openhdfpv.angularbackend.ci.BuildRequestRepository
import org.openhdfpv.angularbackend.ci.CiRun
import org.openhdfpv.angularbackend.ci.CiRunRepository
import org.slf4j.LoggerFactory
import org.springframework.context.annotation.Lazy
import org.springframework.http.HttpStatus
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Component
import org.springframework.web.server.ResponseStatusException
import java.time.Duration

/**
 * Holds a stage back while its build is under way. The jobs of a build upload one after the other; without this the first
 * image would put the version out, whether or not the others ever come. Betas and release candidates go to testers once
 * the whole build is through; the final version goes out only when a person says so.
 */
@Component
class StageGate(private val requests: BuildRequestRepository, private val ciRuns: CiRunRepository) {
    /** Only what belongs to this attempt: a name taken over later starts anew. GitHub's clock may be a little behind. */
    private fun since(r: Release) = r.createdAt - Duration.ofMinutes(1)

    /** The newest build Igor started for it */
    fun asked(r: Release): BuildRequest? = requests.findFirstByReleaseIdAndCreatedAtGreaterThanEqualOrderByCreatedAtDesc(r.id!!, since(r))
    fun lastRun(r: Release): CiRun? = ciRuns.findByReleaseIdOrderByCreatedAtDesc(r.id!!).firstOrNull { it.createdAt >= since(r) }
    /** GitHub has not reported the run Igor asked for yet: the result of the one before says nothing about it */
    fun awaited(r: Release): Boolean = asked(r)?.let { q -> q.runId?.let { ciRuns.findByRunId(it) } == null } ?: false

    /** Uploads are taken and checked, but nothing is offered yet */
    fun holds(r: Release): Boolean = r.status == ReleaseStatus.DRAFT && r.withdrawnAt == null && r.fromRun != null &&
        (r.stage == StageKind.FINAL || asked(r) != null)

    /** A stage takes the files of the run Igor started for it, not of any other */
    fun requireOwnRun(r: Release, build: String?) {
        if (!holds(r)) return
        val run = asked(r)?.runId ?: return
        if (build == null || runKey(build) != run.toString())
            throw ResponseStatusException(HttpStatus.CONFLICT, "${r.version} is built by run $run and takes no files of ${build?.let(::runKey) ?: "an unnamed build"}")
    }
}

/** Betas and release candidates go to testers as soon as their build is through and complete */
@Component
class StageClock(private val releases: ReleaseRepository, @Lazy private val targets: TargetService) {
    private val log = LoggerFactory.getLogger(javaClass)

    @Scheduled(fixedDelayString = "\${igor.stages.poll-ms:60000}", initialDelayString = "\${igor.stages.poll-ms:60000}")
    fun settle() {
        for (r in releases.findByStatusAndFromRunIsNotNull(ReleaseStatus.DRAFT)) try {
            if (targets.settle(r.targetId ?: continue, r.id!!)) log.info("{} is complete and goes to testers", r.version)
        } catch (e: Exception) { log.warn("Could not hand out {}: {}", r.version, e.message) }
    }
}
