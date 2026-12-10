package org.openhdfpv.angularbackend.storage

import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.springframework.beans.factory.annotation.Autowired
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class StorageTests : ApiTest() {
    @Autowired lateinit var locations: StorageLocationRepository
    @Autowired lateinit var box: SecretBox

    @BeforeEach
    fun clean() {
        locations.deleteAll()
        memory.broken.clear()
    }

    @Test
    fun `only admins manage storage`() {
        assertEquals(401, send("GET", "/api/storage", null).first)
        assertEquals(403, send("GET", "/api/storage", user).first)
        assertEquals(200, send("GET", "/api/storage", admin).first)
    }

    @Test
    fun `the secret key is stored encrypted and never shown`() {
        val id = storage("main", "PRIMARY")
        val shown = send("GET", "/api/storage", admin).second.single()
        assertNull(shown["secretKey"]); assertNull(shown["secretSealed"])
        assertTrue(shown["secretReadable"].asBoolean())
        val stored = locations.findAll().single()
        assertFalse(stored.secretSealed.contains("secret-main"))
        assertEquals("secret-main", box.open(stored.secretSealed))
        assertEquals(200, send("POST", "/api/storage/$id/test", admin).first)
        assertEquals("secret-main", memory.secrets["main"])
    }

    @Test
    fun `an empty secret keeps the stored one`() {
        val id = storage("main", "PRIMARY")
        val change = jsonOf("name" to "Main", "endpoint" to "https://s3.invalid", "bucket" to "main", "publicUrl" to "https://cdn.invalid",
            "accessKey" to "other", "secretKey" to "", "role" to "PRIMARY")
        assertEquals(200, send("PUT", "/api/storage/$id", admin, change).first)
        val stored = locations.findAll().single()
        assertEquals("Main", stored.name); assertEquals("other", stored.accessKey)
        assertEquals("secret-main", box.open(stored.secretSealed))
    }

    @Test
    fun `there is only one primary`() {
        val first = storage("main", "PRIMARY")
        val second = storage("second", "PRIMARY")
        val roles = send("GET", "/api/storage", admin).second.associate { it["id"].asText() to it["role"].asText() }
        assertEquals(mapOf(first to "MIRROR", second to "PRIMARY"), roles)
        assertEquals(409, send("DELETE", "/api/storage/$second", admin).first)
        assertEquals(204, send("DELETE", "/api/storage/$first", admin).first)
    }

    @Test
    fun `testing tells what went wrong`() {
        val id = storage("main", "PRIMARY")
        memory.broken += "main"
        val answer = send("POST", "/api/storage/$id/test", admin).second
        assertFalse(answer["ok"].asBoolean())
        assertTrue(answer["message"].asText().contains("cannot be reached"))
    }

    @Test
    fun `refuses bad settings`() {
        val bad = jsonOf("name" to "x", "endpoint" to "ftp://s3.invalid", "bucket" to "main", "publicUrl" to "https://x.invalid",
            "accessKey" to "k", "secretKey" to "s", "role" to "MIRROR")
        assertEquals(400, send("POST", "/api/storage", admin, bad).first)
        val noSecret = jsonOf("name" to "x", "endpoint" to "https://s3.invalid", "bucket" to "main", "publicUrl" to "https://x.invalid",
            "accessKey" to "k", "role" to "MIRROR")
        assertEquals(400, send("POST", "/api/storage", admin, noSecret).first)
    }
}
