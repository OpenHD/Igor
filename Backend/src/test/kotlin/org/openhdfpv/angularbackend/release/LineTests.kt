package org.openhdfpv.angularbackend.release

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.CatalogService
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository
import org.openhdfpv.angularbackend.storage.sha256
import org.springframework.beans.factory.annotation.Autowired
import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Release lines: the stable one and the next big release side by side, each with its own versions */
class LineTests : ApiTest() {
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var lines: ReleaseLineRepository
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var defaults: DefaultLines
    @Autowired lateinit var settings: ReleaseSettingsRepository
    @Autowired lateinit var catalog: CatalogService
    @Autowired lateinit var apps: AppRepository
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

    private fun line(slug: String, name: String, status: String, branch: String? = null, prefix: String = slug) =
        send("POST", "/api/release-lines", admin, jsonOf("slug" to slug, "name" to name, "prefix" to prefix, "status" to status, "branch" to branch))

    private fun create(version: String, channel: String = "NIGHTLY", branch: String? = null) =
        send("POST", "/api/ci/releases", ci, jsonOf("version" to version, "channel" to channel, "branch" to branch))

    private fun published(version: String, channel: String = "NIGHTLY", device: String = "raspberry-pi-5", branch: String? = null): String {
        val r = create(version, channel, branch)
        assertEquals(200, r.first, r.second.toString())
        val id = r.second["id"].asText()
        val file = "openhd-$version-$device.img.xz"
        assertEquals(200, send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to file, "size" to 10, "sha256" to sha,
            "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "device" to device)).first)
        main.files[releases.findById(UUID.fromString(id)).get().files.single { it.filename == file }.objectKey] = content
        assertEquals(200, send("POST", "/api/ci/releases/$id/publish", ci).first)
        return id
    }

    private fun lineOf(id: String) = releases.findById(UUID.fromString(id)).get().line

    @Test
    fun `versions find their line by prefix, the longest one first`() {
        assertEquals(200, line("2.6", "2.6", "STABLE", "master").first)
        assertEquals(200, line("3.0", "3.0 Albatros", "DEVELOPMENT", "dev-release").first)
        assertEquals("3.0", lineOf(create("3.0-albatros-beta4").second["id"].asText()))
        assertEquals("3.0", lineOf(create("3.0.1").second["id"].asText()))
        assertEquals("2.6", lineOf(create("2.6.5").second["id"].asText()))
        // 3.01 is not 3.0; without a fitting prefix the branch decides
        assertNull(lineOf(create("3.01").second["id"].asText()))
        assertEquals("3.0", lineOf(create("nightly-412", branch = "dev-release").second["id"].asText()))
        assertEquals(200, line("3.0.1", "3.0.1 hotfix", "DEVELOPMENT").first)
        assertEquals("3.0.1", lineOf(create("3.0.1-rc1").second["id"].asText()))
    }

    @Test
    fun `a new line takes the versions that had none`() {
        val id = create("4.0-dev.1").second["id"].asText()
        assertNull(lineOf(id))
        val made = line("4.0", "4.0", "DEVELOPMENT")
        assertEquals(1, made.second["releases"].asInt())
        assertEquals("4.0", lineOf(id))
        // The slug stays (backport records use it), the name can change
        val lineId = made.second["id"].asText()
        assertEquals(400, send("PUT", "/api/release-lines/$lineId", admin, jsonOf("slug" to "4", "name" to "Four", "prefix" to "4.0", "status" to "DEVELOPMENT")).first)
        assertEquals(200, send("PUT", "/api/release-lines/$lineId", admin, jsonOf("slug" to "4.0", "name" to "Four", "prefix" to "4.0", "status" to "DEVELOPMENT")).first)
        assertEquals("4.0", lineOf(id))
        assertEquals(409, send("DELETE", "/api/release-lines/$lineId", admin).first)
    }

    @Test
    fun `ended lines take no more builds`() {
        line("2.4", "2.4", "ENDED")
        assertEquals(409, create("2.4.2").first)
        assertEquals(200, create("2.5.0").first)
    }

    @Test
    fun `one stable line and one line per branch`() {
        assertEquals(200, line("2.6", "2.6", "STABLE", "master").first)
        assertEquals(409, line("3.0", "3.0", "STABLE").first)
        assertEquals(409, line("3.0", "3.0", "DEVELOPMENT", "master").first)
        assertEquals(409, line("2.6b", "x", "DEVELOPMENT", prefix = "2.6").first)
        // An ended line gives up its branch, so another may have it
        assertEquals(200, line("2.4", "2.4", "ENDED", "master").first)
    }

    @Test
    fun `the next line becomes stable`() {
        line("2.6", "2.6", "STABLE", "master")
        val next = line("3.0", "3.0 Albatros", "DEVELOPMENT", "dev-release").second["id"].asText()
        // dev-release still belongs to 3.0 unless it moves to master
        assertEquals(409, send("POST", "/api/release-lines/$next/stable", admin,
            jsonOf("previous" to "MAINTENANCE", "previousBranch" to "release/2.6", "next" to mapOf("slug" to "3.1", "name" to "3.1", "branch" to "dev-release"))).first)
        val r = send("POST", "/api/release-lines/$next/stable", admin,
            jsonOf("previous" to "MAINTENANCE", "previousBranch" to "release/2.6", "branch" to "master",
                "next" to mapOf("slug" to "3.1", "name" to "3.1", "branch" to "dev-release")))
        assertEquals(200, r.first, r.second.toString())
        val bySlug = lines.findAll().associateBy { it.slug }
        assertEquals(LineStatus.STABLE, bySlug["3.0"]!!.status)
        assertEquals("master", bySlug["3.0"]!!.branch)
        assertEquals(LineStatus.MAINTENANCE, bySlug["2.6"]!!.status)
        assertEquals("release/2.6", bySlug["2.6"]!!.branch)
        assertEquals(LineStatus.DEVELOPMENT, bySlug["3.1"]!!.status)
        assertEquals("dev-release", bySlug["3.1"]!!.branch)
        // A nightly from the old stable branch now lands in 2.6 by its branch
        assertEquals("2.6", lineOf(create("nightly-7", branch = "release/2.6").second["id"].asText()))
    }

    @Test
    fun `the ImageWriter sees the lines and what to pick`() {
        line("2.6", "2.6", "STABLE", "master")
        line("3.0", "3.0 Albatros", "DEVELOPMENT", "dev-release")
        published("2.5.3", "RELEASE")
        // Ended after its last version
        line("2.5", "2.5", "ENDED")
        published("2.6.4", "RELEASE")
        // A late fix of the stable line, after 3.0 builds
        published("3.0-beta4", "TESTING")
        published("2.6.5", "RELEASE")
        val public = send("GET", "/api/imagewriter/catalog", null).second
        assertEquals(listOf("2.6.5", "2.6.4", "2.5.3"), public["images"].map { it["version"].asText() })
        assertEquals(listOf("2.6", "2.5"), public["lines"].map { it["slug"].asText() })
        val recommended = public["images"].filter { it["recommended"].asBoolean() }.map { it["version"].asText() }
        assertEquals(listOf("2.6.5"), recommended)
        val old = public["images"].single { it["version"].asText() == "2.5.3" }
        assertFalse(old["supported"].asBoolean())
        assertEquals("ended", old["line_status"].asText())
        assertEquals("2.6", public["releases"][0]["line"].asText())
    }

    @Test
    fun `retention keeps the builds of each line apart`() {
        line("2.6", "2.6", "MAINTENANCE", "release/2.6")
        line("3.0", "3.0", "DEVELOPMENT", "dev-release")
        val old = published("2.6.5-dev.1", branch = "release/2.6")
        repeat(4) { published("3.0-dev.$it", branch = "dev-release") }
        // Make everything old enough for the rule (3 newest, 30 days)
        releases.findAll().forEach { it.publishedAt = Instant.now() - Duration.ofDays(60); releases.save(it) }
        val planned = catalog.plan(Instant.now()).map { it.version }
        assertEquals(listOf("3.0-dev.0"), planned)
        assertFalse(lineOf(old) == null)
    }

    @Test
    fun `apps can stay on their line`() {
        val app = "lineapp"
        send("POST", "/api/catalog/apps", admin, jsonOf("slug" to app, "name" to "L", "platforms" to listOf(mapOf("slug" to "lineapp-win", "label" to "Windows", "os" to "windows"))))
        try {
            send("POST", "/api/release-lines", admin, jsonOf("product" to app, "slug" to "2.6", "name" to "2.6", "status" to "MAINTENANCE"))
            send("POST", "/api/release-lines", admin, jsonOf("product" to app, "slug" to "3.0", "name" to "3.0", "status" to "STABLE"))
            for (v in listOf("2.6.9", "3.0.0")) {
                val id = send("POST", "/api/ci/releases", ci, jsonOf("version" to v, "channel" to "RELEASE", "product" to app)).second["id"].asText()
                val name = "l-$v.exe"
                assertEquals(200, send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to name, "size" to 10, "sha256" to sha, "device" to "lineapp-win")).first)
                main.files[releases.findById(UUID.fromString(id)).get().files.single { it.filename == name }.objectKey] = content
                assertEquals(200, send("POST", "/api/ci/releases/$id/publish", ci).first)
            }
            assertEquals("3.0.0", send("GET", "/api/apps/$app", null).second["latest"]["version"].asText())
            val onOld = send("GET", "/api/apps/$app?line=2.6", null).second
            assertEquals("2.6.9", onOld["latest"]["version"].asText())
            assertEquals("2.6", onOld["line"].asText())
            assertEquals(listOf("3.0", "2.6"), onOld["lines"].map { it["slug"].asText() })
            assertEquals(404, send("GET", "/api/apps/$app?line=9.9", null).first)
        } finally {
            wipe.all()
            apps.findBySlug(app)?.let { apps.delete(it) }
        }
    }

    @Test
    fun `existing versions get lines once`() {
        listOf("2.4.1" to Channel.RELEASE, "2.6.4" to Channel.RELEASE, "2.6.0" to Channel.RELEASE, "3.0-albatros-beta4" to Channel.TESTING, "3.0-dev.12" to Channel.NIGHTLY)
            .forEach { (v, c) -> releases.save(Release(v, c, null, null, "test", status = ReleaseStatus.PUBLISHED, publishedAt = Instant.now())) }
        settings.save(settings.findById(1).get().also { it.linesCreated = false })
        defaults.create()
        val bySlug = lines.findAll().associateBy { it.slug }
        assertEquals(setOf("2.4", "2.6", "3.0"), bySlug.keys)
        assertEquals(LineStatus.ENDED, bySlug["2.4"]!!.status)
        assertEquals(LineStatus.STABLE, bySlug["2.6"]!!.status)
        assertEquals("master", bySlug["2.6"]!!.branch)
        assertEquals(LineStatus.DEVELOPMENT, bySlug["3.0"]!!.status)
        assertEquals("dev-release", bySlug["3.0"]!!.branch)
        assertEquals("3.0 Albatros", bySlug["3.0"]!!.name)
        assertTrue(releases.findAll().all { it.line == ReleaseLines.minor(it.version) })
        // Only once
        lines.deleteAll()
        defaults.create()
        assertTrue(lines.findAll().isEmpty())
    }

    @Test
    fun `pre-releases come before their release, beta10 after beta9`() {
        val v = org.openhdfpv.angularbackend.catalog.Versions
        assertTrue(v.compare("3.0-albatros-beta10", "3.0-albatros-beta9") > 0)
        assertTrue(v.compare("3.0.0", "3.0.0-beta4") > 0)
        assertTrue(v.compare("3.0.0-dev.5", "3.0.0") < 0)
        assertTrue(v.compare("3.0.1", "3.0.0") > 0)
        assertTrue(v.compare("2.6.5-dev.12", "2.6.5-dev.7") > 0)
        assertTrue(v.compare("2.6.5-dev.7", "2.6.4") > 0)
        val sorted = listOf("3.0.0", "3.0.0-beta10", "3.0.0-rc1", "3.0.0-beta9", "3.0.1", "2.6.4").sortedWith(v)
        assertEquals(listOf("2.6.4", "3.0.0-beta9", "3.0.0-beta10", "3.0.0-rc1", "3.0.0", "3.0.1"), sorted)
        // No cycle when a pre-release meets another suffix
        assertTrue(v.compare("3.0-beta", "3.0") < 0)
        assertTrue(v.compare("3.0", "3.0.alpha") < 0)
        assertTrue(v.compare("3.0-beta", "3.0.alpha") < 0)
    }

    @Test
    fun `the stable line recommends its release, not a beta of it`() {
        line("3.0", "3.0", "STABLE", "master")
        published("3.0.0-beta4", "RELEASE")
        published("3.0.0", "RELEASE")
        val images = send("GET", "/api/imagewriter/catalog", null).second["images"]
        assertEquals(listOf("3.0.0"), images.filter { it["recommended"].asBoolean() }.map { it["version"].asText() })
        assertEquals(listOf("3.0.0", "3.0.0-beta4"), images.map { it["version"].asText() })
    }

    @Test
    fun `an ended line that kept its branch still refuses builds by branch`() {
        line("2.4", "2.4", "ENDED", "release/2.4")
        assertEquals(409, create("nightly-413", branch = "release/2.4").first)
        // Once an active line builds from the branch, it takes them
        line("2.5", "2.5", "MAINTENANCE", "release/2.4")
        assertEquals("2.5", lineOf(create("nightly-414", branch = "release/2.4").second["id"].asText()))
    }

    @Test
    fun `a build that began before its line ended cannot finish`() {
        val lineId = line("2.6", "2.6", "MAINTENANCE", "release/2.6").second["id"].asText()
        val id = create("2.6.5-dev.1").second["id"].asText()
        assertEquals(200, send("PUT", "/api/release-lines/$lineId", admin, jsonOf("slug" to "2.6", "name" to "2.6", "prefix" to "2.6", "status" to "ENDED")).first)
        assertEquals(409, send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to "late.img.xz", "size" to 10, "sha256" to sha,
            "extractSize" to 20, "extractSha256" to sha, "name" to "Image", "device" to "x20")).first)
        assertEquals(409, send("POST", "/api/ci/releases/$id/publish", ci).first)
    }

    @Test
    fun `no line stays no line`() {
        line("3.0", "3.0", "DEVELOPMENT", "dev-release")
        val id = create("3.0-dev.1").second["id"].asText()
        assertEquals(200, send("PUT", "/api/releases/$id", admin, """{"line":""}""").first)
        // Another line changes, CI builds the same version again: it stays out
        val other = line("2.6", "2.6", "STABLE", "master").second["id"].asText()
        assertEquals(200, send("PUT", "/api/release-lines/$other", admin, jsonOf("slug" to "2.6", "name" to "2.6 stable", "prefix" to "2.6", "status" to "STABLE", "branch" to "master")).first)
        val again = create("3.0-dev.1", branch = "dev-release")
        assertEquals(200, again.first, again.second.toString())
        assertEquals(id, again.second["id"].asText())
        assertEquals("", lineOf(id))
        assertTrue(send("GET", "/api/releases/$id", admin).second["line"].asText().isEmpty())
    }

    @Test
    fun `testers see the lines that are kept up`() {
        line("2.6", "2.6", "STABLE", "master")
        line("3.0", "3.0 Albatros", "DEVELOPMENT", "dev-release")
        line("2.5", "2.5", "ENDED")
        val seen = send("GET", "/api/tester/lines", null).second
        assertEquals(listOf("2.6", "3.0"), seen.map { it["id"].asText() })
        assertEquals("2.6", seen[0]["prefix"].asText())
    }

    @Test
    fun `only admins see and change lines`() {
        assertEquals(401, send("GET", "/api/release-lines", null).first)
        assertEquals(401, send("POST", "/api/release-lines", null, "{}").first)
    }
}
