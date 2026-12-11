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
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The release flow: runs apart from releases, releases with stages cut from runs, retention of runs per branch */
class FlowTests : ApiTest() {
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var targets: ReleaseTargetRepository
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var defaults: DefaultTargets
    @Autowired lateinit var settings: ReleaseSettingsRepository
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
