package org.openhdfpv.angularbackend.integrations

import jakarta.persistence.*
import org.openhdfpv.angularbackend.ci.CiService
import org.openhdfpv.angularbackend.ci.CiWorkflow
import org.openhdfpv.angularbackend.ci.CiWorkflowRepository
import org.openhdfpv.angularbackend.ci.GithubApi
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.openhdfpv.angularbackend.ci.ReleaseSettings
import org.openhdfpv.angularbackend.release.AppRepository
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.IMAGES
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.http.HttpStatus
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.web.server.ResponseStatusException
import org.yaml.snakeyaml.LoaderOptions
import org.yaml.snakeyaml.Yaml
import org.yaml.snakeyaml.constructor.SafeConstructor
import java.time.Duration
import java.time.Instant
import java.util.Base64
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.text.Charsets.UTF_8

/** A repository the GitHub App can see. Connected ones are read: workflows, runs, and they may publish into Igor. */
@Entity
@Table(name = "integration_repo")
class IntegrationRepo(
    /** owner/name as GitHub has it now */
    @Column(nullable = false, unique = true) var fullName: String,
    /** Stays when the repository is renamed; the OIDC token names it too */
    var githubId: Long? = null,
    @Column(columnDefinition = "text") var description: String = "",
    @Column(nullable = false) var defaultBranch: String = "main",
    var private: Boolean = false,
    var archived: Boolean = false,
    /** Still in the app's installation */
    var available: Boolean = true,
    var connected: Boolean = false,
    /** What it delivers: "openhd" for images, the slug of an app, or null: only watched */
    var product: String? = null,
    /** Its merged pull requests appear in suggested release texts */
    var notes: Boolean = false,
    var notesBranch: String? = null,
    /** A workflow still sends IGOR_TOKEN */
    var usesToken: Boolean = false,
    var scannedAt: Instant? = null,
    @Column(columnDefinition = "text") var scanProblem: String? = null,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

/** Which branches of a repository may publish into which channels. Release is never among them: it is promoted in Igor. */
@Entity
@Table(name = "publish_rule")
class PublishRule(
    @Column(nullable = false) var repoId: UUID,
    /** A branch or a pattern: * within a part, ** across; tags as tags/v* */
    @Column(nullable = false) var branch: String,
    /** NIGHTLY,TESTING */
    @Column(nullable = false) var channels: String,
    @Column(nullable = false) var position: Int = 0,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) {
    fun channelSet(): Set<Channel> = channels.split(',').filter { it.isNotBlank() }.map { Channel.valueOf(it) }.toSet()
}

/** Something that happened: a run, an upload, a refusal. Newest first on the page. */
@Entity
@Table(name = "integration_event", indexes = [Index(columnList = "at")])
class IntegrationEvent(
    @Column(nullable = false) var at: Instant = Instant.now(),
    @Column(nullable = false) var repo: String,
    /** run-started, run-ok, run-failed, published, rejected, connected, replaced, uploaded */
    @Column(nullable = false) var kind: String,
    var title: String? = null,
    var workflow: String? = null,
    var branch: String? = null,
    var version: String? = null,
    var channel: String? = null,
    /** oidc or token */
    var how: String? = null,
    var files: Int? = null,
    @Column(columnDefinition = "text") var detail: String? = null,
    var link: String? = null,
    var releaseId: UUID? = null,
    var actor: String? = null,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface IntegrationRepoRepository : JpaRepository<IntegrationRepo, UUID> {
    fun findByFullNameIgnoreCase(fullName: String): IntegrationRepo?
    fun findByGithubId(githubId: Long): IntegrationRepo?
}
interface PublishRuleRepository : JpaRepository<PublishRule, UUID> {
    fun findByRepoIdOrderByPosition(repoId: UUID): List<PublishRule>
    fun deleteByRepoId(repoId: UUID)
}
interface IntegrationEventRepository : JpaRepository<IntegrationEvent, UUID> {
    fun findTop100ByOrderByAtDesc(): List<IntegrationEvent>
    fun findTop30ByRepoIgnoreCaseAndKindInOrderByAtDesc(repo: String, kinds: Collection<String>): List<IntegrationEvent>
    fun deleteByAtBefore(at: Instant)
}

data class RuleView(val branch: String = "", val channels: Set<Channel> = emptySet())
data class RepoInput(val connected: Boolean? = null, val product: String? = null, val clearProduct: Boolean = false, val notes: Boolean? = null, val notesBranch: String? = null)
data class WorkflowSwitch(val watched: Boolean? = null, val startable: Boolean? = null)
data class EventView(val id: UUID, val at: Instant, val repo: String, val kind: String, val title: String?, val workflow: String?, val branch: String?,
                     val version: String?, val channel: String?, val how: String?, val files: Int?, val detail: String?, val link: String?, val releaseId: UUID?, val actor: String?) {
    constructor(e: IntegrationEvent) : this(e.id!!, e.at, e.repo, e.kind, e.title, e.workflow, e.branch, e.version, e.channel, e.how, e.files, e.detail, e.link, e.releaseId, e.actor)
}
data class RepoView(val id: UUID, val fullName: String, val owner: String, val name: String, val description: String, val defaultBranch: String,
                    val private: Boolean, val archived: Boolean, val available: Boolean, val connected: Boolean, val product: String?, val notes: Boolean,
                    val notesBranch: String?, val usesToken: Boolean, val scannedAt: Instant?, val scanProblem: String?, val workflows: Int, val startable: Int, val rules: List<RuleView>,
                    val hint: String?)
data class AppStatus(
    val configured: Boolean, val appId: String, val keyStored: Boolean, val secretStored: Boolean, val org: String,
    val slug: String?, val appUrl: String?, val installed: Boolean, val installationUrl: String?, val allRepos: Boolean?,
    val permissions: Map<String, String>, val events: List<String>, val lastWebhookAt: Instant?, val lastWebhookEvent: String?,
    val webhookUrl: String, val problem: String?, val oidcAudience: String,
)

/** What a workflow file says about itself */
data class Recognised(val role: String, val reason: String, val filled: List<String>, val scheduleOnly: Boolean, val usesToken: Boolean)

@Service
class IntegrationService(
    private val repos: IntegrationRepoRepository,
    private val rules: PublishRuleRepository,
    private val events: IntegrationEventRepository,
    private val workflows: CiWorkflowRepository,
    private val settings: ReleaseSettingsRepository,
    private val apps: AppRepository,
    private val app: GithubApp,
    private val github: GithubApi,
    private val ci: CiService,
    @Value("\${igor.public-url:}") private val publicUrl: String,
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private val syncing = AtomicBoolean(false)
    private fun fail(status: HttpStatus, message: String): Nothing = throw ResponseStatusException(status, message)

    fun repo(fullName: String) = repos.findByFullNameIgnoreCase(fullName) ?: fail(HttpStatus.NOT_FOUND, "No such repository")
    fun rulesOf(r: IntegrationRepo) = rules.findByRepoIdOrderByPosition(r.id!!)

    // No default value: Spring's proxy would call the default with its own empty fields
    fun view(r: IntegrationRepo) = view(r, workflows.findByRepoIgnoreCase(r.fullName).filter { it.present })
    fun view(r: IntegrationRepo, own: List<CiWorkflow>) = RepoView(
        r.id!!, r.fullName, r.fullName.substringBefore('/'), r.fullName.substringAfter('/'), r.description, r.defaultBranch, r.private, r.archived,
        r.available, r.connected, r.product, r.notes, r.notesBranch, r.usesToken, r.scannedAt, r.scanProblem, own.size, own.count { it.dispatchable },
        rulesOf(r).map { RuleView(it.branch, it.channelSet()) }, hint(r))

    /** Something worth telling about a repository that is not connected, or connected but unused */
    private fun hint(r: IntegrationRepo): String? = when {
        !r.connected && workflows.findByRepoIgnoreCase(r.fullName).any { it.role != "WATCHED" } -> "publishes"
        !r.connected && apps.findAll().any { it.repo.equals(r.fullName, true) } -> "app"
        else -> null
    }

    fun list(): List<RepoView> {
        val byRepo = workflows.findAll().filter { it.present }.groupBy { it.repo.lowercase() }
        return repos.findAll().filter { it.available || it.connected }
            .sortedWith(compareBy({ !it.connected }, { it.archived }, { it.fullName.lowercase() })).map { view(it, byRepo[it.fullName.lowercase()] ?: emptyList()) }
    }

    fun status(): AppStatus {
        val (at, event) = app.lastWebhook()
        // Without IGOR_PUBLIC_URL: the address this page was opened with
        val base = publicUrl.trimEnd('/').ifBlank {
            runCatching { org.springframework.web.servlet.support.ServletUriComponentsBuilder.fromCurrentContextPath().build().toUriString() }.getOrDefault("")
        }
        var problem: String? = null
        val info = if (app.configured) runCatching { app.info() }.onFailure { problem = "GitHub: ${it.message}" }.getOrNull() else null
        val inst = if (info != null) runCatching { app.installation() }.onFailure { problem = "GitHub: ${it.message}" }.getOrNull() else null
        if (info != null && inst == null && problem == null) problem = "The app is not installed on ${app.org}"
        if (problem == null && publicUrl.isBlank()) problem = "IGOR_PUBLIC_URL is not set: workflows can only publish with a CI token"
        return AppStatus(app.configured, app.appId, app.keyStored(), app.secretStored(), app.org, info?.slug, info?.url, inst != null, inst?.url,
            inst?.allRepos, inst?.permissions ?: info?.permissions ?: emptyMap(), inst?.events ?: info?.events ?: emptyList(), at, event,
            "$base/api/github/webhook", problem, audience())
    }

    /** What workflows ask for when they request an OIDC token: Igor's own address */
    fun audience() = publicUrl.trimEnd('/').ifBlank { "igor" }

    /** All repositories of the installation; repositories GitHub no longer shows stay, marked unavailable */
    fun sync(): Int {
        if (!syncing.compareAndSet(false, true)) return 0
        try {
            val token = app.token() ?: return 0
            val seen = mutableListOf<tools.jackson.databind.JsonNode>()
            var page = 1
            while (page <= 20) {
                val list = github.get("/installation/repositories?per_page=100&page=$page", token).path("repositories").toList()
                seen += list; if (list.size < 100) break; page++
            }
            return save(seen)
        } finally { syncing.set(false) }
    }

    @Transactional
    fun save(found: List<tools.jackson.databind.JsonNode>): Int {
        val ids = mutableSetOf<UUID>()
        for (g in found) ids += upsert(g).id!!
        repos.findAll().filter { it.id !in ids && it.available }.forEach { it.available = false; repos.save(it) }
        adopt()
        return found.size
    }

    @Transactional
    fun upsert(g: tools.jackson.databind.JsonNode): IntegrationRepo {
        val id = g.path("id").asLong(0).takeIf { it > 0 }
        val full = g.path("full_name").asString()
        val r = id?.let { repos.findByGithubId(it) } ?: repos.findByFullNameIgnoreCase(full) ?: IntegrationRepo(full)
        if (id != null && r.githubId != null && r.githubId != id && r.connected) {
            // Another repository took over the name: what the old one was allowed counts only once the team connects it again
            disconnect(r)
            event(full, "replaced")
        }
        if (r.id != null && !r.fullName.equals(full, true)) {
            // Renamed on GitHub: its workflows follow
            workflows.findByRepoIgnoreCase(r.fullName).forEach { it.repo = full; workflows.save(it) }
        }
        r.fullName = full; r.githubId = id ?: r.githubId
        r.description = g.path("description").asString("") ?: ""
        r.defaultBranch = g.path("default_branch").asString(r.defaultBranch)
        r.private = g.path("private").asBoolean(false); r.archived = g.path("archived").asBoolean(false); r.available = true
        return repos.save(r)
    }

    @Transactional
    fun removed(fullNames: List<String>) = fullNames.forEach { n -> repos.findByFullNameIgnoreCase(n)?.let { it.available = false; repos.save(it) } }

    /** Once: repositories of watched workflows and of release texts become connected, so nothing that worked before stops */
    @Transactional
    fun adopt() {
        val s = settings.findById(1).orElseGet { ReleaseSettings() }
        if (s.reposAdopted) return
        val byWorkflow = workflows.findAll().map { it.repo }.toSet()
        val byNotes = s.noteRepos.lines().map { it.trim() }.filter { it.isNotBlank() }
        for (r in repos.findAll()) {
            val inWorkflows = byWorkflow.any { it.equals(r.fullName, true) }
            val note = byNotes.firstOrNull { it.substringBefore('@').equals(r.fullName, true) }
            if (!inWorkflows && note == null) continue
            r.connected = true
            if (note != null) { r.notes = true; r.notesBranch = note.substringAfter('@', "").ifBlank { null } }
            if (workflows.findByRepoIgnoreCase(r.fullName).any { it.buildsImages }) r.product = IMAGES
            apps.findAll().firstOrNull { it.repo.equals(r.fullName, true) }?.let { if (r.product == null) r.product = it.slug }
            repos.save(r)
            if (r.product != null && rulesOf(r).isEmpty()) rules.save(PublishRule(r.id!!, r.defaultBranch, "NIGHTLY"))
        }
        s.reposAdopted = true; settings.save(s)
    }

    /** Reads the workflows of a connected repository from GitHub */
    fun scan(fullName: String) {
        val r = repo(fullName)
        val token = app.token() ?: fail(HttpStatus.CONFLICT, "The GitHub App is not set up yet")
        try {
            val listed = github.get("/repos/${r.fullName}/actions/workflows?per_page=100", token).path("workflows").toList()
                .filter { it.path("path").asString("").startsWith(".github/workflows/") }
            val files = listed.map { w ->
                val path = w.path("path").asString()
                val text = runCatching {
                    String(Base64.getMimeDecoder().decode(github.get("/repos/${r.fullName}/contents/${path.split('/').joinToString("/") { GithubApi.enc(it) }}?ref=${GithubApi.enc(r.defaultBranch)}", token)
                        .path("content").asString("")), UTF_8)
                }.getOrElse {
                    // Not on the default branch: nothing to read. Anything else says nothing about the workflow
                    if (it is GithubApi.Failed && it.status == 404) "" else null
                }
                Triple(path.substringAfterLast('/'), w.path("name").asString(path.substringAfterLast('/')), text)
            }
            val unread = files.filter { it.third == null }.map { it.first }
            saveScan(r.id!!, files, if (unread.isEmpty()) null else "GitHub: could not read ${unread.joinToString(", ")}")
        } catch (e: GithubApi.Failed) {
            saveScan(r.id!!, null, "GitHub: ${e.message}")
            fail(HttpStatus.BAD_GATEWAY, "GitHub: ${e.message}")
        }
    }

    @Transactional
    fun saveScan(id: UUID, files: List<Triple<String, String, String?>>?, problem: String?) {
        val r = repos.findById(id).orElseThrow()
        r.scanProblem = problem
        if (files == null) { repos.save(r); return }
        val known = workflows.findByRepoIgnoreCase(r.fullName).associateBy { it.file }
        var position = (workflows.findAll().maxOfOrNull { it.position } ?: 0) + 10
        // With a file unread, a token seen before may still be in it
        var token = r.usesToken && files.any { it.third == null }
        for ((file, name, text) in files) {
            // Unread: what was known of it stays, a new one waits for the next scan
            if (text == null) { known[file]?.let { it.present = true; workflows.save(it) }; continue }
            val seen = recognise(text)
            token = token || seen.usesToken
            val w = known[file] ?: CiWorkflow(r.fullName, file, name.take(255), r.defaultBranch, position = position.also { position += 10 }).apply {
                // First sight: start what builds, show what runs on its own, keep schedules quiet
                dispatchable = seen.role != "WATCHED" && "workflow_dispatch" in text
                watched = !seen.scheduleOnly
            }
            w.name = name.take(255); w.role = seen.role; w.reason = seen.reason; w.filled = seen.filled.joinToString(","); w.present = true
            w.buildsImages = w.role == "BUILDS" && r.product == IMAGES
            workflows.save(w)
        }
        known.values.filter { k -> files.none { it.first == k.file } }.forEach { it.present = false; workflows.save(it) }
        r.usesToken = token; r.scannedAt = Instant.now()
        repos.save(r)
    }

    private fun disconnect(r: IntegrationRepo) {
        r.connected = false
        workflows.findByRepoIgnoreCase(r.fullName).forEach { it.dispatchable = false; it.buildsImages = false; workflows.save(it) }
    }

    @Transactional
    fun update(fullName: String, input: RepoInput): RepoView {
        val r = repo(fullName)
        input.connected?.let { on ->
            if (on && !r.connected) event(r.fullName, "connected")
            r.connected = on
            if (!on) disconnect(r)
        }
        if (input.clearProduct) r.product = null
        input.product?.takeIf { it.isNotBlank() }?.let { p ->
            if (p != IMAGES && apps.findBySlug(p) == null) fail(HttpStatus.BAD_REQUEST, "No app $p")
            r.product = p
            if (rulesOf(r).isEmpty()) rules.save(PublishRule(r.id!!, r.defaultBranch, "NIGHTLY"))
        }
        workflows.findByRepoIgnoreCase(r.fullName).forEach { it.buildsImages = r.connected && it.role == "BUILDS" && r.product == IMAGES; workflows.save(it) }
        input.notes?.let { r.notes = it }
        input.notesBranch?.let { b ->
            if (b.isNotBlank() && !CiService.REF.matches(b.trim())) fail(HttpStatus.BAD_REQUEST, "Not a branch name")
            r.notesBranch = b.trim().ifBlank { null }
        }
        return view(repos.save(r))
    }

    @Transactional
    fun switchWorkflow(fullName: String, file: String, s: WorkflowSwitch) {
        val r = repo(fullName)
        val w = workflows.findByRepoIgnoreCaseAndFile(r.fullName, file) ?: fail(HttpStatus.NOT_FOUND, "No such workflow")
        s.watched?.let { w.watched = it }
        s.startable?.let { if (it && w.role == "WATCHED") fail(HttpStatus.BAD_REQUEST, "This workflow neither builds nor publishes"); w.dispatchable = it }
        workflows.save(w)
    }

    @Transactional
    fun setRules(fullName: String, list: List<RuleView>): RepoView {
        val r = repo(fullName)
        if (list.size > 30) fail(HttpStatus.BAD_REQUEST, "At most 30 rules")
        list.forEach {
            if (!PATTERN.matches(it.branch)) fail(HttpStatus.BAD_REQUEST, "${it.branch} is not a branch or pattern")
            if (Channel.RELEASE in it.channels) fail(HttpStatus.BAD_REQUEST, "A release is promoted in Igor, never uploaded directly")
        }
        if (list.map { it.branch }.toSet().size != list.size) fail(HttpStatus.BAD_REQUEST, "Each branch once")
        rules.deleteByRepoId(r.id!!); rules.flush()
        list.forEachIndexed { i, x -> rules.save(PublishRule(r.id!!, x.branch, x.channels.sorted().joinToString(","), i)) }
        return view(r)
    }

    /** The channels a branch of a repository may publish into, and the rule that says so */
    fun allowed(r: IntegrationRepo, ref: String): Pair<Set<Channel>, String?> {
        val name = refName(ref)
        // A branch may be called tags/v1 too, but rules for tags/ are for tags
        val rule = rulesOf(r).firstOrNull { (isTag(ref) || !it.branch.startsWith("tags/")) && glob(it.branch).matches(name) } ?: return emptySet<Channel>() to null
        return rule.channelSet() to rule.branch
    }

    fun event(repo: String, kind: String) = event(repo, kind) {}
    fun event(repo: String, kind: String, f: IntegrationEvent.() -> Unit) {
        events.save(IntegrationEvent(repo = repo, kind = kind).apply(f))
    }

    fun activity(): List<EventView> = events.findTop100ByOrderByAtDesc().map { EventView(it) }
    fun uploads(fullName: String) = events.findTop30ByRepoIgnoreCaseAndKindInOrderByAtDesc(fullName, listOf("published", "uploaded", "rejected")).map { EventView(it) }
    fun workflowsOf(fullName: String) = workflows.findByRepoIgnoreCase(fullName).filter { it.present }.sortedWith(compareBy({ it.position }, { it.name })).map { ci.view(it) }

    @Transactional
    @Scheduled(cron = "0 17 4 * * *")
    fun forgetOld() = events.deleteByAtBefore(Instant.now() - Duration.ofDays(90))

    /** Every half hour, in case a webhook was lost: repositories, and workflows of connected ones */
    @Scheduled(fixedDelayString = "\${igor.integrations.sync-ms:1800000}", initialDelay = 60_000)
    fun background() {
        if (!app.configured) return
        try {
            sync()
            for (r in repos.findAll().filter { it.connected && it.available }) runCatching { scan(r.fullName) }.onFailure { log.info("Scan {}: {}", r.fullName, it.message) }
        } catch (e: Exception) { log.info("Integrations: {}", e.message) }
    }

    companion object {
        val PATTERN = Regex("[A-Za-z0-9*][A-Za-z0-9._/*-]{0,199}")
        val IGOR_INPUTS = setOf("version", "channel", "igor_request", "igor_release")
        private val USES_IGOR = listOf("OpenHD/Igor/ci", "igor-publish", "publish_igor", "IGOR_URL", "IGOR_TOKEN", "/api/ci/releases")

        fun isTag(ref: String) = ref.startsWith("refs/tags/")
        fun refName(ref: String) = when {
            ref.startsWith("refs/heads/") -> ref.removePrefix("refs/heads/")
            ref.startsWith("refs/tags/") -> "tags/" + ref.removePrefix("refs/tags/")
            else -> ref
        }

        /** * stays within a part of the name, ** crosses slashes */
        fun glob(pattern: String): Regex = Regex(buildString {
            var i = 0
            while (i < pattern.length) {
                val c = pattern[i]
                when {
                    pattern.startsWith("**", i) -> { append(".*"); i += 2; continue }
                    c == '*' -> append("[^/]*")
                    else -> append(Regex.escape(c.toString()))
                }
                i++
            }
        })

        /** Builds releases (starts with version or channel), publishes into Igor, or is only watched */
        fun recognise(text: String): Recognised {
            val doc = runCatching { Yaml(SafeConstructor(LoaderOptions())).load<Any?>(text) as? Map<*, *> }.getOrNull()
            val on = doc?.let { it["on"] ?: it[true] }
            val triggers: Set<String> = when (on) { is Map<*, *> -> on.keys.map { it.toString() }.toSet(); is List<*> -> on.map { it.toString() }.toSet(); is String -> setOf(on); else -> emptySet() }
            val inputs = CiService.inputsOf(text).map { it.name }
            val igorInputs = inputs.filter { it in IGOR_INPUTS }
            val igor = USES_IGOR.filter { it in text }
            val reasons = mutableListOf<String>()
            if (igorInputs.isNotEmpty()) reasons += "workflow_dispatch: " + igorInputs.joinToString(", ")
            if (igor.isNotEmpty()) reasons += igor.first().let { if (it == "IGOR_TOKEN") "sends IGOR_TOKEN" else "uses $it" }
            val role = when {
                igorInputs.isNotEmpty() && "workflow_dispatch" in triggers -> "BUILDS"
                igor.isNotEmpty() -> "PUBLISHES"
                else -> "WATCHED"
            }
            if (role == "WATCHED") reasons += if (triggers.isEmpty()) "no triggers found" else "on " + triggers.sorted().joinToString(", ")
            return Recognised(role, reasons.joinToString(" · "), igorInputs + inputs.filter { it == "branch" }, triggers.isNotEmpty() && triggers.all { it == "schedule" || it == "workflow_dispatch" } && "schedule" in triggers,
                "IGOR_TOKEN" in text)
        }
    }
}
