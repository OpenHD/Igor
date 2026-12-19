package org.openhdfpv.angularbackend.release

import org.openhdfpv.angularbackend.ci.GithubApi
import org.openhdfpv.angularbackend.integrations.GithubApp
import org.openhdfpv.angularbackend.storage.sha256
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Value
import org.springframework.data.repository.findByIdOrNull
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import java.util.UUID

/**
 * Stages with the tick "Publish on GitHub" as releases of the repository they were built in: text, checksums and links to
 * Igor's downloads, no files. Betas and release candidates are marked as pre-releases. Taking the tick away or withdrawing
 * the stage removes the release there; the Git tag stays.
 */
@Service
class GithubReleases(
    private val releases: ReleaseRepository,
    private val app: GithubApp,
    private val github: GithubApi,
    @Value("\${igor.public-url:}") private val publicUrl: String
) {
    private val log = LoggerFactory.getLogger(javaClass)
    private class Problem(message: String) : RuntimeException(message)

    /** Also picks up files that arrive later, changed texts, and what failed before */
    @Scheduled(fixedDelayString = "\${igor.github-releases.poll-ms:120000}", initialDelay = 90_000)
    fun syncAll() = releases.findByGithubTrueOrGithubIdNotNull().forEach { sync(it.id!!) }

    /** Not in a transaction: GitHub may take a while. One at a time, so that nothing is made twice. */
    @Synchronized
    fun sync(id: UUID) {
        val r = releases.findByIdOrNull(id) ?: return
        val wanted = r.github && r.withdrawnAt == null && r.status != ReleaseStatus.DELETED
        try {
            when {
                !wanted -> if (r.githubId != null) remove(r)
                r.status == ReleaseStatus.PUBLISHED -> send(r)
            }
        } catch (e: Exception) {
            if (e !is Problem && e !is GithubApi.Failed && e !is java.io.IOException) log.warn("GitHub release of {}", r.version, e)
            val why = when {
                e is GithubApi.Failed && e.status == 403 -> "GitHub refused: the app needs the permission Contents: write (${e.message})"
                else -> e.message ?: "GitHub could not be reached"
            }.take(500)
            if (why != r.githubError) { log.info("GitHub release of {}: {}", r.version, why); change(id) { it.githubError = why } }
        }
    }

    private fun change(id: UUID, set: (Release) -> Unit) { releases.findByIdOrNull(id)?.let { set(it); releases.save(it) } }
    private fun token() = app.token() ?: throw Problem("The GitHub App is not set up or not installed")

    private fun remove(r: Release) {
        val api = r.githubUrl?.let { PAGE.find(it) }?.groupValues?.get(1) ?: repository(r)
        try { github.delete("/repos/$api/releases/${r.githubId}", token()) }
        catch (e: GithubApi.Failed) { if (e.status != 404) throw e } // removed on GitHub already
        change(r.id!!) { it.githubId = null; it.githubUrl = null; it.githubSent = null; it.githubError = null }
    }

    private fun repository(r: Release): String {
        val repo = r.buildUrl?.let { RUN.find(it) }?.groupValues?.get(1) ?: throw Problem("Igor does not know the GitHub repository ${r.version} was built in")
        if (!repo.substringBefore('/').equals(app.org, true)) throw Problem("$repo does not belong to ${app.org}")
        return repo
    }

    private fun send(r: Release) {
        val files = r.files.filter { it.offered }.sortedWith(compareBy({ it.category }, { it.filename }))
        if (files.isEmpty()) return // nothing to offer; what GitHub has stays as it is
        if (publicUrl.isBlank()) throw Problem("IGOR_PUBLIC_URL is not set, so there are no links to the downloads")
        val repo = repository(r)
        val body = mapOf(
            "tag_name" to r.version,
            "name" to listOf("OpenHD ${r.version}", r.title).filter { it.isNotBlank() }.joinToString(" – "),
            "body" to text(r, files), "draft" to false, "prerelease" to (r.channel != Channel.RELEASE),
            // legacy: GitHub compares the versions, so a bugfix of an older line does not become the latest
            "make_latest" to if (r.channel == Channel.RELEASE) "legacy" else "false"
        ) + (r.commitId?.takeIf { COMMIT.matches(it) }?.let { mapOf("target_commitish" to it) } ?: emptyMap())
        val sum = sha256(body.toString().byteInputStream())
        if (r.githubId != null && sum == r.githubSent && r.githubError == null) return
        val token = token()
        val answer = r.githubId?.let {
            try { github.patch("/repos/$repo/releases/$it", token, body) }
            catch (e: GithubApi.Failed) {
                if (e.status != 404) throw e
                // Somebody deleted it on GitHub on purpose: Igor does not bring it back
                change(r.id!!) { x -> x.github = false; x.githubId = null; x.githubUrl = null; x.githubSent = null; x.githubError = "The release was deleted on GitHub" }
                return
            }
        } ?: create(r, repo, token, body)
        change(r.id!!) { it.githubId = answer.path("id").asLong(); it.githubUrl = answer.path("html_url").asString(""); it.githubSent = sum; it.githubError = null }
        log.info("{} is on GitHub: {}", r.version, answer.path("html_url").asString(""))
    }

    private fun create(r: Release, repo: String, token: String, body: Map<String, Any>) =
        try { github.post("/repos/$repo/releases", token, body)!! }
        catch (e: GithubApi.Failed) {
            if (e.status != 422) throw e
            // Made before, but Igor stopped before it could note that; a release somebody else made is left alone
            val there = try { github.get("/repos/$repo/releases/tags/${GithubApi.enc(r.version)}", token) } catch (x: GithubApi.Failed) { throw e }
            if (marker(r) !in there.path("body").asString("")) throw Problem("$repo already has a release ${r.version} that Igor did not make")
            github.patch("/repos/$repo/releases/${there.path("id").asLong()}", token, body)
        }

    private fun marker(r: Release) = "<!-- igor:${r.id} -->"
    private fun cell(s: String) = s.replace("|", "\\|").replace(Regex("\\s+"), " ")

    private fun text(r: Release, files: List<ReleaseFile>) = buildString {
        if (r.channel != Channel.RELEASE) append("> **Test version.** Not meant for everyday use.\n\n")
        if (r.notes.isNotBlank()) append(r.notes.trim()).append("\n\n")
        append("### Downloads\n\n| Device | File | SHA-256 |\n|---|---|---|\n")
        for (f in files) append("| ${cell(f.category)} | [${f.filename}](${publicUrl.trimEnd('/')}/download/file/${f.id}/${f.filename}) | `${f.sha256}` |\n")
        append("\n").append(marker(r)).append("\n")
    }

    companion object {
        private val RUN = Regex("^https://[^/]+/([\\w.-]+/[\\w.-]+)/actions/runs/\\d+")
        private val PAGE = Regex("^https://[^/]+/([\\w.-]+/[\\w.-]+)/releases/")
        private val COMMIT = Regex("[0-9a-f]{40}")
    }
}
