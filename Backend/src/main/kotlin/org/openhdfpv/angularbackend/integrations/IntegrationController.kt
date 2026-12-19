package org.openhdfpv.angularbackend.integrations

import org.openhdfpv.angularbackend.ci.BuildRequestRepository
import org.openhdfpv.angularbackend.ci.CiService
import org.openhdfpv.angularbackend.ci.CiWorkflowRepository
import org.slf4j.LoggerFactory
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.*
import org.springframework.web.server.ResponseStatusException
import tools.jackson.databind.JsonNode
import tools.jackson.databind.json.JsonMapper
import java.security.MessageDigest
import java.util.HexFormat
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

data class RepoDetail(val repo: RepoView, val workflows: List<org.openhdfpv.angularbackend.ci.WorkflowView>, val uploads: List<EventView>)
data class Overview(val app: AppStatus, val repos: List<RepoView>)

/** For admins (the app itself: owners), see SecurityConfig */
@RestController
@RequestMapping("/api/integrations")
class IntegrationController(private val s: IntegrationService, private val app: GithubApp) {
    private val log = LoggerFactory.getLogger(javaClass)

    @GetMapping
    fun overview() = Overview(s.status(), s.list())

    @GetMapping("/activity")
    fun activity() = s.activity()

    /** Ask GitHub now: repositories, then the workflows of connected ones */
    @PostMapping("/sync")
    fun sync(): Overview {
        if (!app.configured) throw ResponseStatusException(HttpStatus.CONFLICT, "The GitHub App is not set up yet")
        try { s.sync() } catch (e: org.openhdfpv.angularbackend.ci.GithubApi.Failed) { throw ResponseStatusException(HttpStatus.BAD_GATEWAY, "GitHub: ${e.message}") }
        Thread.ofVirtual().start { s.list().filter { it.connected && it.available }.forEach { r -> runCatching { s.scan(r.fullName) } } }
        return overview()
    }

    @PutMapping("/app")
    fun saveApp(@RequestBody input: GithubAppInput): Overview {
        app.save(input)
        runCatching { s.sync() }.onFailure { log.info("Sync after saving the app: {}", it.message) }
        return overview()
    }

    /** Address and a new secret for GitHub's webhooks, set on both sides */
    @PostMapping("/app/webhook")
    fun webhook(): Overview {
        app.setUpWebhook(s.status().webhookUrl)
        return overview()
    }

    @GetMapping("/repos/{owner}/{name}")
    fun repo(@PathVariable owner: String, @PathVariable name: String): RepoDetail {
        val r = s.repo("$owner/$name")
        return RepoDetail(s.view(r), s.workflowsOf(r.fullName), s.uploads(r.fullName))
    }

    @PutMapping("/repos/{owner}/{name}")
    fun update(@PathVariable owner: String, @PathVariable name: String, @RequestBody input: RepoInput): RepoDetail {
        val before = s.repo("$owner/$name").connected
        val v = s.update("$owner/$name", input)
        // Connecting reads the workflows at once; a problem is shown on the page, the connection stays
        if (v.connected && !before) runCatching { s.scan(v.fullName) }
        if (input.product != null || input.clearProduct) runCatching { s.scan(v.fullName) }
        return repo(owner, name)
    }

    @PostMapping("/repos/{owner}/{name}/scan")
    fun scan(@PathVariable owner: String, @PathVariable name: String): RepoDetail { s.scan("$owner/$name"); return repo(owner, name) }

    @PutMapping("/repos/{owner}/{name}/workflows/{file}")
    fun workflow(@PathVariable owner: String, @PathVariable name: String, @PathVariable file: String, @RequestBody x: WorkflowSwitch): RepoDetail {
        s.switchWorkflow("$owner/$name", file, x); return repo(owner, name)
    }

    @PutMapping("/repos/{owner}/{name}/rules")
    fun rules(@PathVariable owner: String, @PathVariable name: String, @RequestBody list: List<RuleView>): RepoDetail {
        s.setRules("$owner/$name", list); return repo(owner, name)
    }
}

/** GitHub tells Igor what happened; signed with the webhook secret. Open to everyone, see SecurityConfig. */
@RestController
class GithubWebhook(
    private val app: GithubApp,
    private val s: IntegrationService,
    private val ci: CiService,
    private val workflows: CiWorkflowRepository,
    private val requests: BuildRequestRepository,
    private val repos: IntegrationRepoRepository,
    private val json: JsonMapper,
) {
    private val log = LoggerFactory.getLogger(javaClass)

    @PostMapping("/api/github/webhook")
    fun hook(@RequestHeader("X-GitHub-Event", required = false) event: String?, @RequestHeader("X-Hub-Signature-256", required = false) signature: String?,
             @RequestBody body: ByteArray): ResponseEntity<String> {
        val secret = app.webhookSecret()
        if (secret.isBlank()) return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body("Webhook secret not set in Igor")
        if (signature == null || !valid(secret, body, signature)) return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body("Bad signature")
        val kind = event ?: "unknown"
        app.webhookArrived(kind)
        val p = json.readTree(body)
        try { handle(kind, p) } catch (e: Exception) { log.warn("Webhook {}: {}", kind, e.message) }
        return ResponseEntity.accepted().body("ok")
    }

    private fun later(what: () -> Unit) { Thread.ofVirtual().start { runCatching(what).onFailure { log.info("Webhook follow-up: {}", it.message) } } }

    private fun handle(kind: String, p: JsonNode) {
        val action = p.path("action").asString("")
        when (kind) {
            "installation", "installation_repositories" -> {
                app.forget()
                if (kind == "installation_repositories") s.removed(p.path("repositories_removed").toList().map { it.path("full_name").asString() })
                later { s.sync() }
            }
            "repository" -> if (action == "deleted") s.removed(listOf(p.path("repository").path("full_name").asString())) else s.upsert(p.path("repository"))
            "push" -> {
                val r = repos.findByFullNameIgnoreCase(p.path("repository").path("full_name").asString()) ?: return
                val touched = p.path("commits").toList().any { c -> listOf("added", "modified", "removed").any { k -> c.path(k).toList().any { it.asString().startsWith(".github/workflows/") } } }
                if (r.connected && touched && p.path("ref").asString() == "refs/heads/${r.defaultBranch}") later { s.scan(r.fullName) }
            }
            "workflow_run" -> run(action, p)
        }
    }

    private fun run(action: String, p: JsonNode) {
        val full = p.path("repository").path("full_name").asString()
        val r = repos.findByFullNameIgnoreCase(full)?.takeIf { it.connected } ?: return
        val node = p.path("workflow_run")
        val file = node.path("path").asString("").substringAfterLast('/')
        val w = workflows.findByRepoIgnoreCaseAndFile(r.fullName, file)
        if (w == null) { later { s.scan(r.fullName) }; return }
        if (!w.watched || !w.present) return
        val changed = ci.record(w, listOf(node))
        for (run in changed) {
            val request = run.requestId?.let { requests.findById(it).orElse(null) }
            val important = w.role != "WATCHED" || run.branch == r.defaultBranch || request != null
            val kind = when {
                run.status == "completed" && run.conclusion == "success" && w.role != "WATCHED" -> "run-ok"
                run.status == "completed" && run.conclusion in setOf("failure", "timed_out", "startup_failure") && important -> "run-failed"
                action == "requested" && request != null -> "run-started"
                else -> null
            } ?: continue
            s.event(r.fullName, kind) {
                title = run.title; workflow = w.name; branch = run.branch; link = run.url; releaseId = run.releaseId
                actor = request?.requestedBy ?: run.actor
            }
        }
    }

    companion object {
        fun sign(secret: String, body: ByteArray): String =
            "sha256=" + HexFormat.of().formatHex(Mac.getInstance("HmacSHA256").apply { init(SecretKeySpec(secret.toByteArray(), "HmacSHA256")) }.doFinal(body))
        fun valid(secret: String, body: ByteArray, signature: String) = MessageDigest.isEqual(sign(secret, body).toByteArray(), signature.toByteArray())
    }
}
