package org.openhdfpv.angularbackend.release

import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.Id
import jakarta.persistence.Table
import org.openhdfpv.angularbackend.ci.CiRunRepository
import org.openhdfpv.angularbackend.ci.CiService
import org.openhdfpv.angularbackend.ci.CiWorkflowRepository
import org.openhdfpv.angularbackend.ci.GithubApi
import org.slf4j.LoggerFactory
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.io.ByteArrayInputStream
import java.time.Duration
import java.time.Instant
import java.util.zip.ZipInputStream

/**
 * The package list of a run (image-manifest.json, written by the ImageBuilder): which exact OpenHD packages each image
 * holds. A stage cut from the run is rebuilt with exactly these packages; only its release name differs.
 */
@Entity
@Table(name = "run_manifest")
class RunManifest(
    @Id var runId: Long = 0,
    @Column(nullable = false, columnDefinition = "text") var manifest: String = "{}",
    @Column(nullable = false) var fetchedAt: Instant = Instant.now(),
    /** A run started again may have built other packages */
    @Column(columnDefinition = "integer default 1 not null") var attempt: Int = 1
)

interface RunManifestRepository : JpaRepository<RunManifest, Long> {
    /** Runs whose list is of their latest attempt */
    @org.springframework.data.jpa.repository.Query("select m.runId from RunManifest m, CiRun r where r.runId = m.runId and r.attempt = m.attempt")
    fun runIds(): List<Long>
}

/** What Igor shows of a package list */
data class ManifestView(val runId: Long, val version: String, val imagebuilderCommit: String, val images: Map<String, List<String>>)

@Service
class ManifestService(
    private val manifests: RunManifestRepository,
    private val ciRuns: CiRunRepository,
    private val workflows: CiWorkflowRepository,
    private val github: GithubApi,
    private val ci: CiService,
    private val json: JsonMapper
) {
    private val log = LoggerFactory.getLogger(javaClass)

    /** The package list of a GitHub run: kept, else read from the run's image-manifest artifact (null if it has none) */
    fun of(runId: Long, user: String? = null): String? =
        manifests.findById(runId).filter { current(it) }.map { it.manifest }.orElse(null) ?: fetch(runId, user)

    private fun current(m: RunManifest) = (ciRuns.findByRunId(m.runId)?.attempt ?: m.attempt) == m.attempt

    fun view(runId: Long): ManifestView? = manifests.findById(runId).orElse(null)?.let { m ->
        val node = json.readTree(m.manifest)
        ManifestView(runId, node.path("version").asString(""), node.path("imagebuilder_commit").asString(""),
            node.path("images").properties().associate { (k, v) -> k to v.toList().map { it.asString() } })
    }

    private fun fetch(runId: Long, user: String?): String? {
        val run = ciRuns.findByRunId(runId) ?: return null
        val repo = workflows.findById(run.workflowId).orElse(null)?.repo ?: return null
        val token = ci.readToken(user) ?: return null
        val artifact = try {
            github.get("/repos/$repo/actions/runs/$runId/artifacts?name=$ARTIFACT", token).path("artifacts").toList()
                .filter { !it.path("expired").asBoolean(false) }.maxByOrNull { it.path("id").asLong() } ?: return null
        } catch (e: GithubApi.Failed) {
            log.info("Artifacts of run {}: {}", runId, e.message); return null
        }
        val zip = github.download("/repos/$repo/actions/artifacts/${artifact.path("id").asLong()}/zip", token, MAX_ZIP)
        val text = unzip(zip) ?: throw IllegalStateException("$ARTIFACT of run $runId holds no $FILE")
        val manifest = normalize(text)
        manifests.save(RunManifest(runId, manifest, attempt = run.attempt))
        log.info("Package list of run {} kept", runId)
        return manifest
    }

    /** Checks the manifest and keeps only what a build needs, so nothing else can reach a workflow input */
    fun normalize(text: String): String {
        val node: JsonNode = try { json.readTree(text) } catch (e: Exception) { throw IllegalArgumentException("$FILE is not JSON") }
        require(node.path("schema").asInt(0) == 1) { "$FILE has an unknown schema" }
        val images = node.path("images")
        require(images.isObject && images.size() > 0) { "$FILE lists no images" }
        val clean = linkedMapOf<String, List<String>>()
        for ((target, pins) in images.properties().sortedBy { it.key }) {
            require(TARGET.matches(target)) { "bad image target $target" }
            val list = pins.toList().map { it.asString("") }
            require(list.isNotEmpty() && list.all { PIN.matches(it) }) { "package list of $target must be package=version" }
            val pinsOf = list.distinct().sorted()
            require(pinsOf.map { it.substringBefore('=') }.let { it.size == it.toSet().size }) { "package list of $target names a package in two versions" }
            clean[target] = pinsOf
        }
        val out = linkedMapOf<String, Any>("schema" to 1, "images" to clean)
        for (key in listOf("version", "imagebuilder_commit", "run_id")) node.path(key).asString("").takeIf { SAFE.matches(it) }?.let { out[key] = it }
        return json.writeValueAsString(out).also { require(it.length <= MAX_TEXT) { "$FILE is too large for a workflow input" } }
    }

    private fun unzip(zip: ByteArray): String? = ZipInputStream(ByteArrayInputStream(zip)).use { z ->
        generateSequence { z.nextEntry }.firstOrNull { it.name == FILE }?.let { String(z.readNBytes(MAX_TEXT + 1), Charsets.UTF_8) }
    }

    /** Successful image runs keep their package list before GitHub deletes the artifact (90 days) */
    @Scheduled(fixedDelayString = "\${igor.manifests.poll-ms:900000}", initialDelay = 120_000)
    fun keepRecent() {
        val since = Instant.now() - Duration.ofDays(30)
        val imageWorkflows = workflows.findAll().filter { it.buildsImages }.mapNotNull { it.id }.toSet()
        for (run in ciRuns.findTop200ByOrderByCreatedAtDesc()) {
            if (run.workflowId !in imageWorkflows || run.createdAt < since || run.status != "completed" ||
                run.conclusion != "success" || manifests.findById(run.runId).filter { it.attempt == run.attempt }.isPresent) continue
            try { fetch(run.runId, null) } catch (e: Exception) { log.info("Package list of run {}: {}", run.runId, e.message) }
        }
    }

    companion object {
        const val ARTIFACT = "image-manifest"
        const val FILE = "image-manifest.json"
        private const val MAX_ZIP = 2 * 1024 * 1024
        /** GitHub allows 65 535 characters for all inputs together */
        private const val MAX_TEXT = 60_000
        val PIN = Regex("[a-z0-9][a-z0-9.+-]*=[A-Za-z0-9.+~:_-]+")
        val TARGET = Regex("[a-z0-9][a-z0-9._-]{0,99}")
        private val SAFE = Regex("[A-Za-z0-9._+~:-]{1,100}")
    }
}
