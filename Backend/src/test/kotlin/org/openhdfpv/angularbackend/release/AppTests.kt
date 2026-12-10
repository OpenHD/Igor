package org.openhdfpv.angularbackend.release

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Versions
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.storage.sha256
import org.openhdfpv.angularbackend.tester.InviteRequest
import org.openhdfpv.angularbackend.tester.JoinRequest
import org.openhdfpv.angularbackend.tester.TesterController
import org.openhdfpv.angularbackend.tester.TesterInviteRepository
import org.openhdfpv.angularbackend.tester.TesterService
import org.springframework.beans.factory.annotation.Autowired
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The ImageWriter as a product of its own: released by CI, offered to the app as an update */
class AppTests : ApiTest() {
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var testers: TesterService
    @Autowired lateinit var invites: TesterInviteRepository
    @Autowired lateinit var apps: AppRepository
    @Autowired lateinit var siteDownloads: org.openhdfpv.angularbackend.catalog.SiteDownloads
    private lateinit var ci: String
    private val content = "installer!".toByteArray()
    private val sha = sha256(content.inputStream())
    private val main get() = memory.bucket("main")

    @BeforeEach
    fun setup() {
        wipe.all()
        invites.deleteAll()
        apps.findAll().filter { it.slug != "imagewriter" }.forEach { apps.delete(it) }
        storage("main", "PRIMARY")
        ci = send("POST", "/api/ci-tokens", admin, """{"name":"t","channels":["NIGHTLY","TESTING","RELEASE"]}""").second["token"].asText()
    }

    private fun release(version: String, channel: String = "RELEASE", product: String = "imagewriter") =
        send("POST", "/api/ci/releases", ci, """{"version":"$version","channel":"$channel","product":"$product"}""")

    private fun add(id: String, filename: String, platform: String?) = send("POST", "/api/ci/releases/$id/files", ci,
        jsonOf("filename" to filename, "size" to content.size, "sha256" to sha, "device" to platform))

    private fun published(version: String, channel: String = "RELEASE", vararg files: Pair<String, String>, product: String = "imagewriter"): String {
        val id = release(version, channel, product).also { assertEquals(200, it.first, it.second.toString()) }.second["id"].asText()
        for ((name, platform) in files) {
            add(id, name, platform).also { assertEquals(200, it.first, it.second.toString()) }
            main.files[releases.findById(UUID.fromString(id)).get().files.single { it.filename == name }.objectKey] = content
        }
        assertEquals(200, send("POST", "/api/ci/releases/$id/publish", ci).first)
        return id
    }

    @Autowired lateinit var jdbc: org.springframework.jdbc.core.JdbcTemplate
    @Autowired lateinit var fixes: org.openhdfpv.angularbackend.special.SchemaFixes

    @Test
    fun `databases made before apps take installers after the start`() {
        // As Hibernate made it in existing installations
        jdbc.execute("ALTER TABLE image_release_file DROP CONSTRAINT IF EXISTS image_release_file_kind_check")
        jdbc.execute("ALTER TABLE image_release_file ADD CONSTRAINT image_release_file_kind_check CHECK (kind in ('IMAGE','UPDATE'))")
        fixes.run()
        published("4.2.1", "RELEASE", "iw-4.2.1.exe" to "imagewriter-windows")
        fixes.run() // twice does no harm
    }

    @Test
    fun `versions compare by their numbers`() {
        assertTrue(Versions.compare("4.2.117", "4.2.98") > 0)
        assertTrue(Versions.compare("4.10", "4.9.9") > 0)
        assertEquals(0, Versions.compare("4.2.1", "4.2.1"))
        assertTrue(Versions.compare("4.2", "4.2.1") < 0)
        // One order, no circles: 4.2.1a < 4.2.9 < 4.2.10
        val sorted = listOf("4.2.10", "4.2.1a", "4.2.9").sortedWith(Versions)
        assertEquals(listOf("4.2.1a", "4.2.9", "4.2.10"), sorted)
        assertTrue(Versions.compare("4.2.1a", "4.2.10") < 0 && Versions.compare("4.2.9", "4.2.10") < 0 && Versions.compare("4.2.1a", "4.2.9") < 0)
    }

    @Autowired lateinit var defaults: org.openhdfpv.angularbackend.catalog.DefaultApps
    @Autowired lateinit var settings: org.openhdfpv.angularbackend.ci.ReleaseSettingsRepository

    @Test
    fun `the ImageWriter is put in once and stays deleted when an admin removed it`() {
        val id = apps.findBySlug("imagewriter")!!.id
        assertEquals(204, send("DELETE", "/api/catalog/apps/$id", admin).first)
        defaults.create()
        assertNull(apps.findBySlug("imagewriter"))
        // A fresh database gets it
        settings.save(settings.findById(1).get().also { it.appsCreated = false })
        defaults.create()
        assertEquals(5, apps.findBySlug("imagewriter")!!.platforms.size)
    }

    @Test
    fun `app slugs fit the release column`() {
        val long = "a".repeat(61)
        assertEquals(400, send("POST", "/api/catalog/apps", admin, jsonOf("slug" to long, "name" to "Long", "repo" to "OpenHD/Long", "platforms" to emptyList<Any>())).first)
    }

    @Test
    fun `installers need a known platform of the app, but no unpacked checksum`() {
        val id = release("4.2.10").second["id"].asText()
        assertEquals(400, add(id, "a.exe", null).first)
        assertEquals(400, add(id, "a.exe", "raspberry-pi-5").first)
        assertEquals(400, add(id, "a.exe", "qopenhd-windows").first)
        assertEquals(400, release("1.0", product = "nothing").first)
        val ok = add(id, "OpenHD-ImageWriter-4.2.10.exe", "imagewriter-windows")
        assertEquals(200, ok.first, ok.second.toString())
        val file = releases.findById(UUID.fromString(id)).get().files.single()
        assertEquals(FileKind.APP, file.kind)
        assertTrue(file.objectKey.startsWith("apps/imagewriter/release/4.2.10/"))
    }

    @Test
    fun `the same version number is separate for each product`() {
        assertEquals(200, release("2.6.4", product = "openhd").first)
        assertEquals(200, release("2.6.4").first)
        assertEquals(2, releases.findAll().count { it.version == "2.6.4" })
    }

    @Test
    fun `the app gets the newest installer for each platform and stays out of the image lists`() {
        assertEquals(404, send("GET", "/api/apps/imagewriter", null).first)
        published("4.2.9", "RELEASE", "iw-4.2.9.exe" to "imagewriter-windows", "iw-4.2.9.deb" to "imagewriter-ubuntu-noble")
        published("4.2.12", "RELEASE", "iw-4.2.12.exe" to "imagewriter-windows")
        published("4.2.20", "TESTING", "iw-4.2.20.exe" to "imagewriter-windows")
        published("4.2.30", "NIGHTLY", "iw-4.2.30.exe" to "imagewriter-windows")

        val feed = send("GET", "/api/apps/imagewriter", null).second
        assertEquals("4.2.12", feed["latest"]["version"].asText())
        val platforms = feed["platforms"].associate { it["slug"].asText() to it["version"].asText() }
        assertEquals(mapOf("imagewriter-windows" to "4.2.12", "imagewriter-ubuntu-noble" to "4.2.9"), platforms)
        assertEquals(listOf("4.2.12", "4.2.9"), feed["releases"].map { it["version"].asText() })
        assertTrue(feed["platforms"][0]["url"].asText().endsWith("/download/file/" + feed["platforms"][0]["url"].asText().substringAfter("/download/file/")))

        // Update channels: without an invitation always stable
        val asked = send("GET", "/api/apps/imagewriter?channel=development", null).second
        assertEquals("stable", asked["channel"].asText())
        assertEquals(listOf("stable"), asked["channels"].map { it.asText() })
        assertEquals("4.2.12", asked["latest"]["version"].asText())
        assertEquals(400, send("GET", "/api/apps/imagewriter?channel=beta", null).first)
        // Testers choose; a channel includes the more stable ones
        service.invite(InviteRequest("Forum"), "admin")
        val tester = mapOf(TesterController.HEADER to testers.join(JoinRequest(invites.findAll().first().code, "Tess")).token)
        fun newest(channel: String) = send("GET", "/api/apps/imagewriter?channel=$channel", null, headers = tester).second
        assertEquals("4.2.12", newest("stable")["latest"]["version"].asText())
        assertEquals("4.2.20", newest("testing")["latest"]["version"].asText())
        assertEquals("4.2.30", newest("development")["latest"]["version"].asText())
        assertEquals(listOf("stable", "testing", "development"), newest("testing")["channels"].map { it.asText() })
        published("4.2.40", "RELEASE", "iw-4.2.40.exe" to "imagewriter-windows")
        assertEquals("4.2.40", newest("testing")["latest"]["version"].asText())

        // The ImageWriter reads the same in its catalog, as older versions did from the list
        val catalog = send("GET", "/api/imagewriter/catalog", null).second
        assertEquals("4.2.40", catalog["imager"]["latest_version"].asText())
        assertTrue(catalog["imager"]["url"].asText().endsWith("/apps/imagewriter"))
        assertEquals(sha, catalog["imager"]["files"]["imagewriter-windows"]["sha256"].asText())
        assertEquals(0, catalog["images"].size())
        assertEquals(0, catalog["releases"].size())
        assertNull(send("GET", "/image_lists/release", null).second["os_list"]?.firstOrNull { it.toString().contains("iw-") })
    }

    @Test
    fun `a new app needs no change to Igor, it is made in the admin pages, released by CI and offered as update`() {
        val input = """{"slug":"qopenhd","name":"QOpenHD","repo":"OpenHD/QOpenHD","icon":"bi-display","position":20,
            "platforms":[{"slug":"qopenhd-windows","label":"Windows","os":"windows","arch":"x64"},{"slug":"qopenhd-android","label":"Android","os":"android"}]}"""
        assertEquals(403, send("POST", "/api/catalog/apps", null, input).first.let { if (it == 401) 403 else it })
        val made = send("POST", "/api/catalog/apps", admin, input).also { assertEquals(200, it.first, it.second.toString()) }.second
        assertEquals(409, send("POST", "/api/catalog/apps", admin, input).first)
        // A platform belongs to one app, and is no device
        assertEquals(409, send("POST", "/api/catalog/apps", admin, input.replace("\"qopenhd\"", "\"other\"")).first)
        assertTrue(send("GET", "/api/apps", null).second.any { it["slug"].asText() == "qopenhd" })

        published("2.7.1", "RELEASE", "QOpenHD-2.7.1.apk" to "qopenhd-android", product = "qopenhd")
        val feed = send("GET", "/api/apps/qopenhd", null).second
        assertEquals("QOpenHD", feed["name"].asText())
        assertEquals("qopenhd-android", feed["platforms"][0]["slug"].asText())
        assertEquals("2.7.1", feed["platforms"][0]["version"].asText())

        // A platform with files and an app with releases stay
        val id = made["id"].asText()
        assertEquals(409, send("PUT", "/api/catalog/apps/$id", admin, input.replace(""",{"slug":"qopenhd-android","label":"Android","os":"android"}""", "")).first)
        assertEquals(200, send("PUT", "/api/catalog/apps/$id", admin, input.replace("""{"slug":"qopenhd-windows","label":"Windows","os":"windows","arch":"x64"},""", "")).first)
        assertEquals(409, send("DELETE", "/api/catalog/apps/$id", admin).first)
    }

    @Test
    fun `the website reads images and apps in one answer, released versions only, from any site`() {
        siteDownloads.forget()
        published("4.2.9", "RELEASE", "iw-4.2.9.exe" to "imagewriter-windows")
        published("4.2.30", "NIGHTLY", "iw-4.2.30.exe" to "imagewriter-windows")
        service.invite(InviteRequest("Forum"), "admin")
        val tester = mapOf(TesterController.HEADER to testers.join(JoinRequest(invites.findAll().first().code, "Tess")).token)
        val site = mapOf("Origin" to "https://openhdfpv.org")
        val (status, body) = send("GET", "/api/site/downloads", null, headers = tester + site)
        assertEquals(200, status, body.toString())
        val iw = body["apps"].single { it["slug"].asText() == "imagewriter" }
        assertEquals("4.2.9", iw["latest"]["version"].asText())
        val platforms = iw["platforms"].associate { it["slug"].asText() to it["file"] }
        assertEquals("4.2.9", platforms["imagewriter-windows"]!!["version"].asText())
        assertTrue(platforms["imagewriter-ubuntu-noble"]!!.isNull)
        // The tester header changes nothing here
        assertTrue(body["catalog"]["tester"].isNull)
        assertTrue(body["catalog"]["images"].none { it["channel"].asText() != "stable" })
        // Made once a minute: a new release shows after that, or right away once forgotten
        published("4.2.10", "RELEASE", "iw-4.2.10.exe" to "imagewriter-windows")
        assertEquals("4.2.9", send("GET", "/api/site/downloads", null).second["apps"].single { it["slug"].asText() == "imagewriter" }["latest"]["version"].asText())
        siteDownloads.forget()
        assertEquals("4.2.10", send("GET", "/api/site/downloads", null).second["apps"].single { it["slug"].asText() == "imagewriter" }["latest"]["version"].asText())
        // Any site may read it, without cookies; the rest of the API stays closed to other sites
        val r = java.net.http.HttpClient.newHttpClient().send(java.net.http.HttpRequest.newBuilder(java.net.URI("http://localhost:$port/api/site/downloads"))
            .header("Origin", "https://example.org").GET().build(), java.net.http.HttpResponse.BodyHandlers.discarding())
        assertEquals(200, r.statusCode())
        assertEquals("*", r.headers().firstValue("Access-Control-Allow-Origin").orElse(""))
        assertTrue(r.headers().firstValue("Access-Control-Allow-Credentials").isEmpty)
        assertTrue(r.headers().firstValue("Cache-Control").orElse("").contains("public"))
        val closed = java.net.http.HttpClient.newHttpClient().send(java.net.http.HttpRequest.newBuilder(java.net.URI("http://localhost:$port/api/apps"))
            .header("Origin", "https://example.org").GET().build(), java.net.http.HttpResponse.BodyHandlers.discarding())
        assertEquals(403, closed.statusCode())
    }

    private val service get() = testers
}
