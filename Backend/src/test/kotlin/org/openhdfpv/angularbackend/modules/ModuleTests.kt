package org.openhdfpv.angularbackend.modules

import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.openhdfpv.angularbackend.storage.sha256
import org.openhdfpv.angularbackend.tester.InviteRequest
import org.openhdfpv.angularbackend.tester.JoinRequest
import org.openhdfpv.angularbackend.tester.TesterInviteRepository
import org.openhdfpv.angularbackend.tester.TesterRepository
import org.openhdfpv.angularbackend.tester.TesterService
import org.openhdfpv.angularbackend.user.Role
import org.springframework.beans.factory.annotation.Autowired
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The tester module can be switched off at runtime, and the core goes on without it */
class ModuleTests : ApiTest() {
    @Autowired lateinit var settings: ModuleSettingRepository
    @Autowired lateinit var modules: Modules
    @Autowired lateinit var testers: TesterService
    @Autowired lateinit var testerRepo: TesterRepository
    @Autowired lateinit var invites: TesterInviteRepository
    @Autowired lateinit var releases: ReleaseRepository
    @Autowired lateinit var wipe: Wipe
    private val owner get() = tokenOf("o", Role.OWNER)
    private val content = "installer!".toByteArray()

    @BeforeEach
    fun setup() { settings.deleteAll(); modules.forget(); wipe.all(); invites.deleteAll(); testerRepo.deleteAll() }

    @AfterEach
    fun on() { settings.deleteAll(); modules.forget() }

    private fun tester(): Map<String, String> {
        testers.invite(InviteRequest("Forum"), "admin")
        return mapOf("X-Igor-Tester" to testers.join(JoinRequest(invites.findAll().first().code, "Tess")).token)
    }

    private fun switch(on: Boolean, token: String? = owner) = send("PUT", "/api/modules/tester", token, """{"enabled":$on}""").first

    private fun published(version: String, channel: String) {
        val ci = send("POST", "/api/ci-tokens", admin, """{"name":"t-$version","channels":["NIGHTLY","TESTING","RELEASE"]}""").second["token"].asText()
        val id = send("POST", "/api/ci/releases", ci, """{"version":"$version","channel":"$channel","product":"imagewriter"}""").second["id"].asText()
        val name = "iw-$version.exe"
        assertEquals(200, send("POST", "/api/ci/releases/$id/files", ci,
            jsonOf("filename" to name, "size" to content.size, "sha256" to sha256(content.inputStream()), "device" to "imagewriter-windows")).first)
        memory.bucket("main").files[releases.findById(UUID.fromString(id)).get().files.single { it.filename == name }.objectKey] = content
        assertEquals(200, send("POST", "/api/ci/releases/$id/publish", ci).first)
    }

    @Test
    fun `everyone sees what is on, only owners switch`() {
        assertEquals(listOf("tester" to true), send("GET", "/api/modules", null).second.map { it["id"].asText() to it["enabled"].asBoolean() })
        assertEquals(401, switch(false, null))
        assertEquals(403, switch(false, admin))
        assertEquals(404, send("PUT", "/api/modules/nothing", owner, """{"enabled":false}""").first)
        assertEquals(200, switch(false))
        val seen = send("GET", "/api/modules", null).second[0]
        assertFalse(seen["enabled"].asBoolean())
        // Who switched it is not for everyone
        assertTrue(seen["changedBy"].isNull)
        assertEquals("o", send("GET", "/api/modules", admin).second[0]["changedBy"].asText())
    }

    @Test
    fun `off, the tester API is gone and its data stays, on again it is back`() {
        val t = tester()
        assertEquals(200, send("GET", "/api/tester/entries", null, headers = t).first)
        assertEquals(200, switch(false))
        val (status, body) = send("GET", "/api/tester/entries", null, headers = t)
        assertEquals(404, status)
        assertEquals("module_off", body["error"].asText())
        assertEquals(404, send("GET", "/api/tester/versions", null).first)
        assertEquals(404, send("GET", "/api/tester-team/invites", admin).first)
        assertEquals(404, send("POST", "/api/tester/join", null, """{"code":"x","name":"y"}""").first)
        // Spelled differently, as Spring would still find it
        for (path in listOf("/api/%74ester/entries", "/api//tester/entries", "/api/tester;x=1/entries"))
            assertEquals(404, send("GET", path, null, headers = t).first.let { if (it == 400) 404 else it }, path)
        // Diagnostic reports come from anyone: the team keeps them
        assertEquals(200, send("GET", "/api/tester-team/reports", admin).first)
        assertEquals(404, send("GET", "/api/tester-team/reportsx", admin).first)
        assertEquals(1, testerRepo.count())
        assertEquals(200, switch(true))
        assertEquals(200, send("GET", "/api/tester/entries", null, headers = t).first)
        assertEquals(1, send("GET", "/api/tester-team/invites", admin).second.size())
    }

    @Test
    fun `off, an invitation no longer opens testing and nightly builds`() {
        storage("main", "PRIMARY")
        published("4.2.12", "RELEASE")
        published("4.2.30", "NIGHTLY")
        val t = tester()
        fun app() = send("GET", "/api/apps/imagewriter?channel=development", null, headers = t).second
        fun catalog() = send("GET", "/api/imagewriter/catalog", null, headers = t).second
        assertEquals("4.2.30", app()["latest"]["version"].asText())
        assertEquals("Tess", catalog()["tester"]["name"].asText())

        assertEquals(200, switch(false))
        assertEquals("4.2.12", app()["latest"]["version"].asText())
        assertEquals("stable", app()["channel"].asText())
        assertTrue(catalog()["tester"].isNull)
    }
}
