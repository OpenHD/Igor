package org.openhdfpv.angularbackend.release

import com.fasterxml.jackson.databind.JsonNode
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.openhdfpv.angularbackend.storage.sha256
import org.springframework.beans.factory.annotation.Autowired
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The release flow: runs apart from releases, releases with stages cut from runs, retention of runs per branch */
class FlowTests : ApiTest() {
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var targets: ReleaseTargetRepository
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var catalog: org.openhdfpv.angularbackend.catalog.CatalogService
    @Autowired lateinit var retention: org.openhdfpv.angularbackend.catalog.RetentionRuleRepository
    @Autowired lateinit var defaults: DefaultTargets
    @Autowired lateinit var settings: ReleaseSettingsRepository
    @Autowired lateinit var ciRuns: org.openhdfpv.angularbackend.ci.CiRunRepository
    @Autowired lateinit var requests: org.openhdfpv.angularbackend.ci.BuildRequestRepository
    @Autowired lateinit var runService: RunService
    @Autowired lateinit var workflows: org.openhdfpv.angularbackend.ci.CiWorkflowRepository
    @Autowired lateinit var repos: org.openhdfpv.angularbackend.integrations.IntegrationRepoRepository
    @Autowired lateinit var lines: ReleaseLineRepository
    @Autowired lateinit var service: TargetService
    private lateinit var ci: String
    private val content = "0123456789".toByteArray()
    private val sha = sha256(content.inputStream())
    private val main get() = memory.bucket("main")

    @BeforeEach
    fun setup() {
        wipe.all()
        storage("main", "PRIMARY")
        ci = send("POST", "/api/ci-tokens", admin, """{"name":"t","channels":["NIGHTLY","TESTING","RELEASE"]}""").second["token"].asText()
    }

    /** What a build job does: a release (or the planned one) of this version, one file, published */
    private fun build(version: String, channel: String, build: String, branch: String = "dev-release", commit: String = "c$build", device: String = "raspberry-pi-5"): String {
        val r = send("POST", "/api/ci/releases", ci, jsonOf("version" to version, "channel" to channel, "branch" to branch, "build" to build, "commit" to commit))
        assertEquals(200, r.first, r.second.toString())
        val id = r.second["id"].asText()
        val file = "openhd-$version-$device-$build.img.xz"
        val f = send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to file, "size" to 10, "sha256" to sha,
            "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "device" to device, "build" to build))
        assertEquals(200, f.first, f.second.toString())
        main.files[releases.findById(UUID.fromString(id)).get().files.single { it.filename == file }.objectKey] = content
        val p = send("POST", "/api/ci/releases/$id/publish", ci)
        assertEquals(200, p.first, p.second.toString())
        return id
    }

    private fun plan(version: String, branch: String = "dev-release", title: String = "") =
        send("POST", "/api/release-targets", admin, jsonOf("version" to version, "branch" to branch, "title" to title)).also { assertEquals(200, it.first, it.second.toString()) }.second
    private fun target(id: String) = send("GET", "/api/release-targets/$id", admin).second
    private fun cut(id: String, kind: String, from: String? = null, reason: String? = null) =
        send("POST", "/api/release-targets/$id/stages", admin, jsonOf("kind" to kind, "fromRun" to from, "notes" to "text", "overrideReason" to reason))
    private fun letOut(target: String, stage: String, reason: String? = null) =
        send("POST", "/api/release-targets/$target/stages/$stage/release", admin, jsonOf("reason" to reason))
    private fun runs(): List<JsonNode> = send("GET", "/api/runs", admin).second.toList()
    private fun run(key: String) = runs().single { it["key"].asText() == key }

    @Test
    fun `runs belong to the release worked on from their branch, stages are cut from them and go out`() {
        build("3.0.0-dev.12", "NIGHTLY", "12-1")
        val t = plan("3.0.0", title = "Albatros")["id"].asText()
        val r12 = run("12")
        assertEquals(t, r12["targetId"].asText())
        assertEquals("BRANCH", r12["assignedBy"].asText())
        assertEquals("3.0.0-dev.12", r12["version"].asText())
        assertEquals(1, r12["files"].size())
        // An upload has no workflow that builds images, so no package list is expected
        assertTrue(r12["packages"].isNull)

        // The final version needs a release candidate
        assertEquals(409, cut(t, "FINAL").first)
        assertEquals(400, cut(t, "BETA").first)
        val beta = cut(t, "BETA", "12")
        assertEquals(200, beta.first, beta.second.toString())
        assertEquals("3.0.0-beta1", beta.second["stage"]["version"].asText())
        assertEquals("BUILDING", beta.second["stage"]["state"].asText())
        assertEquals("c12-1", beta.second["stage"]["commit"].asText())
        // No workflow is known for an upload: CI fills it by itself
        assertEquals(false, beta.second["started"].asBoolean())
        // One at a time
        assertEquals(409, cut(t, "BETA", "12").first)

        build("3.0.0-beta1", "TESTING", "13-1", commit = "c12-1")
        var view = target(t)
        assertEquals("DEVELOPMENT", view["state"].asText())
        assertEquals(listOf("3.0.0-beta1"), view["stages"].map { it["version"].asText() })
        assertEquals("TESTING", view["stages"][0]["state"].asText())
        assertEquals("STAGE", run("13")["assignedBy"].asText())
        assertEquals("3.0.0-beta1", run("13")["stageVersion"].asText())

        build("3.0.0-dev.14", "NIGHTLY", "14-1")
        assertEquals("3.0.0-rc1", cut(t, "RC", "14").second["stage"]["version"].asText())
        build("3.0.0-rc1", "TESTING", "15-1", commit = "c14-1")
        build("3.0.0-dev.16", "NIGHTLY", "16-1")
        // The final version: the commit of the last release candidate, not the newest run
        val fin = cut(t, "FINAL", reason = "Rock 5B checked by hand")
        assertEquals(200, fin.first, fin.second.toString())
        assertEquals("3.0.0", fin.second["stage"]["version"].asText())
        assertEquals("c14-1", fin.second["stage"]["commit"].asText())
        assertEquals("14", fin.second["stage"]["fromRun"].asText())
        build("3.0.0", "RELEASE", "17", commit = "c14-1")
        // Uploaded, but nobody gets it before a person says so
        view = target(t)
        assertEquals("DEVELOPMENT", view["state"].asText())
        assertEquals("READY", view["stages"].last()["state"].asText())
        assertEquals(0, view["stages"].last()["missing"].size())
        assertFalse(send("GET", "/api/imagewriter/catalog", null).second["images"].any { it["version"].asText() == "3.0.0" })
        assertEquals(403, send("POST", "/api/release-targets/$t/stages/${fin.second["stage"]["id"].asText()}/release", user).first)
        assertEquals(200, letOut(t, fin.second["stage"]["id"].asText()).first)
        view = target(t)
        assertEquals("RELEASED", view["state"].asText())
        assertEquals("OUT", view["stages"].last()["state"].asText())
        assertEquals(409, cut(t, "RC", "16").first)
        // Out for everyone
        assertTrue(send("GET", "/api/imagewriter/catalog", null).second["images"].any { it["version"].asText() == "3.0.0" })
        // A run from before 3.0.0 went out stays with it; one after it belongs to no release (none is planned on the branch)
        assertEquals(t, run("16")["targetId"].asText())
        build("3.0.1-dev.18", "NIGHTLY", "18-1")
        assertTrue(run("18")["targetId"].isNull)
        assertEquals("NONE", run("18")["assignedBy"].asText())
    }

    @Test
    fun `stages built without Igor join their release, runs can be moved and the planned bugfix comes first`() {
        build("3.1.0-beta1", "TESTING", "20-1")
        val made = targets.findByProductAndVersion(IMAGES, "3.1.0")
        assertNotNull(made)
        assertEquals(TargetState.DEVELOPMENT, made.state)
        assertEquals(StageKind.BETA, releases.findAll().single { it.version == "3.1.0-beta1" }.stage)

        val fix = plan("2.6.5", branch = "master")["id"].asText()
        plan("2.6.6", branch = "master")
        build("2.6.5-dev.21", "NIGHTLY", "21-1", branch = "master")
        assertEquals(fix, run("21")["targetId"].asText())
        val other = targets.findByProductAndVersion(IMAGES, "2.6.6")!!.id.toString()
        val moved = send("POST", "/api/runs/21/target", admin, jsonOf("targetId" to other)).second
        assertEquals(other, moved["targetId"].asText())
        assertEquals("HAND", moved["assignedBy"].asText())
        // A planned release without stages can go again
        assertEquals(204, send("DELETE", "/api/release-targets/$fix", admin).first)
        assertEquals(409, send("POST", "/api/release-targets", admin, jsonOf("version" to "2.6.6")).first)
        assertEquals(400, send("POST", "/api/release-targets", admin, jsonOf("version" to "2.7")).first)
    }

    @Test
    fun `retention keeps the newest runs per branch, stage runs and pinned ones`() {
        val t = plan("3.0.0")["id"].asText()
        for (n in 30..34) build("3.0.0-dev.$n", "NIGHTLY", "$n-1")
        build("3.0.0-dev.40", "NIGHTLY", "40-1", branch = "feature/x")
        // No rules: everything stays
        assertEquals(0, send("GET", "/api/run-retention/plan", admin).second.size())
        cut(t, "BETA", "30")
        assertEquals(200, send("POST", "/api/runs/31/pin", admin, jsonOf("pinned" to true)).first)
        val saved = send("PUT", "/api/run-retention", admin, jsonOf("keepStageRuns" to true, "keepPinnedRuns" to true,
            "rules" to listOf(mapOf("branch" to "dev-release", "keepCount" to 2, "keepDays" to 0, "enabled" to true),
                mapOf("branch" to "*", "keepCount" to 0, "keepDays" to 14, "enabled" to true))))
        assertEquals(200, saved.first, saved.second.toString())
        assertEquals(listOf("dev-release", "*"), saved.second["rules"].map { it["branch"].asText() })
        assertEquals("NEWEST", run("34")["keep"]["why"].asText())
        assertEquals("NEWEST", run("33")["keep"]["why"].asText())
        assertEquals("TONIGHT", run("32")["keep"]["why"].asText())
        assertEquals("PINNED", run("31")["keep"]["why"].asText())
        assertEquals("STAGE", run("30")["keep"]["why"].asText())
        assertEquals("YOUNG", run("40")["keep"]["why"].asText())
        assertEquals(listOf("32"), send("GET", "/api/run-retention/plan", admin).second.map { it["key"].asText() })
        assertEquals(1, send("POST", "/api/run-retention/apply", admin).second["trashed"].asInt())
        assertEquals("REMOVED", run("32")["keep"]["why"].asText())
        assertTrue(run("32")["files"].all { it["trashed"].asBoolean() })
        // Bad patterns are refused
        assertEquals(400, send("PUT", "/api/run-retention", admin, jsonOf("keepStageRuns" to true, "keepPinnedRuns" to true,
            "rules" to listOf(mapOf("branch" to "a b", "keepCount" to 1, "keepDays" to 0, "enabled" to true)))).first)
        // Only for admins
        assertEquals(403, send("GET", "/api/runs", user).first)
    }

    @Test
    fun `the rules of a channel leave pinned runs and stages alone`() {
        val t = plan("3.0.0")["id"].asText()
        for (n in 30..33) build("3.0.0-dev.$n", "NIGHTLY", "$n-1")
        build("3.0.0-beta1", "TESTING", "50-1"); build("3.0.0-beta2", "TESTING", "51-1")
        cut(t, "BETA", "30")
        assertEquals(200, send("POST", "/api/runs/31/pin", admin, jsonOf("pinned" to true)).first)
        retention.deleteAll()
        retention.save(org.openhdfpv.angularbackend.catalog.RetentionRule(Channel.NIGHTLY, null, 1, 0)); retention.save(org.openhdfpv.angularbackend.catalog.RetentionRule(Channel.TESTING, null, 1, 0))
        try { assertEquals(listOf("3.0.0-dev.32"), catalog.plan(java.time.Instant.now().plusSeconds(60)).map { it.version }) }
        finally { retention.deleteAll() }
    }

    @Test
    fun `a stage built again names the run whose files it offers`() {
        val t = plan("3.0.0")["id"].asText()
        val id = build("3.0.0-rc1", "TESTING", "99-1"); build("3.0.0-rc1", "TESTING", "101-1")
        assertEquals("101", target(t)["stages"].single { it["id"].asText() == id }["buildRun"].asText())
    }

    @Test
    fun `a withdrawn stage is no longer offered`() {
        build("3.0.0-dev.50", "NIGHTLY", "50-1")
        val t = plan("3.0.0")["id"].asText()
        val stage = cut(t, "BETA", "50").second["stage"]["id"].asText()
        build("3.0.0-beta1", "TESTING", "51-1")
        val w = send("POST", "/api/release-targets/$t/stages/$stage/withdraw", admin)
        assertEquals(200, w.first, w.second.toString())
        assertEquals("WITHDRAWN", w.second["state"].asText())
        assertTrue(releases.findById(UUID.fromString(stage)).get().files.all { it.trashedAt != null })
        // The next beta can be cut
        assertEquals("3.0.0-beta2", cut(t, "BETA", "50").second["stage"]["version"].asText())
    }

    @Test
    fun `a withdrawn stage takes no late files, and a withdrawn final version can be cut again`() {
        build("3.0.0-dev.60", "NIGHTLY", "60-1")
        val t = plan("3.0.0")["id"].asText()
        fun withdraw(stage: String) = assertEquals(200, send("POST", "/api/release-targets/$t/stages/$stage/withdraw", admin).first)
        fun late(version: String, channel: String) = send("POST", "/api/ci/releases", ci,
            jsonOf("version" to version, "channel" to channel, "branch" to "dev-release", "build" to "61-1", "commit" to "x")).first
        val beta = cut(t, "BETA", "60").second["stage"]["id"].asText()
        withdraw(beta)
        assertEquals(409, late("3.0.0-beta1", "TESTING"))
        assertEquals(409, send("POST", "/api/ci/releases/$beta/files", ci, jsonOf("filename" to "a.img.xz", "size" to 10, "sha256" to sha,
            "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "device" to "raspberry-pi-5", "build" to "61-1")).first)
        assertEquals(409, send("POST", "/api/ci/releases/$beta/publish", ci).first)

        cut(t, "RC", "60")
        // The workflow runs on a newer commit: the stage keeps the one it was cut from
        build("3.0.0-rc1", "TESTING", "62-1", commit = "head")
        val first = cut(t, "FINAL").second["stage"]
        assertEquals("c60-1", first["commit"].asText())
        withdraw(first["id"].asText())
        val again = cut(t, "FINAL")
        assertEquals(200, again.first, again.second.toString())
        assertEquals("3.0.0", again.second["stage"]["version"].asText())
        build("3.0.0", "RELEASE", "63-1")
        assertEquals(200, letOut(t, again.second["stage"]["id"].asText()).first)
        assertEquals("RELEASED", target(t)["state"].asText())
    }

    @Test
    fun `runs keep their own name, commit and release`() {
        build("3.0.0-dev.70", "NIGHTLY", "upload-jan")
        build("3.0.0-dev.71", "NIGHTLY", "upload-feb")
        assertEquals(setOf("upload-jan", "upload-feb"), runs().map { it["key"].asText() }.toSet())
        // Two builds under one version: only the commit of the newer one is known
        build("3.0.0-dev.72", "NIGHTLY", "72-1", commit = "a")
        build("3.0.0-dev.72", "NIGHTLY", "73-1", commit = "b")
        val t = plan("3.0.0")["id"].asText()
        assertEquals(400, cut(t, "BETA", "72").first)
        assertEquals("b", cut(t, "BETA", "73").second["stage"]["commit"].asText())
        // Moved to a release that is deleted afterwards: back to the one of its branch
        val gone = plan("3.1.0", branch = "other")["id"].asText()
        assertEquals(200, send("POST", "/api/runs/upload-jan/target", admin, jsonOf("targetId" to gone)).first)
        assertEquals(204, send("DELETE", "/api/release-targets/$gone", admin).first)
        assertEquals(t, run("upload-jan")["targetId"].asText())
        assertEquals("BRANCH", run("upload-jan")["assignedBy"].asText())
    }

    @Test
    fun `planned and promoted versions join their release, absurd numbers do not`() {
        assertEquals(200, send("POST", "/api/releases", admin, jsonOf("version" to "3.2.0-beta1", "channel" to "TESTING")).first)
        build("3.2.0-beta1", "TESTING", "80-1")
        assertEquals(TargetState.DEVELOPMENT, targets.findByProductAndVersion(IMAGES, "3.2.0")!!.state)
        build("3.3.0-beta2147483648", "TESTING", "81-1")
        assertNull(targets.findByProductAndVersion(IMAGES, "3.3.0"))
        val nightly = build("3.4.0", "NIGHTLY", "82-1")
        val out = send("POST", "/api/releases/$nightly/promote", admin, jsonOf("channel" to "RELEASE"))
        assertEquals(200, out.first, out.second.toString())
        assertEquals(TargetState.RELEASED, targets.findByProductAndVersion(IMAGES, "3.4.0")!!.state)
    }

    private fun workflow(repo: String, file: String, role: String = "WATCHED", images: Boolean = false) =
        workflows.save(org.openhdfpv.angularbackend.ci.CiWorkflow(repo, file, file, buildsImages = images, role = role))
    private fun githubRun(w: org.openhdfpv.angularbackend.ci.CiWorkflow, id: Long, title: String, event: String = "workflow_dispatch",
                          conclusion: String = "success", release: UUID? = null) =
        ciRuns.save(org.openhdfpv.angularbackend.ci.CiRun(id, w.id!!, title, "dev-release", "sha$id", event, "raphael", "completed", conclusion,
            "https://github.com/x/actions/runs/$id", java.time.Instant.now(), java.time.Instant.now(), releaseId = release))

    @Test
    fun `candidates built on GitHub count as stages, checks and other products stay apart`() {
        val images = workflow("Flow/ImageBuilder", "update-image.yml", "BUILDS", images = true)
        val checks = workflow("Flow/ImageBuilder", "test.yml")
        val app = workflow("Flow/ImageWriter", "build.yml", "PUBLISHES")
        val repo = repos.save(org.openhdfpv.angularbackend.integrations.IntegrationRepo("Flow/ImageWriter", product = "imagewriter"))
        lines.save(ReleaseLine(IMAGES, "3.0", "3.0 Albatros", "3.0", "dev-release", LineStatus.DEVELOPMENT))
        val made = listOf(githubRun(images, 9001, "OpenHD 3.0-albatros-rc2 (all)"), githubRun(images, 9002, "OpenHD 3.0-albatros-rc4 (all)"),
            githubRun(checks, 9003, "Prepare 3.0-albatros-rc7", "push"), githubRun(app, 9004, "ImageWriter"), githubRun(app, 9005, "A pull request", "pull_request"))
        try {
            // No branch given: the release has the one of its line
            val t = send("POST", "/api/release-targets", admin, jsonOf("version" to "3.0.0")).second
            assertEquals("dev-release", t["branch"].asText())
            val id = t["id"].asText()
            targets.findById(UUID.fromString(id)).get().also { it.branch = null; targets.save(it) }
            assertEquals("dev-release", target(id)["branch"].asText())
            assertEquals(id, run("9002")["targetId"].asText())
            assertEquals("NAME", run("9002")["assignedBy"].asText())
            assertEquals(4, run("9002")["names"]["number"].asInt())
            assertEquals("BRANCH", run("9003")["assignedBy"].asText())
            assertTrue(run("9003")["names"].isNull)
            assertEquals("imagewriter", run("9004")["product"].asText())
            assertEquals(setOf("9001", "9002", "9004"), send("GET", "/api/runs?checks=false", admin).second.map { it["key"].asText() }.toSet())

            // Only planned by name: says so, and does not block
            releases.save(Release("3.0.0-rc4", Channel.TESTING, createdBy = "green", planned = true, targetId = UUID.fromString(id), stage = StageKind.RC, stageNumber = 4))
            assertEquals("PLANNED", target(id)["stages"].single()["state"].asText())
            // Cut from rc4 it stays rc4, in place of the plan
            val rc4 = cut(id, "RC", "9002", "no list")
            assertEquals(200, rc4.first, rc4.second.toString())
            assertEquals("3.0.0-rc4", rc4.second["stage"]["version"].asText())
            assertEquals(listOf("BUILDING"), target(id)["stages"].map { it["state"].asText() })
            // Its build fails: said so, and the next one waits until it is withdrawn
            val stage = rc4.second["stage"]["id"].asText()
            githubRun(images, 9006, "igor", conclusion = "failure", release = UUID.fromString(stage)).also { ciRuns.save(it) }
            assertEquals("FAILED", target(id)["stages"].single()["state"].asText())
            assertEquals(409, cut(id, "RC", "9002", "no list").first)
            assertEquals(200, send("POST", "/api/release-targets/$id/stages/$stage/withdraw", admin).first)
            // The number is used up, and rc2 to rc4 exist on GitHub
            assertEquals("3.0.0-rc5", cut(id, "RC", "9002", "no list").second["stage"]["version"].asText())
        } finally {
            ciRuns.deleteAll(ciRuns.findAll().filter { r -> made.any { it.runId == r.runId } || r.runId == 9006L })
            workflows.deleteAll(listOf(images, checks, app)); repos.delete(repo)
        }
    }

    /** A stage Igor had built: the request and, once GitHub reported it, the run */
    private fun asked(w: org.openhdfpv.angularbackend.ci.CiWorkflow, stage: String, runId: Long) =
        requests.save(org.openhdfpv.angularbackend.ci.BuildRequest(w.id!!, "dev-release", "{}", UUID.fromString(stage), "green").also { it.runId = runId })
    private fun offered(version: String) = releases.findAll().single { it.version == version && it.status != ReleaseStatus.DELETED }.files.count { it.offered }

    @Test
    fun `a release candidate goes to testers when its whole build is through, not with the first image`() {
        val w = workflow("Flow/ImageBuilder", "gate.yml", "BUILDS", images = true)
        try {
            build("3.0.0-dev.200", "NIGHTLY", "200-1"); build("3.0.0-dev.200", "NIGHTLY", "200-1", device = "rock5b")
            val t = plan("3.0.0")["id"].asText()
            val rc = cut(t, "RC", "200").second["stage"]["id"].asText()
            asked(w, rc, 9201)
            build("3.0.0-rc1", "TESTING", "9201-1")
            assertEquals("BUILDING", target(t)["stages"].single()["state"].asText())
            assertEquals(0, offered("3.0.0-rc1"))
            assertFalse(gateSettles(t, rc))
            assertEquals(409, letOut(t, rc, "now").first)
            // Files of another run do not get in
            assertEquals(409, send("POST", "/api/ci/releases", ci, jsonOf("version" to "3.0.0-rc1", "channel" to "TESTING", "branch" to "dev-release",
                "build" to "9299-1", "commit" to "x")).first)
            // A second attempt of the same run does
            build("3.0.0-rc1", "TESTING", "9201-2", device = "rock5b")
            assertFalse(gateSettles(t, rc))
            githubRun(w, 9201, "igor", release = UUID.fromString(rc))
            assertEquals("READY", target(t)["stages"].single()["state"].asText())
            assertTrue(gateSettles(t, rc))
            assertEquals("TESTING", target(t)["stages"].single()["state"].asText())
            assertEquals(2, offered("3.0.0-rc1"))
            assertFalse(gateSettles(t, rc))
            // Testers have it: still only its own run may replace anything
            assertEquals(409, send("POST", "/api/ci/releases/$rc/files", ci, jsonOf("filename" to "other.img.xz", "size" to 10, "sha256" to sha,
                "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "device" to "rock5b", "build" to "9299-1")).first)
            build("3.0.0-rc1", "TESTING", "9201-3", device = "rock5b")
            assertEquals(2, offered("3.0.0-rc1"))
        } finally { clean(w) }
    }

    @Test
    fun `a stage that is not whole waits for a person with a reason`() {
        val w = workflow("Flow/ImageBuilder", "gate.yml", "BUILDS", images = true)
        try {
            val t = plan("3.0.0")["id"].asText()
            build("3.0.0-dev.210", "NIGHTLY", "210-1")
            build("3.0.0-beta1", "TESTING", "211-1"); build("3.0.0-beta1", "TESTING", "211-1", device = "rock5b")
            // Its run is green, but the image for the Rock never came
            val rc = cut(t, "RC", "210").second["stage"]["id"].asText()
            asked(w, rc, 9211)
            build("3.0.0-rc1", "TESTING", "9211-1")
            githubRun(w, 9211, "igor", release = UUID.fromString(rc))
            fun stage(version: String) = target(t)["stages"].single { it["version"].asText() == version }
            assertEquals("READY", stage("3.0.0-rc1")["state"].asText())
            assertEquals(listOf("rock5b"), stage("3.0.0-rc1")["missing"].map { it.asText() })
            assertEquals(listOf("raspberry-pi-5"), stage("3.0.0-rc1")["devices"].map { it.asText() })
            assertFalse(gateSettles(t, rc))
            assertEquals(409, letOut(t, rc).first)
            assertEquals(0, offered("3.0.0-rc1"))
            val out = letOut(t, rc, "Rock follows in rc2")
            assertEquals(200, out.first, out.second.toString())
            assertEquals("TESTING", stage("3.0.0-rc1")["state"].asText())
            assertTrue(releases.findById(UUID.fromString(rc)).get().overrideReason!!.contains("Rock follows in rc2"))
            assertEquals(409, letOut(t, rc, "again").first)

            // A failed run never goes out by itself, whatever it uploaded
            build("3.0.0-dev.212", "NIGHTLY", "212-1")
            val rc2 = cut(t, "RC", "212").second["stage"]["id"].asText()
            asked(w, rc2, 9212)
            build("3.0.0-rc2", "TESTING", "9212-1")
            githubRun(w, 9212, "igor", conclusion = "failure", release = UUID.fromString(rc2))
            assertEquals("FAILED", stage("3.0.0-rc2")["state"].asText())
            assertFalse(gateSettles(t, rc2))
            assertEquals(409, letOut(t, rc2).first)
            assertEquals(200, letOut(t, rc2, "Only the changelog job failed").first)
            assertEquals(1, offered("3.0.0-rc2"))
        } finally { clean(w) }
    }

    @Test
    fun `what an earlier run left does not make a new one whole`() {
        val w = workflow("Flow/ImageBuilder", "gate.yml", "BUILDS", images = true)
        try {
            val t = plan("3.0.0")["id"].asText()
            build("3.0.0-dev.240", "NIGHTLY", "240-1")
            build("3.0.0-beta1", "TESTING", "241-1"); build("3.0.0-beta1", "TESTING", "241-1", device = "rock5b")
            val rc = cut(t, "RC", "240").second["stage"]["id"].asText()
            asked(w, rc, 9241)
            build("3.0.0-rc1", "TESTING", "9241-1", device = "rock5b")
            githubRun(w, 9241, "igor", conclusion = "failure", release = UUID.fromString(rc))
            fun stage() = target(t)["stages"].single { it["id"].asText() == rc }
            assertTrue(stage()["releasable"].asBoolean())
            // Started again as a new run
            asked(w, rc, 9242)
            assertEquals("BUILDING", stage()["state"].asText())
            assertFalse(stage()["releasable"].asBoolean())
            build("3.0.0-rc1", "TESTING", "9242-1")
            githubRun(w, 9242, "igor", release = UUID.fromString(rc))
            assertEquals("READY", stage()["state"].asText())
            assertEquals(listOf("rock5b"), stage()["missing"].map { it.asText() })
            assertFalse(gateSettles(t, rc))
            assertEquals(200, letOut(t, rc, "Rock follows").first)
            assertEquals(listOf("raspberry-pi-5"), releases.findById(UUID.fromString(rc)).get().files.map { it.device })
        } finally { clean(w) }
    }

    @Test
    fun `files with a category instead of a device can be let out as well`() {
        val t = plan("3.0.0")["id"].asText()
        build("3.0.0-dev.245", "NIGHTLY", "245-1"); build("3.0.0-rc1", "TESTING", "246-1")
        val fin = cut(t, "FINAL", reason = "x").second["stage"]["id"].asText()
        assertEquals(200, send("POST", "/api/ci/releases/$fin/files", ci, jsonOf("filename" to "any.img.xz", "size" to 10, "sha256" to sha,
            "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "category" to "Other", "build" to "247-1")).first)
        releases.findById(UUID.fromString(fin)).get().files.forEach { main.files[it.objectKey] = content }
        assertEquals(200, send("POST", "/api/ci/releases/$fin/publish", ci).first)
        assertEquals("READY", target(t)["stages"].last()["state"].asText())
        assertEquals(409, letOut(t, fin).first)
        assertEquals(200, letOut(t, fin, "Only the other one").first)
    }

    @Test
    fun `an upload that broke off is not handed out`() {
        val t = plan("3.0.0")["id"].asText()
        build("3.0.0-dev.220", "NIGHTLY", "220-1"); build("3.0.0-rc1", "TESTING", "221-1")
        val fin = cut(t, "FINAL", reason = "x").second["stage"]["id"].asText()
        assertEquals(409, letOut(t, fin, "early").first)
        build("3.0.0", "RELEASE", "222-1")
        assertEquals(200, send("POST", "/api/ci/releases/$fin/files", ci, jsonOf("filename" to "late.img.xz", "size" to 10, "sha256" to sha,
            "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "device" to "rock5b", "build" to "222-1")).first)
        assertEquals(listOf("rock5b"), target(t)["stages"].last()["missing"].map { it.asText() })
        assertEquals(409, letOut(t, fin).first)
        assertEquals(200, letOut(t, fin, "No Rock this time").first)
        assertEquals(listOf("raspberry-pi-5"), releases.findById(UUID.fromString(fin)).get().files.map { it.device })
    }

    @Test
    fun `of a run started again only the images of the second attempt go out`() {
        val t = plan("3.0.0")["id"].asText()
        build("3.0.0-dev.225", "NIGHTLY", "225-1"); build("3.0.0-rc1", "TESTING", "226-1")
        val fin = cut(t, "FINAL", reason = "x").second["stage"]["id"].asText()
        build("3.0.0", "RELEASE", "227-1"); build("3.0.0", "RELEASE", "227-1", device = "x20"); build("3.0.0", "RELEASE", "227-2")
        assertEquals(200, letOut(t, fin).first)
        // The X20 was not built again: its image of the first attempt stays
        assertEquals(setOf("raspberry-pi-5" to "227-2", "x20" to "227-1"),
            releases.findById(UUID.fromString(fin)).get().files.filter { it.offered }.map { it.device to it.build }.toSet())
    }

    @Test
    fun `a token for test builds fills the final version Igor asked for and nothing else`() {
        val testing = send("POST", "/api/ci-tokens", admin, """{"name":"builder","channels":["NIGHTLY","TESTING"]}""").second["token"].asText()
        val t = plan("3.0.0")["id"].asText()
        build("3.0.0-dev.230", "NIGHTLY", "230-1"); build("3.0.0-rc1", "TESTING", "231-1")
        fun create(version: String) = send("POST", "/api/ci/releases", testing, jsonOf("version" to version, "channel" to "RELEASE",
            "branch" to "dev-release", "build" to "232-1", "commit" to "c")).first
        assertEquals(403, create("3.0.0"))
        val fin = cut(t, "FINAL", reason = "x").second["stage"]["id"].asText()
        assertEquals(403, create("3.0.1"))
        ci = testing
        build("3.0.0", "RELEASE", "232-1")
        assertEquals("READY", target(t)["stages"].last()["state"].asText())
        assertEquals(0, offered("3.0.0"))
        assertEquals(200, letOut(t, fin).first)
        assertEquals(1, offered("3.0.0"))
        // Out: the token has no say any more
        assertEquals(403, create("3.0.0"))
        assertEquals(403, send("POST", "/api/ci/releases/$fin/publish", testing).first)
    }

    private fun gateSettles(target: String, stage: String) = service.settle(UUID.fromString(target), UUID.fromString(stage))
    private fun clean(w: org.openhdfpv.angularbackend.ci.CiWorkflow) {
        requests.deleteAll(requests.findAll().filter { it.workflowId == w.id }); ciRuns.deleteAll(ciRuns.findByWorkflowId(w.id!!)); workflows.delete(w)
    }

    @Test
    fun `a plan never built can be dropped and leaves its number`() {
        val t = plan("3.0.0")["id"].asText()
        releases.save(Release("3.0.0-beta1", Channel.TESTING, createdBy = "green", planned = true, targetId = UUID.fromString(t), stage = StageKind.BETA, stageNumber = 1))
        val stage = target(t)["stages"].single()["id"].asText()
        assertEquals(200, send("POST", "/api/release-targets/$t/stages/$stage/withdraw", admin).first)
        assertEquals(0, target(t)["stages"].size())
        build("3.0.0-dev.90", "NIGHTLY", "90-1")
        assertEquals("3.0.0-beta1", cut(t, "BETA", "90").second["stage"]["version"].asText())
    }

    @Test
    fun `a stage whose files never came holds nothing up`() {
        val t = plan("3.0.0")["id"].asText()
        val w = workflow("OpenHD/OpenHD-ImageBuilder", "images.yml", "BUILDS", images = true)
        val stage = releases.save(Release("3.0.0-beta1", Channel.TESTING, createdBy = "green", planned = true, targetId = UUID.fromString(t),
            stage = StageKind.BETA, stageNumber = 1, createdAt = java.time.Instant.now().minusSeconds(9 * 3600)))
        fun state() = target(t)["stages"].single()["state"].asText()
        val run = githubRun(w, 91, "OpenHD 3.0-albatros-beta4 (all)")
        run.releaseId = stage.id; run.updatedAt = java.time.Instant.now().minusSeconds(3600); run.createdAt = java.time.Instant.now().minusSeconds(7200)
        ciRuns.save(run)
        // Just through: its files are still being checked
        assertEquals("BUILDING", state())
        assertEquals(409, cut(t, "BETA", "91", "x").first)
        run.updatedAt = java.time.Instant.now().minusSeconds(7 * 3600); run.createdAt = java.time.Instant.now().minusSeconds(8 * 3600)
        ciRuns.save(run)
        assertEquals("EMPTY", state())
        // Started again: until GitHub reports that run it is being built, whatever became of the first
        val again = requests.save(org.openhdfpv.angularbackend.ci.BuildRequest(w.id!!, "dev-release", "{}", stage.id, "green"))
        assertEquals("BUILDING", state())
        assertEquals(409, cut(t, "BETA", "91", "x").first)
        // GitHub knows it, and it ended the same way
        again.runId = 91; requests.save(again)
        assertEquals("EMPTY", state())
        requests.delete(again)
        // Built again under the same name: the old run no longer counts
        build("3.0.0-dev.92", "NIGHTLY", "92-1")
        assertEquals("3.0.0-beta1", cut(t, "BETA", "92").second["stage"]["version"].asText())
        assertEquals("BUILDING", state())
        ciRuns.delete(run); workflows.delete(w)
    }

    @Test
    fun `checks do not crowd builds out of the list, numbers on GitHub count without it`() {
        val t = plan("3.0.0")["id"].asText()
        val images = workflow("OpenHD/OpenHD-ImageBuilder", "limit-images.yml", "BUILDS", images = true)
        val checks = workflow("OpenHD/OpenHD-ImageBuilder", "limit-checks.yml")
        val made = listOf(githubRun(images, 9101, "OpenHD 3.0-albatros-rc4 (all)")) + (9102L..9104L).map { githubRun(checks, it, "A check", "push") }
        try {
            val listed = runService.list("openhd", limit = 1).filter { r -> made.any { it.runId == r.runId } }
            assertTrue(listed.any { it.runId == 9101L })
            assertEquals(1, listed.count { !it.delivers })
            assertEquals(4, target(t)["named"]["RC"].asInt())
            assertFalse(target(t)["named"].has("BETA"))
        } finally { ciRuns.deleteAll(made); workflows.deleteAll(listOf(images, checks)) }
    }

    @Test
    fun `stage names in run titles`() {
        fun of(s: String) = NamedStage.of(s)?.let { "${it.base} ${it.kind} ${it.number}" }
        assertEquals("3.0.0 RC 4", of("OpenHD 3.0-albatros-rc4 (all)"))
        assertEquals("3.0.0 BETA 12", of("3.0.0-beta12"))
        assertEquals("2.6.5 RC 1", of("OpenHD 2.6.5-RC1 (x86)"))
        assertNull(of("OpenHD 3.0-albatros-rc3.5 (all)"))
        assertNull(of("OpenHD 3.0.0 (all) igor nightly-test"))
        assertNull(of("New_Image_Workflow"))
    }

    @Test
    fun `releases from before stages become releases with stages once`() {
        val old = Release("2.6.4", Channel.RELEASE, "abc", null, "green", status = ReleaseStatus.PUBLISHED, publishedAt = java.time.Instant.parse("2025-12-06T10:00:00Z"))
        val test = Release("3.0.0", Channel.TESTING, "def", null, "green", status = ReleaseStatus.PUBLISHED)
        val beta = Release("3.0.0-beta4", Channel.TESTING, "ghi", null, "green", status = ReleaseStatus.PUBLISHED)
        val planned = Release("2.6.5", Channel.TESTING, null, null, "green", title = "Fixes", notes = "n", planned = true)
        val nightly = Release("3.0.0-dev.9", Channel.NIGHTLY, null, null, "ci", status = ReleaseStatus.PUBLISHED)
        val odd = Release("2.5.3-evo", Channel.RELEASE, null, null, "green", status = ReleaseStatus.PUBLISHED)
        releases.saveAll(listOf(old, test, beta, planned, nightly, odd))
        settings.save(settings.findById(1).get().also { it.targetsCreated = false })
        defaults.create()
        val byVersion = targets.findAll().associateBy { it.version }
        assertEquals(setOf("2.6.4", "3.0.0", "2.6.5"), byVersion.keys)
        assertEquals(TargetState.RELEASED, byVersion["2.6.4"]!!.state)
        assertEquals(TargetState.DEVELOPMENT, byVersion["3.0.0"]!!.state)
        assertEquals(TargetState.PLANNED, byVersion["2.6.5"]!!.state)
        assertEquals("Fixes", byVersion["2.6.5"]!!.title)
        val all = releases.findAll().associateBy { it.version }
        assertEquals(StageKind.FINAL, all["2.6.4"]!!.stage)
        assertEquals(StageKind.RC, all["3.0.0"]!!.stage)
        assertEquals(0, all["3.0.0"]!!.stageNumber)
        assertEquals(StageKind.BETA, all["3.0.0-beta4"]!!.stage)
        assertEquals(4, all["3.0.0-beta4"]!!.stageNumber)
        assertEquals(ReleaseStatus.DELETED, all["2.6.5"]!!.status)
        assertNull(all["3.0.0-dev.9"]!!.targetId)
        assertNull(all["2.5.3-evo"]!!.targetId)
        // Not again
        targets.deleteAll()
        defaults.create()
        assertEquals(0, targets.count())
    }
}
