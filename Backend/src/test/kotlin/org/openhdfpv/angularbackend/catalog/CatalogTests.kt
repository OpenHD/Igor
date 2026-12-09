package org.openhdfpv.angularbackend.catalog

import com.fasterxml.jackson.databind.JsonNode
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.storage.sha256
import org.springframework.beans.factory.annotation.Autowired
import org.tukaani.xz.LZMA2Options
import org.tukaani.xz.XZOutputStream
import java.io.ByteArrayOutputStream
import java.time.Duration
import java.time.Instant
import java.util.UUID
import java.util.zip.GZIPOutputStream
import kotlin.random.Random
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class CatalogTests : ApiTest() {
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var worker: CatalogWorker
    @Autowired lateinit var jobs: CatalogJobs
    @Autowired lateinit var files: ReleaseFileRepository
    @Autowired lateinit var images: BuildImagesRepository
    private val main get() = memory.bucket("main")
    /** Somewhat compressible, larger than one part */
    private val image = ByteArray((UploadService.PART + 1_000_000).toInt()) { (it / 1000 % 7).toByte() }.also { Random(1).nextBytes(it, 0, 1000) }

    private fun xz(bytes: ByteArray) = ByteArrayOutputStream().also { out -> XZOutputStream(out, LZMA2Options(0)).use { it.write(bytes) } }.toByteArray()
    private fun gz(bytes: ByteArray) = ByteArrayOutputStream().also { out -> GZIPOutputStream(out).use { it.write(bytes) } }.toByteArray()

    @BeforeEach
    fun setup() {
        wipe.all()
        storage("main", "PRIMARY")
    }

    private fun meta(version: String, channel: String, device: String? = "raspberry-pi-5") = mapOf(
        "version" to version, "channel" to channel, "device" to device, "name" to "OpenHD $version", "description" to "Test")

    /** Uploads in parts like the admin pages do */
    private fun upload(filename: String, bytes: ByteArray, version: String = "1.0", channel: String = "RELEASE", device: String? = "raspberry-pi-5"): String {
        val (status, ticket) = send("POST", "/api/catalog/uploads", admin, jsonOf("file" to meta(version, channel, device), "filename" to filename, "size" to bytes.size))
        assertEquals(200, status, ticket.toString())
        val id = ticket["fileId"].asText()
        val part = ticket["partSize"].asLong().toInt()
        for (n in 0 until ticket["parts"].asInt()) {
            val chunk = bytes.copyOfRange(n * part, minOf(bytes.size, (n + 1) * part))
            assertEquals(204, sendBytes("PUT", "/api/catalog/uploads/$id/parts/${n + 1}", admin, chunk))
        }
        assertEquals(200, send("POST", "/api/catalog/uploads/$id/finish", admin).first)
        return id
    }

    private fun feed(tester: String? = null): JsonNode =
        send("GET", "/api/imagewriter/catalog", null, headers = tester?.let { mapOf("X-Igor-Tester" to it) } ?: emptyMap()).second
    private fun names(feed: JsonNode) = feed["images"].map { it["url"].asText().substringAfterLast('/') }.toSet()
    private fun entry(id: String) = send("GET", "/api/catalog/entries", admin).second.single { it["id"].asText() == id }

    private fun tester(): String {
        val code = send("POST", "/api/tester-team/invites", admin, jsonOf("label" to "ImageWriter")).second["code"].asText()
        return send("POST", "/api/tester/join", null, jsonOf("code" to code, "name" to "Tess")).second["token"].asText()
    }

    @Test
    fun `an upload is checked, published and offered`() {
        val packed = xz(image)
        val id = upload("openhd-1.0-pi5.img.xz", packed)
        val e = entry(id)
        assertEquals("READY", e["state"].asText())
        assertEquals("PUBLISHED", e["releaseStatus"].asText())
        assertEquals(sha256(packed.inputStream()), e["sha256"].asText())
        assertEquals(image.size.toLong(), e["extractSize"].asLong())
        assertEquals(sha256(image.inputStream()), e["extractSha256"].asText())

        val shown = feed()["images"].single()
        assertEquals("stable", shown["channel"].asText())
        assertEquals("raspberry-pi", shown["manufacturer"].asText())
        assertEquals("Raspberry Pi 5", shown["board_name"].asText())
        assertEquals(sha256(image.inputStream()), shown["extract_sha256"].asText())
        assertEquals(packed.size.toLong(), shown["image_download_size"].asLong())
        assertTrue(feed()["devices"].any { it["slug"].asText() == "x20" })

        val path = shown["url"].asText().substringAfter("$port")
        val (status, location) = redirect(path)
        assertEquals(302, status)
        assertTrue(location!!.startsWith("https://main.invalid/release/1.0/"))
        assertEquals(1, entry(id)["downloads"].asLong())
        assertEquals(404, redirect(path.replaceAfterLast('/', "other.img.xz")).first)
    }

    @Test
    fun `parts must fit`() {
        val (_, ticket) = send("POST", "/api/catalog/uploads", admin, jsonOf("file" to meta("1.1", "RELEASE"), "filename" to "a.img", "size" to 100))
        val id = ticket["fileId"].asText()
        assertEquals(400, sendBytes("PUT", "/api/catalog/uploads/$id/parts/1", admin, ByteArray(99)))
        assertEquals(400, sendBytes("PUT", "/api/catalog/uploads/$id/parts/2", admin, ByteArray(100)))
        assertEquals(409, send("POST", "/api/catalog/uploads/$id/finish", admin).first)
        assertEquals(204, send("DELETE", "/api/catalog/uploads/$id", admin).first)
        assertTrue(send("GET", "/api/catalog/entries", admin).second.isEmpty)
    }

    @Test
    fun `development builds only with an invitation`() {
        upload("stable.img.gz", gz(image), "1.0", "RELEASE")
        upload("nightly.img.gz", gz(image), "1.1-nightly", "NIGHTLY")
        upload("testing.img.gz", gz(image), "1.1-rc1", "TESTING")
        assertEquals(setOf("stable.img.gz"), names(feed()))
        assertEquals(setOf("stable.img.gz"), names(feed("not-a-token")))
        val token = tester()
        val all = feed(token)
        assertEquals(setOf("stable.img.gz", "nightly.img.gz", "testing.img.gz"), names(all))
        assertEquals("Tess", all["tester"]["name"].asText())
        assertEquals(setOf("stable", "development", "testing"), all["images"].map { it["channel"].asText() }.toSet())
    }

    @Test
    fun `mirrors get every file and take over when the primary fails`() {
        val id = upload("m.img", image)
        storage("mirror", "MIRROR")
        worker.run()
        val copies = entry(id)["copies"]
        assertEquals(setOf("main" to "OK", "mirror" to "OK"), copies.map { it["location"].asText() to it["state"].asText() }.toSet())
        assertEquals(image.size, memory.bucket("mirror").files.values.single().size)
        // Older ImageWriters know both addresses
        val legacy = images.findById(files.findById(UUID.fromString(id)).get().imageId!!).get()
        assertEquals(2, legacy.urls.size)

        // A primary that is switched off is not offered
        val mainId = send("GET", "/api/storage", admin).second.single { it["name"].asText() == "main" }["id"].asText()
        send("PUT", "/api/storage/$mainId", admin, jsonOf("name" to "main", "endpoint" to "https://s3.invalid", "bucket" to "main",
            "publicUrl" to "https://main.invalid", "accessKey" to "k", "role" to "MIRROR", "enabled" to false))
        val path = feed()["images"].single()["url"].asText().substringAfter("$port")
        assertTrue(redirect(path).second!!.startsWith("https://mirror.invalid/"))
    }

    @Test
    fun `a failing mirror is tried again later`() {
        val id = upload("f.img", image)
        storage("mirror", "MIRROR")
        memory.broken += "mirror"
        worker.run()
        val failed = entry(id)["copies"].single { it["location"].asText() == "mirror" }
        assertEquals("FAILED", failed["state"].asText())
        assertTrue(failed["message"].asText().contains("cannot be reached"))
        memory.broken.clear()
        worker.run() // not yet: only after an hour
        assertEquals("FAILED", entry(id)["copies"].single { it["location"].asText() == "mirror" }["state"].asText())
    }

    @Test
    fun `rules trash old files, pinned ones stay, the trash is emptied later`() {
        val ids = (1..4).map { upload("n$it.img", image.copyOf(1000), "2.$it", "NIGHTLY") }
        send("POST", "/api/catalog/rules", admin, jsonOf("channel" to "NIGHTLY", "device" to "raspberry-pi-5", "keepCount" to 1, "keepDays" to 0))
        send("POST", "/api/catalog/files/${ids[0]}/pin", admin, jsonOf("pinned" to true))
        val planned = send("GET", "/api/catalog/rules/plan", admin).second.map { it["fileId"].asText() }.toSet()
        assertEquals(setOf(ids[1], ids[2]), planned)
        assertEquals(2, send("POST", "/api/catalog/rules/apply", admin).second["trashed"].asInt())
        val token = tester()
        assertEquals(setOf("n1.img", "n4.img"), names(feed(token)))

        // Taken back from the trash
        assertEquals(200, send("POST", "/api/catalog/files/${ids[1]}/restore", admin).first)
        assertEquals(setOf("n1.img", "n2.img", "n4.img"), names(feed(token)))
        assertEquals(4, main.files.size)

        // Only from the trash, and then from all storage
        assertEquals(409, send("DELETE", "/api/catalog/files/${ids[3]}", admin).first)
        assertEquals(204, send("DELETE", "/api/catalog/files/${ids[2]}", admin).first)
        assertEquals(3, main.files.size)
        assertFalse(send("GET", "/api/catalog/entries", admin).second.any { it["id"].asText() == ids[2] })

        // Rules again put n2 into the trash, the nightly job empties it after two weeks
        jobs.run(Instant.now())
        assertEquals(3, main.files.size)
        jobs.run(Instant.now() + Duration.ofDays(15))
        assertEquals(2, main.files.size)
    }

    @Test
    fun `files are taken over from an old bucket, which stays as it is`() {
        val old = storage("oldbucket", "SOURCE")
        val packed = gz(image)
        memory.bucket("oldbucket").files["Downloader/release/OpenHD-image-pi-old.img.gz"] = packed
        memory.bucket("oldbucket").files["Downloader/release/bad name.img"] = ByteArray(5)
        val listed = send("GET", "/api/catalog/storage/$old/objects?prefix=Downloader/", admin).second
        assertEquals(2, listed.size())
        assertFalse(listed.first()["taken"].asBoolean())

        assertEquals(400, send("POST", "/api/catalog/adopt", admin, jsonOf("locationId" to old, "key" to "Downloader/release/bad name.img",
            "file" to meta("2.6.4", "RELEASE"))).first)
        assertEquals(200, send("POST", "/api/catalog/adopt", admin, jsonOf("locationId" to old, "key" to "Downloader/release/OpenHD-image-pi-old.img.gz",
            "file" to meta("2.6.4", "RELEASE", "raspberry-pi-2-4"))).first)
        val shown = feed()["images"].single()
        assertEquals(sha256(image.inputStream()), shown["extract_sha256"].asText())
        assertEquals("raspberry-pi-2-4", shown["platform"].asText())
        // Downloaded from the primary, not from the old bucket
        assertTrue(redirect(shown["url"].asText().substringAfter("$port")).second!!.startsWith("https://main.invalid/release/2.6.4/"))
        assertTrue(send("GET", "/api/catalog/storage/$old/objects", admin).second.any { it["taken"].asBoolean() })

        // Deleting it for good leaves the old bucket alone
        val id = shown["id"].asText()
        send("POST", "/api/catalog/files/$id/trash", admin)
        send("DELETE", "/api/catalog/files/$id", admin)
        assertEquals(0, main.files.size)
        assertEquals(2, memory.bucket("oldbucket").files.size)
    }

    @Test
    fun `older images keep the day they were released`() {
        val old = storage("oldbucket", "SOURCE")
        memory.bucket("oldbucket").files["Downloader/release/OpenHD-image-x20-old.img.gz"] = gz(image)
        val file = meta("2.4.1", "RELEASE", "x20") + ("releaseDate" to "2023-06-30")
        assertEquals(400, send("POST", "/api/catalog/adopt", admin, jsonOf("locationId" to old, "key" to "Downloader/release/OpenHD-image-x20-old.img.gz",
            "file" to file + ("releaseDate" to java.time.LocalDate.now().plusDays(2).toString()))).first)
        assertEquals(200, send("POST", "/api/catalog/adopt", admin, jsonOf("locationId" to old, "key" to "Downloader/release/OpenHD-image-x20-old.img.gz",
            "file" to file)).first)
        upload("OpenHD-image-x20-new.img.gz", gz(image), version = "2.7.0", device = "x20")
        val shown = feed()["images"]
        assertEquals(listOf("2.7.0", "2.4.1"), shown.map { it["version"].asText() })
        assertEquals("2023-06-30", shown[1]["release_date"].asText())
        assertEquals(java.time.LocalDate.now(java.time.ZoneOffset.UTC).toString(), shown[0]["release_date"].asText())
    }

    @Test
    fun `a file deleted for good from a draft can be uploaded again`() {
        // Keeps the release a draft, as in a long import: a second file of it is still being uploaded
        send("POST", "/api/catalog/uploads", admin, jsonOf("file" to meta("3.0", "RELEASE", "x20"), "filename" to "OpenHD-image-x20-other.img", "size" to image.size))
        val first = upload("OpenHD-image-x20-again.img", image, version = "3.0", device = "x20")
        val release = entry(first)["releaseId"].asText()
        assertEquals("DRAFT", entry(first)["releaseStatus"].asText())
        send("POST", "/api/catalog/files/$first/trash", admin)
        assertEquals(204, send("DELETE", "/api/catalog/files/$first", admin).first)
        val second = upload("OpenHD-image-x20-again.img", image, version = "3.0", device = "x20")
        assertEquals(release, entry(second)["releaseId"].asText())
    }

    @Test
    fun `files from before are found in storage`() {
        val id = upload("before.img", image)
        storage("mirror", "MIRROR")
        memory.bucket("mirror").files[files.findById(UUID.fromString(id)).get().objectKey] = image
        wipeCopies()
        worker.run()
        assertEquals(setOf("main", "mirror"), entry(id)["copies"].map { it["location"].asText() }.toSet())
    }

    @Autowired lateinit var copies: FileCopyRepository
    private fun wipeCopies() = copies.deleteAll()

    @Test
    fun `unknown formats are offered without an image checksum`() {
        val id = upload("tool.7z", image.copyOf(100))
        val e = entry(id)
        assertEquals("READY", e["state"].asText())
        assertEquals("", e["extractSha256"].asText())
        assertNotNull(e["message"].textValue())
    }

    @Test
    fun `only admins use the catalog, everybody reads the feed and devices`() {
        for (path in listOf("/api/catalog/entries", "/api/catalog/rules")) {
            assertEquals(401, send("GET", path, null).first)
            assertEquals(403, send("GET", path, user).first)
        }
        assertEquals(200, send("GET", "/api/imagewriter/catalog", null).first)
        assertEquals(200, send("GET", "/api/devices", null).first)
        assertEquals(403, send("POST", "/api/catalog/devices", user, jsonOf("slug" to "x")).first)
    }

    @Test
    fun `devices in use keep their slug`() {
        upload("dev.img", image.copyOf(10), device = "rock5b")
        val rock = send("GET", "/api/devices", null).second.single { it["slug"].asText() == "rock5b" }
        val change = jsonOf("slug" to "rock-5b", "name" to "ROCK 5B", "manufacturer" to "radxa", "manufacturerName" to "Radxa")
        assertEquals(409, send("PUT", "/api/catalog/devices/${rock["id"].asText()}", admin, change).first)
        assertEquals(409, send("DELETE", "/api/catalog/devices/${rock["id"].asText()}", admin).first)
        val made = send("POST", "/api/catalog/devices", admin, jsonOf("slug" to "new-board", "name" to "New", "manufacturer" to "other", "manufacturerName" to "Other"))
        assertEquals(200, made.first)
        assertEquals(204, send("DELETE", "/api/catalog/devices/${made.second["id"].asText()}", admin).first)
        assertNull(send("GET", "/api/devices", null).second.firstOrNull { it["slug"].asText() == "new-board" })
    }
}

