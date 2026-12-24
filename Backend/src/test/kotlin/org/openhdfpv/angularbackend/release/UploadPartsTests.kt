package org.openhdfpv.angularbackend.release

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.storage.sha256
import org.springframework.beans.factory.annotation.Autowired
import java.io.File
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Large files of CI go to storage in parts, each with its own permission and checksum */
class UploadPartsTests : ApiTest() {
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var wipe: Wipe
    private lateinit var ci: String
    private val size = ReleaseService.PART * 2 + 5
    private val sha = "a".repeat(64)

    @BeforeEach
    fun setup() {
        wipe.all()
        ci = send("POST", "/api/ci-tokens", admin, """{"name":"t","channels":["NIGHTLY","TESTING"]}""").second["token"].asText()
    }
    private fun release(version: String) = send("POST", "/api/ci/releases", ci, jsonOf("version" to version, "channel" to "NIGHTLY", "build" to "1")).second["id"].asText()
    private fun add(id: String, name: String, parts: Boolean, size: Long = this.size) = send("POST", "/api/ci/releases/$id/files", ci,
        jsonOf("filename" to name, "size" to size, "sha256" to sha, "extractSize" to 1, "extractSha256" to sha, "name" to "x", "device" to "x20", "build" to "1", "parts" to parts))
        .also { assertEquals(200, it.first, it.second.toString()) }.second

    @Test
    fun `a large file comes in parts and is not read again, small files and older scripts send it in one piece`() {
        storage("main", "PRIMARY"); val bucket = memory.bucket("main")
        val id = release("3.0.0-dev.1")
        assertTrue(add(id, "old.img.xz", parts = false).let { it["upload"]["url"].isTextual && it["parts"].isNull })
        assertTrue(add(id, "small.img.xz", parts = true, size = 10)["upload"]["url"].isTextual)
        val f = add(id, "big.img.xz", parts = true)
        assertTrue(f["upload"].isNull); assertEquals(3, f["parts"].asInt()); assertEquals(ReleaseService.PART, f["partSize"].asLong())
        val file = f["file"]["id"].asText(); val base = "/api/ci/releases/$id/files/$file"
        val last = send("POST", "$base/parts/3", ci, jsonOf("sha256" to sha))
        assertEquals(200, last.first); assertTrue("part=3&size=5" in last.second["url"].asText()); assertEquals(sha, last.second["headers"]["sum"].asText())
        for (bad in listOf(0, 4)) assertEquals(400, send("POST", "$base/parts/$bad", ci, jsonOf("sha256" to sha)).first)
        assertEquals(400, send("POST", "$base/parts/1", ci, jsonOf("sha256" to "x")).first)
        assertEquals(401, send("POST", "$base/parts/1", null, jsonOf("sha256" to sha)).first)
        val publish = { send("POST", "/api/ci/releases/$id/publish", ci, jsonOf("files" to listOf(file))).first }
        assertEquals(409, publish(), "not finished yet")

        val stored = releases.findById(UUID.fromString(id)).get().files.single { it.filename == "big.img.xz" }
        assertEquals(400, send("POST", "$base/finish", ci, jsonOf("parts" to listOf(mapOf("etag" to "e", "sha256" to sha)))).first)
        for ((n, length) in listOf(1 to ReleaseService.PART, 2 to ReleaseService.PART, 3 to 5L))
            bucket.putPart(stored.objectKey, stored.uploadId!!, n, ByteArray(length.toInt()).inputStream(), length)
        // Storage put it together, but the answer never came: asked again it is fine
        bucket.finishParts(stored.objectKey, stored.uploadId!!, listOf("etag1", "etag2", "etag3"))
        val done = send("POST", "$base/finish", ci, jsonOf("parts" to (1..3).map { mapOf("etag" to "etag$it", "sha256" to sha) }))
        assertEquals(204, done.first, done.second.toString())
        val before = bucket.inspected
        assertEquals(200, publish())
        assertEquals(before, bucket.inspected)
        releases.findById(UUID.fromString(id)).get().files.single { it.filename == "big.img.xz" }.let { assertEquals(FileState.READY, it.state); assertNull(it.uploadId) }
        assertEquals(409, send("POST", "$base/parts/1", ci, jsonOf("sha256" to sha)).first)
    }

    /** RUSTFS=http://127.0.0.1:9000 with the keys igor-test / igor-test-secret */
    @Test
    @EnabledIfEnvironmentVariable(named = "RUSTFS", matches = "http://127.0.0.1.*")
    fun `the script sends a file to a real S3 server in parts`() {
        val s = System.getenv("RUSTFS")
        val made = send("POST", "/api/storage", admin, jsonOf("name" to "real", "endpoint" to s, "bucket" to "igor-parts", "publicUrl" to "$s/igor-parts",
            "accessKey" to "igor-test", "secretKey" to "igor-test-secret", "role" to "PRIMARY", "enabled" to true))
        assertEquals(200, made.first, made.second.toString())
        bucketOf().createIfMissing()
        val file = File.createTempFile("openhd-parts-", ".img")
        try {
            file.outputStream().use { o -> val r = java.util.Random(1); val b = ByteArray(1 shl 20); repeat(100) { r.nextBytes(b); o.write(b) }; o.write(7) }
            fun run(vararg env: Pair<String, String>): Pair<Int, String> {
                val p = ProcessBuilder("bash", "../ci/igor-publish.sh", "--channel", "nightly", "--version", "3.0.0-dev.2", "--device", "x20", "--build", "2", file.path)
                    .redirectErrorStream(true).also { it.environment() += mapOf("IGOR_URL" to "http://localhost:$port", "IGOR_TOKEN" to ci) + env }.start()
                val out = p.inputStream.bufferedReader().readText(); return p.waitFor() to out
            }
            val (code, out) = run()
            println(out)
            assertEquals(0, code, out); assertTrue("100 % after" in out, out)
            val stored = releases.findAll().single { it.version == "3.0.0-dev.2" }.files.single()
            assertTrue(stored.checkedParts); assertEquals(FileState.READY, stored.state)
            val sum = java.net.URI("$s/igor-parts/${stored.objectKey}").let { _ -> bucketOf().open(stored.objectKey).use { sha256(it) } }
            assertEquals(sha256(file.inputStream()), sum); assertEquals(stored.sha256, sum)

            // A part that does not fit its checksum is refused
            val id = release("3.0.0-dev.3"); val f = add(id, "big.img.xz", parts = true, size = ReleaseService.PART + 4)["file"]["id"].asText()
            val permission = send("POST", "/api/ci/releases/$id/files/$f/parts/2", ci, jsonOf("sha256" to sha256("good".byteInputStream()))).second
            val put = { body: String ->
                val r = java.net.http.HttpRequest.newBuilder(java.net.URI(permission["url"].asText())).PUT(java.net.http.HttpRequest.BodyPublishers.ofString(body))
                permission["headers"].properties().forEach { (k, v) -> r.header(k, v.asText()) }
                http.send(r.build(), java.net.http.HttpResponse.BodyHandlers.ofString()).statusCode()
            }
            assertTrue(put("evil") in 400..499); assertEquals(200, put("good"))
        } finally { file.delete() }
    }

    @Autowired lateinit var storages: org.openhdfpv.angularbackend.storage.StorageService
    private fun bucketOf() = storages.bucket(storages.primary()!!)
}
