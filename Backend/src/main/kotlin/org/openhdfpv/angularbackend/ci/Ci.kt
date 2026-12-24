package org.openhdfpv.angularbackend.ci

import jakarta.persistence.*
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.AppRepository
import org.openhdfpv.angularbackend.release.isApp
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.openhdfpv.angularbackend.release.ReleaseStatus
import org.openhdfpv.angularbackend.security.GithubAccounts
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.net.URI
import java.net.URLEncoder
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.security.Principal
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Base64
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.text.Charsets.UTF_8

/** A GitHub Actions workflow Igor watches and, if allowed, starts: e.g. OpenHD/OpenHD-ImageBuilder, update-image.yml */
@Entity
@Table(name = "ci_workflow", uniqueConstraints = [UniqueConstraint(columnNames = ["repo", "file"])])
class CiWorkflow(
    @Column(nullable = false) var repo: String,
    /** File name in .github/workflows */
    @Column(nullable = false) var file: String,
    @Column(nullable = false) var name: String,
    /** Branch preselected when starting it */
    @Column(nullable = false) var defaultRef: String = "main",
    /** Admins may start it from Igor */
    @Column(nullable = false) var dispatchable: Boolean = false,
    /** Builds images: its runs belong to releases */
    @Column(nullable = false) var buildsImages: Boolean = false,
    @Column(nullable = false) var position: Int = 0,
    /** Found by reading the repository (integrations) rather than typed in; BUILDS, PUBLISHES or WATCHED */
    @Column(length = 16, nullable = false) @org.hibernate.annotations.ColumnDefault("'WATCHED'") var role: String = "WATCHED",
    /** Why Igor thinks so */
    @Column(columnDefinition = "text default '' not null") var reason: String = "",
    /** Inputs Igor fills itself, comma separated */
    @Column(columnDefinition = "varchar(255) default '' not null") var filled: String = "",
    /** Its runs show up in Igor */
    @Column(columnDefinition = "boolean default true not null") var watched: Boolean = true,
    /** The file is still in the repository */
    @Column(columnDefinition = "boolean default true not null") var present: Boolean = true,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

/** One run on GitHub, as Igor last saw it */
@Entity
@Table(name = "ci_run")
class CiRun(
    @Column(nullable = false, unique = true) var runId: Long,
    @Column(nullable = false) var workflowId: UUID,
    @Column(nullable = false) var title: String,
    var branch: String? = null,
    var sha: String? = null,
    var event: String? = null,
    var actor: String? = null,
    @Column(nullable = false) var status: String,
    var conclusion: String? = null,
    @Column(nullable = false) var url: String,
    @Column(nullable = false) var createdAt: Instant,
    @Column(nullable = false) var updatedAt: Instant,
    var attempt: Int = 1,
    /** Started from Igor for this release */
    var releaseId: UUID? = null,
    var requestId: UUID? = null,
    /** For runs of a pull request: the branch it goes into, which decides the release the run belongs to */
    var baseBranch: String? = null,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

/** Someone pressed "start" in Igor */
@Entity
@Table(name = "build_request")
class BuildRequest(
    @Column(nullable = false) var workflowId: UUID,
    @Column(name = "git_ref", nullable = false) var ref: String,
    @Column(nullable = false, columnDefinition = "text") var inputs: String,
    var releaseId: UUID? = null,
    @Column(nullable = false) var requestedBy: String,
    var githubLogin: String? = null,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    var runId: Long? = null,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

/** Where the text of a release is drafted from; one row */
@Entity
@Table(name = "release_settings")
class ReleaseSettings(
    /** One per line: owner/repo@branch */
    @Column(nullable = false, columnDefinition = "text") var noteRepos: String = DEFAULT_NOTE_REPOS,
    /** The ImageWriter was put in once (DefaultApps); not again after an admin removed it */
    @Column(columnDefinition = "boolean default false not null") var appsCreated: Boolean = false,
    /** Lines were made from the existing versions (DefaultLines); not again */
    @Column(columnDefinition = "boolean default false not null") var linesCreated: Boolean = false,
    /** Watched workflows and release text sources became connected repositories (Integrations); not again */
    @Column(columnDefinition = "boolean default false not null") var reposAdopted: Boolean = false,
    /** Releases became targets with stages (Targets); not again */
    @Column(columnDefinition = "boolean default false not null") var targetsCreated: Boolean = false,
    /** Retention of runs: runs a stage was cut from or built by always stay */
    @Column(columnDefinition = "boolean default true not null") var keepStageRuns: Boolean = true,
    /** Retention of runs: pinned runs always stay */
    @Column(columnDefinition = "boolean default true not null") var keepPinnedRuns: Boolean = true,
    @Id var id: Int = 1
) {
    companion object {
        const val DEFAULT_NOTE_REPOS = "OpenHD/OpenHD\nOpenHD/QOpenHD\nOpenHD/OpenHD-ImageBuilder"
    }
}

interface CiWorkflowRepository : JpaRepository<CiWorkflow, UUID> {
    fun findByRepoIgnoreCase(repo: String): List<CiWorkflow>
    fun findByRepoIgnoreCaseAndFile(repo: String, file: String): CiWorkflow?
}
interface CiRunRepository : JpaRepository<CiRun, UUID> {
    fun findByRunId(runId: Long): CiRun?
    fun findTop200ByOrderByCreatedAtDesc(): List<CiRun>
    fun findByReleaseIdOrderByCreatedAtDesc(releaseId: UUID): List<CiRun>
    fun findByWorkflowId(workflowId: UUID): List<CiRun>
}
interface BuildRequestRepository : JpaRepository<BuildRequest, UUID> {
    fun findByRunIdIsNullAndCreatedAtAfter(after: Instant): List<BuildRequest>
    fun findByWorkflowId(workflowId: UUID): List<BuildRequest>
    fun findFirstByRunId(runId: Long): BuildRequest?
    fun findFirstByReleaseIdAndCreatedAtGreaterThanEqualOrderByCreatedAtDesc(releaseId: UUID, since: Instant): BuildRequest?
}
interface ReleaseSettingsRepository : JpaRepository<ReleaseSettings, Int>

data class WorkflowInput(val name: String = "", val repo: String = "", val file: String = "", val defaultRef: String = "main",
                         val dispatchable: Boolean = false, val buildsImages: Boolean = false, val position: Int = 0)
data class WorkflowView(val id: UUID, val name: String, val repo: String, val file: String, val defaultRef: String,
                        val dispatchable: Boolean, val buildsImages: Boolean, val position: Int, val url: String,
                        val role: String = "WATCHED", val reason: String = "", val filled: List<String> = emptyList(), val watched: Boolean = true, val present: Boolean = true) {
    constructor(w: CiWorkflow, web: String) : this(w.id!!, w.name, w.repo, w.file, w.defaultRef, w.dispatchable, w.buildsImages, w.position,
        "$web/${w.repo}/actions/workflows/${w.file}", w.role, w.reason, w.filled.split(',').filter { it.isNotBlank() }, w.watched, w.present)
}
/** An input of workflow_dispatch; Igor fills version, channel, branch and igor_* itself where the workflow has them */
data class FormInput(val name: String, val description: String, val type: String, val required: Boolean, val default: String?,
                     val options: List<String>, val filledByIgor: Boolean)
data class Form(val inputs: List<FormInput>, val branches: List<String>, val defaultRef: String)
data class Dispatch(val ref: String = "", val inputs: Map<String, String> = emptyMap(), val releaseId: UUID? = null)
data class RunView(val id: UUID, val runId: Long, val workflowId: UUID, val workflow: String, val repo: String, val title: String,
                   val branch: String?, val sha: String?, val event: String?, val actor: String?, val status: String,
                   val conclusion: String?, val url: String, val createdAt: Instant, val updatedAt: Instant, val releaseId: UUID?, val attempt: Int)
data class RequestView(val id: UUID, val workflowId: UUID, val ref: String, val releaseId: UUID?, val requestedBy: String,
                       val createdAt: Instant, val runId: Long?)
data class JobView(val name: String, val status: String, val conclusion: String?, val url: String, val failedSteps: List<String>)
data class NotesDraft(val markdown: String, val since: Instant, val sources: List<String>, val problems: List<String>)
data class SettingsView(val noteRepos: String)

/** GitHub's REST API with the token of whoever asks */
@Service
class GithubApi(
    @Value("\${igor.github.api-url:https://api.github.com}") private val apiUrl: String,
    private val json: JsonMapper
) {
    private val http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NORMAL).build()

    class Failed(val status: Int, message: String) : RuntimeException(message)

    fun get(path: String, token: String?): JsonNode = call("GET", path, token, null)
    fun patch(path: String, token: String, body: Any): JsonNode = call("PATCH", path, token, json.writeValueAsString(body))
    fun post(path: String, token: String, body: Any): JsonNode? = call("POST", path, token, json.writeValueAsString(body))

    private val noRedirects = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build()

    /**
     * Bytes behind an API path that answers with a redirect to storage (artifact archives). The storage link is
     * signed: it is fetched without the token, which must not leave GitHub.
     */
    fun download(path: String, token: String, limit: Int): ByteArray {
        val first = noRedirects.send(HttpRequest.newBuilder(URI("$apiUrl$path")).timeout(Duration.ofSeconds(20))
            .header("Accept", "application/vnd.github+json").header("X-GitHub-Api-Version", "2022-11-28")
            .header("Authorization", "Bearer $token").GET().build(), HttpResponse.BodyHandlers.ofInputStream())
        val r = if (first.statusCode() in 300..399) {
            first.body().close()
            val to = first.headers().firstValue("Location").orElseThrow { Failed(502, "GitHub redirected without a location") }
            noRedirects.send(HttpRequest.newBuilder(URI(to)).timeout(Duration.ofSeconds(60)).GET().build(), HttpResponse.BodyHandlers.ofInputStream())
        } else first
        r.body().use { input ->
            if (r.statusCode() !in 200..299) throw Failed(r.statusCode(), "GitHub answered ${r.statusCode()} for the download")
            // The request timeout ends with the headers; a body that stops arriving must not hold the thread
            val reading = java.util.concurrent.CompletableFuture.supplyAsync { input.readNBytes(limit + 1) }
            val bytes = try { reading.get(60, java.util.concurrent.TimeUnit.SECONDS) }
                catch (e: java.util.concurrent.TimeoutException) { throw Failed(504, "The download took too long") }
                catch (e: java.util.concurrent.ExecutionException) { throw Failed(502, "The download broke off") }
            if (bytes.size > limit) throw Failed(413, "The download is larger than $limit bytes")
            return bytes
        }
    }

    private fun call(method: String, path: String, token: String?, body: String?): JsonNode {
        val request = HttpRequest.newBuilder(URI("$apiUrl$path")).timeout(Duration.ofSeconds(20))
            .header("Accept", "application/vnd.github+json").header("X-GitHub-Api-Version", "2022-11-28")
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody())
        token?.let { request.header("Authorization", "Bearer $it") }
        body?.let { request.header("Content-Type", "application/json") }
        val r = http.send(request.build(), HttpResponse.BodyHandlers.ofString())
        val node = runCatching { json.readTree(r.body().ifBlank { "{}" }) }.getOrNull() ?: json.readTree("{}")
        if (r.statusCode() !in 200..299) throw Failed(r.statusCode(), node.path("message").asString("GitHub answered ${r.statusCode()}"))
        return node
    }

    companion object {
        fun enc(s: String): String = URLEncoder.encode(s, UTF_8).replace("+", "%20")
    }
}

@Service
class CiService(
    private val workflows: CiWorkflowRepository,
    private val runs: CiRunRepository,
    private val requests: BuildRequestRepository,
    private val settings: ReleaseSettingsRepository,
    private val releases: ReleaseRepository,
    private val apps: AppRepository,
    private val accounts: GithubAccounts,
    private val github: GithubApi,
    private val app: org.openhdfpv.angularbackend.integrations.GithubApp,
    private val connected: org.openhdfpv.angularbackend.integrations.IntegrationRepoRepository,
    @Value("\${igor.github.web-url:https://github.com}") private val webUrl: String
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val polling = AtomicBoolean(false)
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun list(): List<CiWorkflow> = workflows.findAll().sortedWith(compareBy({ it.position }, { it.name }))
    fun view(w: CiWorkflow) = WorkflowView(w, webUrl)
    private fun workflow(id: UUID) = workflows.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND, "No such workflow") }

    @Transactional
    fun save(id: UUID?, input: WorkflowInput): CiWorkflow {
        if (!REPO.matches(input.repo)) fail(HttpStatus.BAD_REQUEST, "repo is owner/name")
        if (!FILE.matches(input.file)) fail(HttpStatus.BAD_REQUEST, "file is the name of a .yml file in .github/workflows")
        if (!REF.matches(input.defaultRef)) fail(HttpStatus.BAD_REQUEST, "defaultRef is not a branch name")
        if (input.name.isBlank() || input.name.length > 255) fail(HttpStatus.BAD_REQUEST, "name is required")
        val w = id?.let { workflow(it) } ?: CiWorkflow(input.repo, input.file, input.name)
        workflows.findAll().firstOrNull { it.id != w.id && it.repo.equals(input.repo, true) && it.file == input.file }
            ?.let { fail(HttpStatus.CONFLICT, "This workflow is already there") }
        w.apply {
            repo = input.repo; file = input.file; name = input.name.trim(); defaultRef = input.defaultRef
            dispatchable = input.dispatchable; buildsImages = input.buildsImages; position = input.position
        }
        return workflows.save(w)
    }

    @Transactional
    fun delete(id: UUID) {
        val w = workflow(id)
        runs.deleteAll(runs.findByWorkflowId(w.id!!))
        requests.deleteAll(requests.findByWorkflowId(w.id!!))
        workflows.delete(w)
    }

    /** The GitHub App's token; without the app, the token of the person, else of any admin: reading works with every member's token */
    private fun reader(user: String?): String? = app.token() ?: personal(user)
    /** A token that may read the organisation's workflow runs: the app's, else a GitHub sign-in (the person's first) */
    fun readToken(user: String?): String? = reader(user)
    private fun personal(user: String?): String? =
        (listOfNotNull(user) + accounts.withToken()).asSequence().mapNotNull { runCatching { accounts.token(it) }.getOrNull() }.firstOrNull()

    private fun <T> asking(what: () -> T): T = try { what() } catch (e: GithubApi.Failed) {
        fail(if (e.status == 404) HttpStatus.NOT_FOUND else HttpStatus.BAD_GATEWAY, "GitHub: ${e.message}")
    }

    /** The inputs the workflow asks for on this branch, and the branches of its repository */
    fun form(id: UUID, ref: String?, user: String): Form = asking {
        val w = workflow(id)
        val token = reader(user)
        val branch = ref?.takeIf { REF.matches(it) } ?: w.defaultRef
        val content = github.get("/repos/${w.repo}/contents/.github/workflows/${GithubApi.enc(w.file)}?ref=${GithubApi.enc(branch)}", token)
        val text = String(Base64.getMimeDecoder().decode(content.path("content").asString("")), UTF_8)
        val branches = github.get("/repos/${w.repo}/branches?per_page=100", token).toList().map { it.path("name").asString() }
        Form(inputsOf(text), branches.sortedWith(compareBy<String>({ it != w.defaultRef }, { it })), w.defaultRef)
    }

    @Transactional
    fun dispatch(id: UUID, d: Dispatch, user: String): RequestView {
        val w = workflow(id)
        if (!w.dispatchable) fail(HttpStatus.FORBIDDEN, "This workflow may not be started from Igor")
        if (!REF.matches(d.ref)) fail(HttpStatus.BAD_REQUEST, "ref is not a branch name")
        // The app starts it (Igor checked the person is an admin); without the app, the person's own GitHub sign-in
        val appToken = app.token()
        val token = appToken ?: accounts.token(user) ?: fail(HttpStatus.CONFLICT, "Sign in with GitHub to start builds: GitHub then shows who started it")
        val release = d.releaseId?.let { releases.findById(it).filter { r -> r.status != ReleaseStatus.DELETED }.orElse(null) ?: fail(HttpStatus.NOT_FOUND, "No such release") }
        if (release != null && release.channel == Channel.RELEASE && release.status != ReleaseStatus.DRAFT) fail(HttpStatus.CONFLICT, "${release.version} is released; plan a new version")
        val declared = asking {
            val content = github.get("/repos/${w.repo}/contents/.github/workflows/${GithubApi.enc(w.file)}?ref=${GithubApi.enc(d.ref)}", token)
            inputsOf(String(Base64.getMimeDecoder().decode(content.path("content").asString("")), UTF_8))
        }.associateBy { it.name }
        val request = requests.save(BuildRequest(w.id!!, d.ref, "{}", release?.id, user))
        // What Igor knows, for workflows that ask for it
        val known = mapOf(
            "version" to release?.version, "channel" to release?.channel?.name?.lowercase(),
            "igor_release" to release?.id?.toString(), "igor_request" to request.id.toString(), "branch" to d.ref,
            // A stage is built from the commit it was cut from
            "commit" to release?.takeIf { it.stage != null }?.commitId, "stage" to release?.stage?.name?.lowercase(),
            // The exact packages of the run a stage was cut from (image-manifest.json)
            "components" to release?.takeIf { it.stage != null }?.components
        )
        val inputs = linkedMapOf<String, String>()
        for ((name, value) in d.inputs) {
            val input = declared[name] ?: fail(HttpStatus.BAD_REQUEST, "The workflow has no input $name")
            // Igor's value wins where it has one; without a release, version and channel come from the caller
            if (input.filledByIgor && known[name] != null) continue
            if (input.options.isNotEmpty() && value !in input.options) fail(HttpStatus.BAD_REQUEST, "$name must be one of ${input.options.joinToString()}")
            if (value.length > 1000) fail(HttpStatus.BAD_REQUEST, "$name is too long")
            inputs[name] = value
        }
        for ((name, value) in known) if (name in declared && value != null) inputs[name] = value
        // A pinned stage built by a workflow that cannot take the pins would quietly get other packages
        if (known["components"] != null && "components" !in declared)
            fail(HttpStatus.CONFLICT, "${w.name} on ${d.ref} has no components input, so it cannot build ${release?.version} from the tested packages")
        declared.values.filter { it.required && it.name !in inputs && it.default == null }.firstOrNull()
            ?.let { fail(HttpStatus.BAD_REQUEST, "${it.name} is required") }
        request.inputs = inputs.entries.joinToString(",", "{", "}") { "\"${esc(it.key)}\":\"${esc(it.value)}\"" }
        val answer = try {
            github.post("/repos/${w.repo}/actions/workflows/${GithubApi.enc(w.file)}/dispatches", token,
                mapOf("ref" to d.ref, "inputs" to inputs, "return_run_details" to true))
        } catch (e: GithubApi.Failed) {
            requests.delete(request)
            fail(if (e.status == 403 || e.status == 404) HttpStatus.FORBIDDEN else HttpStatus.BAD_GATEWAY,
                if (e.status == 403 || e.status == 404) "GitHub refused (${e.message}). The GitHub app needs Actions: read and write on ${w.repo}, and you need write access there."
                else "GitHub: ${e.message}")
        }
        request.githubLogin = if (appToken != null) app.botLogin(runCatching { app.info()?.slug }.getOrNull())
            else runCatching { github.get("/user", token).path("login").asString() }.getOrNull()
        request.runId = answer?.path("workflow_run_id")?.asLong(0)?.takeIf { it > 0 }
        requests.save(request)
        log.info("{} started {} on {} ({})", user, w.name, d.ref, release?.version ?: "no release")
        return RequestView(request.id!!, w.id!!, request.ref, request.releaseId, user, request.createdAt, request.runId)
    }

    fun runs(releaseId: UUID?): List<RunView> {
        val byId = workflows.findAll().associateBy { it.id }
        return (releaseId?.let { runs.findByReleaseIdOrderByCreatedAtDesc(it) } ?: runs.findTop200ByOrderByCreatedAtDesc())
            .mapNotNull { r -> byId[r.workflowId]?.let { w -> runView(r, w) } }
    }

    fun requestsOf(releaseId: UUID): List<RequestView> = requests.findAll().filter { it.releaseId == releaseId }.sortedByDescending { it.createdAt }
        .map { RequestView(it.id!!, it.workflowId, it.ref, it.releaseId, it.requestedBy, it.createdAt, it.runId) }

    private fun runView(r: CiRun, w: CiWorkflow) = RunView(r.id!!, r.runId, w.id!!, w.name, w.repo, r.title, r.branch, r.sha, r.event, r.actor,
        r.status, r.conclusion, r.url, r.createdAt, r.updatedAt, r.releaseId, r.attempt)

    /** Jobs of a run, and which steps failed */
    fun jobs(id: UUID, user: String): List<JobView> = asking {
        val run = runs.findById(id).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        val w = workflow(run.workflowId)
        github.get("/repos/${w.repo}/actions/runs/${run.runId}/jobs?per_page=100", reader(user)).path("jobs").toList().map { j ->
            JobView(j.path("name").asString(), j.path("status").asString(), j.path("conclusion").asString(null), j.path("html_url").asString(""),
                j.path("steps").toList().filter { it.path("conclusion").asString("") == "failure" }.map { it.path("name").asString() })
        }
    }

    /** Asks GitHub for the newest runs of every workflow */
    @Volatile private var lastPoll: Instant = Instant.EPOCH

    /** Asks GitHub for the newest runs of every watched workflow; while webhooks arrive, only every ten minutes as a safety net */
    @Scheduled(fixedDelayString = "\${igor.ci.poll-ms:120000}", initialDelay = 30_000)
    fun scheduledPoll() {
        val hooked = app.lastWebhook().first?.isAfter(Instant.now() - Duration.ofMinutes(30)) == true
        if (hooked && lastPoll.isAfter(Instant.now() - Duration.ofMinutes(10))) return
        poll()
    }

    fun poll() {
        if (!polling.compareAndSet(false, true)) return
        try {
            lastPoll = Instant.now()
            val token = reader(null) ?: return
            for (w in list().filter { it.watched && it.present }) try { refresh(w, token) } catch (e: Exception) { log.info("CI runs of {}: {}", w.name, e.message) }
        } finally { polling.set(false) }
    }

    @Transactional
    fun refresh(w: CiWorkflow, token: String) {
        val found = github.get("/repos/${w.repo}/actions/workflows/${GithubApi.enc(w.file)}/runs?per_page=30", token).path("workflow_runs")
        record(w, found.toList())
    }

    /** Runs as GitHub describes them (list or webhook), matched to the build requests started from Igor; returns the runs that changed state */
    @Transactional
    fun record(w: CiWorkflow, found: List<JsonNode>): List<CiRun> {
        val changed = mutableListOf<CiRun>()
        val open = requests.findByRunIdIsNullAndCreatedAtAfter(Instant.now() - Duration.ofHours(6)).filter { it.workflowId == w.id }
        val claimed = mutableSetOf<UUID>()
        // Requests whose run names them: only that run may have them, never a guess by time
        val titles = found.map { it.path("display_title").asString(it.path("name").asString("")) }
        val named = open.filter { q -> titles.any { q.id.toString() in it } }.mapNotNull { it.id }.toSet()
        for (r in found) {
            val runId = r.path("id").asLong()
            val run = runs.findByRunId(runId) ?: CiRun(runId, w.id!!, "", status = "", url = "", createdAt = Instant.now(), updatedAt = Instant.now())
            val attempt = r.path("run_attempt").asInt(1)
            // A late webhook: the run is further than it says
            if (run.id != null && (attempt < run.attempt || (attempt == run.attempt && run.status == "completed" && r.path("status").asString("") != "completed"))) continue
            val before = run.status to run.conclusion
            run.title = r.path("display_title").asString(r.path("name").asString("")).take(255)
            run.branch = r.path("head_branch").asString(null)
            r.path("pull_requests").toList().firstOrNull()?.path("base")?.path("ref")?.asString(null)?.let { run.baseBranch = it }
            run.sha = r.path("head_sha").asString(null)
            run.event = r.path("event").asString(null)
            run.actor = r.path("triggering_actor").path("login").asString(r.path("actor").path("login").asString(null))
            run.status = r.path("status").asString("unknown")
            run.conclusion = r.path("conclusion").asString(null)
            run.url = r.path("html_url").asString("")
            run.attempt = attempt
            run.createdAt = runCatching { Instant.parse(r.path("created_at").asString()) }.getOrDefault(run.createdAt)
            run.updatedAt = runCatching { Instant.parse(r.path("updated_at").asString()) }.getOrDefault(run.updatedAt)
            if (run.requestId == null) {
                val request = open.firstOrNull { q -> q.id !in claimed && exactly(q, run, runId) }
                    ?: open.filter { q -> q.id !in claimed && q.id !in named && guessed(q, run) }.singleOrNull()
                    ?: requests.findAll().firstOrNull { it.runId == runId }
                if (request != null) {
                    claimed += request.id!!
                    run.requestId = request.id; run.releaseId = request.releaseId
                    if (request.runId == null) { request.runId = runId; requests.save(request) }
                }
            }
            if (before != (run.status to run.conclusion)) changed += run
            runs.save(run)
        }
        return changed
    }

    /** The run GitHub started for this request: its id, or the id in its title, or same person, branch and time */
    private fun exactly(q: BuildRequest, run: CiRun, runId: Long) = q.runId == runId || q.id.toString() in run.title
    /** Same person, branch and time; only taken when exactly one request fits */
    private fun guessed(q: BuildRequest, run: CiRun) =
        run.event == "workflow_dispatch" && run.branch == q.ref && run.createdAt >= q.createdAt - Duration.ofSeconds(10) &&
            run.createdAt <= q.createdAt + Duration.ofMinutes(5) && (q.githubLogin == null || q.githubLogin == run.actor)

    fun settings(): ReleaseSettings = settings.findById(1).orElseGet { ReleaseSettings() }

    @Transactional
    fun saveSettings(view: SettingsView): ReleaseSettings {
        val lines = view.noteRepos.lines().map { it.trim() }.filter { it.isNotEmpty() }
        lines.forEach { if (!NOTE_REPO.matches(it)) fail(HttpStatus.BAD_REQUEST, "$it is not owner/repo@branch") }
        if (lines.size > 20) fail(HttpStatus.BAD_REQUEST, "At most 20 repositories")
        return settings.save(settings().also { it.noteRepos = lines.joinToString("\n") })
    }

    /** What was merged since the last release, per repository, in Markdown; Igor's own problems are added by the page */
    fun notesDraft(releaseId: UUID, user: String): NotesDraft {
        val release = releases.findById(releaseId).orElseThrow { ResponseStatusException(HttpStatus.NOT_FOUND) }
        val previous = releases.findByProductAndChannelAndStatusOrderByPublishedAtDesc(release.product, Channel.RELEASE, ReleaseStatus.PUBLISHED)
            .firstOrNull { it.id != release.id && it.publishedAt != null && (release.publishedAt == null || it.publishedAt!! < release.publishedAt) }
        val since = previous?.publishedAt ?: (Instant.now() - Duration.ofDays(90))
        val token = reader(user)
        val day = LocalDate.ofInstant(since, ZoneOffset.UTC)
        val out = StringBuilder()
        val sources = mutableListOf<String>(); val problems = mutableListOf<String>()
        // An app has its own repository; OpenHD itself is made of the ones in the settings
        // Connected repositories marked for release texts, else the list of the old settings
        val chosen = connected.findAll().filter { it.connected && it.notes }.map { r -> r.fullName + (r.notesBranch?.takeIf { it.isNotBlank() }?.let { "@$it" } ?: "") }
        val repos = if (release.isApp) listOfNotNull(apps.findBySlug(release.product)?.repo?.takeIf { it.isNotBlank() }) else chosen.ifEmpty { settings().noteRepos.lines() }
        for (line in repos.filter { it.isNotBlank() }) {
            val repo = line.substringBefore('@')
            // owner/repo@branch keeps its branch; without one, the branch of the release
            val branch = if ('@' in line) line.substringAfter('@') else release.branch ?: "dev-release"
            try {
                val q = "repo:$repo is:pr is:merged base:$branch merged:>=$day"
                val found = github.get("/search/issues?q=${GithubApi.enc(q)}&per_page=100&sort=created&order=desc", token)
                val items = found.path("items").toList()
                sources += "$repo@$branch"
                if (items.isEmpty()) continue
                out.append("### ").append(repo.substringAfter('/')).append("\n\n")
                for (pr in items) out.append("- ").append(pr.path("title").asString().trim()).append(" (#").append(pr.path("number").asInt())
                    .append(", @").append(pr.path("user").path("login").asString()).append(")\n")
                val total = found.path("total_count").asInt(items.size)
                if (total > items.size) out.append("- … and ${total - items.size} more\n")
                out.append("\n")
            } catch (e: Exception) {
                problems += "$repo: ${e.message}"
            }
        }
        return NotesDraft(out.toString().trimEnd(), since, sources, problems)
    }

    companion object {
        val REPO = Regex("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
        val FILE = Regex("[A-Za-z0-9_.-]+\\.ya?ml")
        val REF = Regex("[A-Za-z0-9][A-Za-z0-9._/-]{0,199}")
        val NOTE_REPO = Regex("[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+(@[A-Za-z0-9][A-Za-z0-9._/-]{0,199})?")
        val IGOR_INPUTS = setOf("version", "channel", "igor_release", "igor_request", "branch", "commit", "stage", "components")
        /** Igor has these only for a stage; where a workflow insists on them, a person can fill them in */
        private val STAGE_INPUTS = setOf("commit", "stage")
        private fun esc(s: String) = s.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n")

        /** The workflow_dispatch inputs of a workflow file */
        fun inputsOf(yaml: String): List<FormInput> {
            val doc = Yaml(SafeConstructor(LoaderOptions())).load<Any?>(yaml) as? Map<*, *> ?: return emptyList()
            // YAML 1.1 reads a bare "on" as true
            val on = doc["on"] ?: doc[true]
            val dispatch = (on as? Map<*, *>)?.get("workflow_dispatch") as? Map<*, *> ?: return emptyList()
            val inputs = dispatch["inputs"] as? Map<*, *> ?: return emptyList()
            return inputs.map { (key, value) ->
                val v = value as? Map<*, *> ?: emptyMap<Any, Any>()
                val name = key.toString()
                FormInput(name, v["description"]?.toString() ?: "", v["type"]?.toString() ?: "string", v["required"] == true,
                    v["default"]?.toString(), (v["options"] as? List<*>)?.map { it.toString() } ?: emptyList(),
                    name in IGOR_INPUTS && !(name in STAGE_INPUTS && v["required"] == true && v["default"] == null))
            }
        }
    }
}

/** For admins, see SecurityConfig */
@RestController
class CiController(private val ci: CiService) {
    @GetMapping("/api/ci-workflows")
    fun workflows() = ci.list().map { ci.view(it) }

    @PostMapping("/api/ci-workflows")
    fun create(@RequestBody input: WorkflowInput) = ci.view(ci.save(null, input))

    @PutMapping("/api/ci-workflows/{id}")
    fun update(@PathVariable id: UUID, @RequestBody input: WorkflowInput) = ci.view(ci.save(id, input))

    @DeleteMapping("/api/ci-workflows/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    fun delete(@PathVariable id: UUID) = ci.delete(id)

    @GetMapping("/api/ci-workflows/{id}/form")
    fun form(@PathVariable id: UUID, @RequestParam(required = false) ref: String?, user: Principal) = ci.form(id, ref, user.name)

    @PostMapping("/api/ci-workflows/{id}/dispatch")
    fun dispatch(@PathVariable id: UUID, @RequestBody d: Dispatch, user: Principal) = ci.dispatch(id, d, user.name)

    @GetMapping("/api/ci-runs")
    fun runs(@RequestParam(required = false) release: UUID?) = ci.runs(release)

    @GetMapping("/api/ci-runs/requests")
    fun requests(@RequestParam release: UUID) = ci.requestsOf(release)

    @GetMapping("/api/ci-runs/{id}/jobs")
    fun jobs(@PathVariable id: UUID, user: Principal) = ci.jobs(id, user.name)

    /** Now instead of in two minutes */
    @PostMapping("/api/ci-runs/refresh")
    @ResponseStatus(HttpStatus.ACCEPTED)
    fun refresh() = Thread.ofVirtual().start { ci.poll() }.let { }

    @GetMapping("/api/release-settings")
    fun settings() = SettingsView(ci.settings().noteRepos)

    @PutMapping("/api/release-settings")
    fun saveSettings(@RequestBody view: SettingsView) = SettingsView(ci.saveSettings(view).noteRepos)

    @GetMapping("/api/releases/{id}/notes-draft")
    fun notes(@PathVariable id: UUID, user: Principal) = ci.notesDraft(id, user.name)
}
