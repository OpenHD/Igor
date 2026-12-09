package org.openhdfpv.angularbackend

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.openhdfpv.angularbackend.security.JwtUtil
import org.openhdfpv.angularbackend.storage.MemoryBuckets
import org.openhdfpv.angularbackend.user.*
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Import
import org.springframework.context.annotation.Primary
import org.springframework.test.context.ActiveProfiles
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse

/** Igor with storage in memory, called over HTTP like the frontend does. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles("test")
@Import(ApiTest.Config::class)
abstract class ApiTest {
    @TestConfiguration
    class Config { @Bean @Primary fun buckets() = MemoryBuckets() }

    @Value("\${local.server.port}") var port = 0
    @Autowired lateinit var users: UserPersistenceRepository
    @Autowired lateinit var jwt: JwtUtil
    @Autowired lateinit var memory: MemoryBuckets
    protected val http: HttpClient = HttpClient.newHttpClient()
    protected val json = ObjectMapper()

    fun send(method: String, path: String, token: String?, body: String? = null, headers: Map<String, String> = emptyMap()): Pair<Int, JsonNode> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path")).header("Content-Type", "application/json")
            .method(method, body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody())
        token?.let { r.header("Authorization", "Bearer $it") }
        headers.forEach { (k, v) -> r.header(k, v) }
        val answer = http.send(r.build(), HttpResponse.BodyHandlers.ofString())
        return answer.statusCode() to json.readTree(answer.body().ifEmpty { "null" })
    }

    fun sendBytes(method: String, path: String, token: String?, body: ByteArray): Int {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path")).header("Content-Type", "application/octet-stream")
            .method(method, HttpRequest.BodyPublishers.ofByteArray(body))
        token?.let { r.header("Authorization", "Bearer $it") }
        return http.send(r.build(), HttpResponse.BodyHandlers.discarding()).statusCode()
    }

    /** Status and Location header, without following */
    fun redirect(path: String, headers: Map<String, String> = emptyMap()): Pair<Int, String?> {
        val r = HttpRequest.newBuilder(URI("http://localhost:$port$path")).GET()
        headers.forEach { (k, v) -> r.header(k, v) }
        val answer = http.send(r.build(), HttpResponse.BodyHandlers.discarding())
        return answer.statusCode() to answer.headers().firstValue("Location").orElse(null)
    }

    fun tokenOf(name: String, role: Role): String =
        jwt.generateToken(UserPrincipal(users.findByUsername(name) ?: users.save(User(name, "x", mutableSetOf(role)))))

    val admin get() = tokenOf("a", Role.ADMIN)
    val user get() = tokenOf("u", Role.USER)

    fun jsonOf(vararg pairs: Pair<String, Any?>): String = json.writeValueAsString(mapOf(*pairs))

    /** A storage location in memory, the bucket is called like the location */
    fun storage(name: String, role: String, enabled: Boolean = true): String {
        val (status, body) = send("POST", "/api/storage", admin, jsonOf(
            "name" to name, "endpoint" to "https://s3.invalid", "bucket" to name, "publicUrl" to "https://$name.invalid",
            "accessKey" to "key-$name", "secretKey" to "secret-$name", "role" to role, "enabled" to enabled))
        check(status == 200) { "$status $body" }
        return body["id"].asText()
    }
}
