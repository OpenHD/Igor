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
}
