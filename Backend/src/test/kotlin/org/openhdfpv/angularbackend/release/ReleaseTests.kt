package org.openhdfpv.angularbackend.release

import com.fasterxml.jackson.databind.JsonNode
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.catalog.CatalogJobs
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.storage.sha256
import org.springframework.beans.factory.annotation.Autowired
import java.time.Duration
import java.time.Instant
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ReleaseTests : ApiTest() {
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var images: BuildImagesRepository
    @Autowired lateinit var jobs: CatalogJobs
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var service: ReleaseService
    private lateinit var ci: String
    private val content = "0123456789".toByteArray()
    private val sha = sha256(content.inputStream())
    private val main get() = memory.bucket("main")

    private fun token(vararg channels: Channel): JsonNode =
        send("POST", "/api/ci-tokens", admin, """{"name":"t","channels":[${channels.joinToString { "\"$it\"" }}]}""").also { assertEquals(200, it.first) }.second

    private fun create(version: String, channel: String = "NIGHTLY", token: String = ci) =
        send("POST", "/api/ci/releases", token, """{"version":"$version","channel":"$channel"}""")

    private fun add(id: String, filename: String, device: String? = null) = send("POST", "/api/ci/releases/$id/files", ci,
        jsonOf("filename" to filename, "size" to 10, "sha256" to sha, "extractSize" to 20, "extractSha256" to sha,
            "name" to "Image", "category" to if (device == null) "Pi" else "", "device" to device))

    private fun keyOf(id: String, filename: String) = releases.findById(UUID.fromString(id)).get().files.single { it.filename == filename }.objectKey

    private fun uploaded(id: String, filename: String) {
        add(id, filename).also { assertEquals(200, it.first, it.second.toString()) }
        main.files[keyOf(id, filename)] = content
    }

    private fun publish(id: String) = send("POST", "/api/ci/releases/$id/publish", ci).first

    private fun published(version: String, file: String = "$version.img.xz"): String {
        val id = create(version).second["id"].asText()
        uploaded(id, file)
        assertEquals(200, publish(id))
        return id
    }

    private fun listed(channel: String) = send("GET", "/image_lists/$channel", null).second["os_list"]
        ?.flatMap { it["subitems"].map { i -> i["url"].asText().substringAfterLast('/') } } ?: emptyList()

    @BeforeEach
    fun setup() {
        wipe.all()
        storage("main", "PRIMARY")
        ci = token(Channel.NIGHTLY)["token"].asText()
    }

    @Test
    fun `publishes to the image list`() {
        val id = create("1.0").second["id"].asText()
        uploaded(id, "openhd-1.0.img.xz")
        assertFalse("openhd-1.0.img.xz" in listed("nightly"))
        assertEquals(200, publish(id))
        assertTrue("openhd-1.0.img.xz" in listed("nightly"))
        assertEquals(409, publish(id))
        assertEquals(409, create("1.0").first)
    }

    @Test
    fun `refuses missing and damaged uploads`() {
        val id = create("1.1").second["id"].asText()
        assertEquals(400, publish(id))
        add(id, "x.img.xz")
        assertEquals(409, publish(id))
        main.files[keyOf(id, "x.img.xz")] = "0123456780".toByteArray()
        assertEquals(409, publish(id))
        main.files[keyOf(id, "x.img.xz")] = content
        assertEquals(200, publish(id))
    }

    @Test
    fun `a repeated build continues its draft`() {
        val id = create("1.2").second["id"].asText()
        assertEquals(id, create("1.2").second["id"].asText())
        uploaded(id, "y.img.xz")
        uploaded(id, "y.img.xz")
        assertEquals(1, releases.findById(UUID.fromString(id)).get().files.size)
        assertEquals(1, main.files.size)
    }

    @Test
    fun `file names are unique and harmless`() {
        published("1.3", "same.img.xz")
        val id = create("1.4").second["id"].asText()
        assertEquals(409, add(id, "SAME.img.xz").first)
        for (bad in listOf("../x", "a/b", "a b", ".hidden", "")) assertEquals(400, add(id, bad).first, bad)
        for (bad in listOf("../x", "a/b", "")) assertEquals(400, create(bad).first, bad)
    }

    @Test
    fun `devices name the group`() {
        val id = create("1.5").second["id"].asText()
        assertEquals(400, add(id, "d.img.xz", device = "no-such-board").first)
        assertEquals(200, add(id, "d.img.xz", device = "raspberry-pi-5").first)
        val file = releases.findById(UUID.fromString(id)).get().files.single()
        assertEquals("raspberry-pi-5", file.device)
        assertEquals("Raspberry Pi 5", file.category)
    }

    @Test
    fun `tokens can only publish to their channels`() {
        assertEquals(403, create("2.0", "RELEASE").first)
        val id = create("2.1").second["id"].asText()
        val other = token(Channel.TESTING)["token"].asText()
        for ((method, path) in listOf("GET" to "", "POST" to "/publish")) assertEquals(403, send(method, "/api/ci/releases/$id$path", other).first)
        assertEquals(401, send("GET", "/api/user", ci).first)
        assertEquals(401, send("GET", "/api/releases", ci).first)
        assertEquals(401, send("GET", "/api/ci-tokens", ci).first)
        assertTrue("errors" in send("POST", "/graphql", ci, """{"query":"{ images { id } }"}""").second.toString())
    }

    @Test
    fun `only admins manage tokens and releases`() {
        for (path in listOf("/api/ci-tokens", "/api/releases")) {
            assertEquals(401, send("GET", path, null).first)
            assertEquals(403, send("GET", path, user).first)
            assertEquals(200, send("GET", path, admin).first)
        }
        assertEquals(403, create("2.2", token = admin).first)
        val created = token(Channel.NIGHTLY)
        assertEquals(200, create("2.3", token = created["token"].asText()).first)
        assertFalse(created["token"].asText() in send("GET", "/api/ci-tokens", admin).second.toString())
        assertEquals(204, send("DELETE", "/api/ci-tokens/${created["id"].asText()}", admin).first)
        assertEquals(401, create("2.4", token = created["token"].asText()).first)
    }

    @Test
    fun `promotion moves the same file to another channel`() {
        val id = published("3.0")
        assertEquals(200, send("POST", "/api/releases/$id/promote", admin, """{"channel":"RELEASE"}""").first)
        assertFalse("3.0.img.xz" in listed("nightly"))
        assertTrue("3.0.img.xz" in listed("release"))
        // Not a nightly any more, so it is kept
        jobs.run(Instant.now() + Duration.ofDays(999))
        assertTrue("3.0.img.xz" in listed("release"))
    }

    @Test
    fun `deleting a release puts it into the trash first`() {
        val id = published("3.1")
        assertEquals(204, send("DELETE", "/api/releases/$id", admin).first)
        assertFalse("3.1.img.xz" in listed("nightly"))
        assertEquals(1, main.files.size)
        jobs.run(Instant.now() + Duration.ofDays(15))
        assertEquals(0, main.files.size)
        assertEquals(ReleaseStatus.DELETED, releases.findById(UUID.fromString(id)).get().status)
    }

    @Test
    fun `cleanup keeps new and the last nightlies`() {
        for (i in 1..5) published("4.$i")
        jobs.run(Instant.now() + Duration.ofDays(29))
        assertEquals(5, listed("nightly").size)
        // Into the trash: no longer offered, but still stored
        jobs.run(Instant.now() + Duration.ofDays(31))
        assertEquals(setOf("4.3.img.xz", "4.4.img.xz", "4.5.img.xz"), listed("nightly").toSet())
        assertEquals(5, main.files.size)
        memory.broken += "main"
        jobs.run(Instant.now() + Duration.ofDays(31 + 15))
        assertEquals(5, main.files.size)
        memory.broken.clear()
        jobs.run(Instant.now() + Duration.ofDays(31 + 15))
        assertEquals(3, main.files.size)
        assertEquals(3, images.findByIsDeletedFalse().count { i -> i.urls.any { it.url.startsWith("https://main.invalid/") } })
    }

    private fun build(version: String, run: String, file: String, channel: String = "NIGHTLY", branch: String? = null): String {
        val answer = send("POST", "/api/ci/releases", ci, jsonOf("version" to version, "channel" to channel, "build" to run, "branch" to branch))
        assertEquals(200, answer.first, answer.second.toString())
        val id = answer.second["id"].asText()
        val added = send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to file, "size" to 10, "sha256" to sha, "extractSize" to 20,
            "extractSha256" to sha, "name" to "Image", "device" to "x20", "build" to run))
        assertEquals(200, added.first, added.second.toString())
        main.files[keyOfFile(id, added.second["file"]["id"].asText())] = content
        assertEquals(200, publish(id))
        return id
    }

    private fun keyOfFile(id: String, file: String) =
        releases.findById(UUID.fromString(id)).get().files.single { it.id.toString() == file }.objectKey

    @Test
    fun `a new build of a published version replaces the files of the older one`() {
        val id = build("5.0", "100-1", "a-100.img.xz")
        assertTrue("a-100.img.xz" in listed("nightly"))
        assertEquals(id, build("5.0", "101-1", "a-101.img.xz"))
        assertEquals(listOf("a-101.img.xz"), listed("nightly"))
        // Without a build number a published version stays closed
        assertEquals(409, create("5.0").first)
        val view = send("GET", "/api/releases/$id", admin).second
        assertEquals(setOf("100-1" to true, "101-1" to false), view["files"].map { it["build"].asText() to it["trashed"].asBoolean() }.toSet())
    }

    @Test
    fun `branches keep their own nightlies`() {
        for (i in 1..4) build("6.$i", "r$i", "main-$i.img.xz", branch = "dev-release")
        build("6.9", "f1", "feature-1.img.xz", branch = "feature/x")
        jobs.run(Instant.now() + Duration.ofDays(31))
        assertEquals(setOf("main-2.img.xz", "main-3.img.xz", "main-4.img.xz", "feature-1.img.xz"), listed("nightly").toSet())
    }

    @Test
    fun `the next release is planned and written in Igor`() {
        val planned = send("POST", "/api/releases", admin, jsonOf("version" to "7.0", "title" to "Seven", "notes" to "# New"))
        assertEquals(200, planned.first, planned.second.toString())
        val id = planned.second["id"].asText()
        assertEquals("TESTING", planned.second["channel"].asText())
        assertEquals(409, send("POST", "/api/releases", admin, jsonOf("version" to "7.0")).first)
        val renamed = send("PUT", "/api/releases/$id", admin, jsonOf("version" to "7.0.0", "notes" to "## What is new"))
        assertEquals("7.0.0", renamed.second["version"].asText())
        assertEquals("Seven", renamed.second["title"].asText())
        // Not cleaned up like drafts CI left behind
        jobs.run(Instant.now() + Duration.ofDays(10))
        assertEquals(200, send("GET", "/api/releases/$id", admin).first)
        // CI builds into it
        ci = token(Channel.TESTING)["token"].asText()
        assertEquals(id, build("7.0.0", "1", "seven.img.xz", channel = "TESTING"))
        // Testers see which build they confirm; a new build changes it
        val tested = send("GET", "/api/tester/versions", null).second.single { it["id"].asText() == "7.0.0" }
        assertEquals("1", tested["build"].asText())
        assertEquals(id, build("7.0.0", "2", "seven-2.img.xz", channel = "TESTING"))
        assertEquals("2", send("GET", "/api/tester/versions", null).second.single { it["id"].asText() == "7.0.0" }["build"].asText())
        assertEquals(409, send("PUT", "/api/releases/$id", admin, jsonOf("version" to "7.1")).first)
        val feed = send("GET", "/api/imagewriter/catalog", null).second
        assertTrue(feed["releases"].isEmpty)
        val out = send("POST", "/api/releases/$id/promote", admin, jsonOf("channel" to "RELEASE", "reason" to "Pi 5 tested by the team"))
        assertEquals(200, out.first)
        assertEquals("Pi 5 tested by the team", out.second["overrideReason"].asText())
        val released = send("GET", "/api/imagewriter/catalog", null).second
        assertEquals("## What is new", released["releases"].single()["notes"].asText())
        assertEquals("stable", released["images"].single()["channel"].asText())
        // Released: no new builds
        assertEquals(409, send("POST", "/api/ci/releases", ci, jsonOf("version" to "7.0.0", "channel" to "TESTING", "build" to "2")).first)
    }

    @Test
    fun `manufacturers come from Igor`() {
        val feed = send("GET", "/api/imagewriter/catalog", null).second
        val openhd = feed["manufacturers"].single { it["slug"].asText() == "openhd" }
        assertEquals("openhd", openhd["icon"].asText())
        assertEquals(10, openhd["position"].asInt())
        val id = send("GET", "/api/manufacturers", null).second.single { it["slug"].asText() == "openhd" }["id"].asText()
        assertTrue(send("PUT", "/api/catalog/manufacturers/$id", null, jsonOf("slug" to "openhd", "name" to "x")).first in setOf(401, 403))
        assertEquals(400, send("PUT", "/api/catalog/manufacturers/$id", admin, jsonOf("slug" to "openhd", "name" to "OpenHD", "icon" to "https://evil")).first)
        assertEquals(200, send("PUT", "/api/catalog/manufacturers/$id", admin, jsonOf("slug" to "openhd", "name" to "OpenHD boards", "icon" to "openhd", "position" to 5)).first)
        val devices = send("GET", "/api/devices", null).second
        assertEquals("OpenHD boards", devices.single { it["slug"].asText() == "x20" }["manufacturerName"].asText())
        assertEquals(409, send("DELETE", "/api/catalog/manufacturers/$id", admin).first)
        // A device with a new manufacturer brings it along
        assertEquals(200, send("POST", "/api/catalog/devices", admin, jsonOf("slug" to "newboard", "name" to "New", "manufacturer" to "acme", "manufacturerName" to "ACME")).first)
        val acme = send("GET", "/api/manufacturers", null).second.single { it["slug"].asText() == "acme" }
        assertEquals("more", acme["icon"].asText())
        // Leaves the shared database as it was
        val board = send("GET", "/api/devices", null).second.single { it["slug"].asText() == "newboard" }["id"].asText()
        assertEquals(204, send("DELETE", "/api/catalog/devices/$board", admin).first)
        assertEquals(204, send("DELETE", "/api/catalog/manufacturers/${acme["id"].asText()}", admin).first)
        assertEquals(200, send("PUT", "/api/catalog/manufacturers/$id", admin, jsonOf("slug" to "openhd", "name" to "OpenHD Hardware", "icon" to "openhd", "position" to 10)).first)
    }

    @Test
    fun `each build job publishes its own files`() {
        val id = send("POST", "/api/ci/releases", ci, jsonOf("version" to "8.0", "channel" to "NIGHTLY", "build" to "9-1")).second["id"].asText()
        val ids = listOf("pi.img.xz", "x20.img.xz").map { f ->
            send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to f, "size" to 10, "sha256" to sha, "extractSize" to 20,
                "extractSha256" to sha, "name" to "Image", "category" to "Pi", "build" to "9-1")).second["file"]["id"].asText()
        }
        main.files[keyOf(id, "pi.img.xz")] = content
        // The x20 job is still building
        assertEquals(409, publish(id))
        assertEquals(200, send("POST", "/api/ci/releases/$id/publish", ci, jsonOf("files" to listOf(ids[0]))).first)
        assertEquals(listOf("pi.img.xz"), listed("nightly"))
        main.files[keyOf(id, "x20.img.xz")] = content
        assertEquals(200, send("POST", "/api/ci/releases/$id/publish", ci, jsonOf("files" to listOf(ids[1]))).first)
        assertEquals(setOf("pi.img.xz", "x20.img.xz"), listed("nightly").toSet())
        // Same build: nothing replaced, and nothing listed twice
        assertEquals(2, listed("nightly").size)
    }

    @Test
    fun `the jobs of one build complete a stable release`() {
        ci = token(Channel.RELEASE)["token"].asText()
        fun job(file: String): Int {
            val release = send("POST", "/api/ci/releases", ci, jsonOf("version" to "9.0", "channel" to "RELEASE", "build" to "20-1"))
            assertEquals(200, release.first, release.second.toString())
            val id = release.second["id"].asText()
            val added = send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to file, "size" to 10, "sha256" to sha, "extractSize" to 20,
                "extractSha256" to sha, "name" to "Image", "category" to "Pi", "build" to "20-1"))
            assertEquals(200, added.first, added.second.toString())
            val fileId = added.second["file"]["id"].asText()
            main.files[keyOfFile(id, fileId)] = content
            return send("POST", "/api/ci/releases/$id/publish", ci, jsonOf("files" to listOf(fileId))).first
        }
        assertEquals(200, job("pi9.img.xz"))
        // The first job made it public; the second one of the same build still gets in
        assertEquals(200, job("x20-9.img.xz"))
        assertEquals(setOf("pi9.img.xz", "x20-9.img.xz"), listed("release").toSet())
        // Another build does not
        assertEquals(409, send("POST", "/api/ci/releases", ci, jsonOf("version" to "9.0", "channel" to "RELEASE", "build" to "21-1")).first)
    }

    @Test
    fun `a replaced build does not reopen a stable release`() {
        val id = build("5.3", "A", "a-5.3.img.xz")
        build("5.3", "B", "b-5.3.img.xz")
        assertEquals(200, send("POST", "/api/releases/$id/promote", admin, jsonOf("channel" to "RELEASE", "reason" to "tested by the team")).first)
        ci = token(Channel.RELEASE)["token"].asText()
        val again = { run: String -> send("POST", "/api/ci/releases", ci, jsonOf("version" to "5.3", "channel" to "RELEASE", "build" to run)).first }
        assertEquals(409, again("A"))
        // The build on offer may still bring its remaining jobs
        assertEquals(200, again("B"))
    }

    @Test
    fun `a new build may keep the file name`() {
        val id = build("5.1", "100-1", "same.img.xz")
        assertEquals(id, build("5.1", "101-1", "same.img.xz"))
        assertEquals(listOf("same.img.xz"), listed("nightly"))
        val files = send("GET", "/api/releases/$id", admin).second["files"]
        assertEquals(setOf("100-1" to true, "101-1" to false), files.map { it["build"].asText() to it["trashed"].asBoolean() }.toSet())
        // The same build twice is still refused
        val again = send("POST", "/api/ci/releases/$id/files", ci, jsonOf("filename" to "same.img.xz", "size" to 10, "sha256" to sha, "extractSize" to 20,
            "extractSha256" to sha, "name" to "Image", "device" to "x20", "build" to "101-1"))
        assertEquals(409, again.first)
    }

    @Test
    fun `a planned release cannot move onto another of the same version`() {
        assertEquals(200, send("POST", "/api/releases", admin, jsonOf("version" to "7.5", "channel" to "TESTING")).first)
        val nightly = send("POST", "/api/releases", admin, jsonOf("version" to "7.5", "channel" to "NIGHTLY")).second["id"].asText()
        assertEquals(409, send("PUT", "/api/releases/$nightly", admin, jsonOf("channel" to "TESTING")).first)
        // Both at once is fine when the pair is free
        val moved = send("PUT", "/api/releases/$nightly", admin, jsonOf("version" to "7.6", "channel" to "TESTING"))
        assertEquals(200, moved.first, moved.second.toString())
        assertEquals("TESTING" to "7.6", moved.second["channel"].asText() to moved.second["version"].asText())
    }

    @Test
    fun `an admin upload into a planned release publishes it once checked`() {
        val id = send("POST", "/api/releases", admin, jsonOf("version" to "7.7", "channel" to "TESTING")).second["id"].asText()
        assertFalse(releases.findById(UUID.fromString(id)).get().autoPublish)
        val release = service.forUpload("7.7", Channel.TESTING, "admin")
        assertEquals(id, release.id.toString())
        assertTrue(releases.findById(UUID.fromString(id)).get().autoPublish)
    }
}
