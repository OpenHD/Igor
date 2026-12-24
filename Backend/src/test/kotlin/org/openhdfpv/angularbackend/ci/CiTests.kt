package org.openhdfpv.angularbackend.ci

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import org.junit.jupiter.api.AfterAll
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.openhdfpv.angularbackend.ApiTest
import org.openhdfpv.angularbackend.catalog.Wipe
import org.openhdfpv.angularbackend.storage.SecretBox
import org.openhdfpv.angularbackend.user.Role
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import java.net.InetSocketAddress
import java.util.Base64
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** Starting builds and watching CI, against a stand-in for GitHub */
class CiTests : ApiTest() {
    companion object {
        val dispatched = mutableListOf<String>()
        /** Runs the stand-in lists; the test adds them */
        val listed = mutableListOf<String>()
        var refuse = false
        val WORKFLOW = """
            name: Build
            run-name: Build ${'$'}{{ inputs.target }} ${'$'}{{ inputs.igor_request }}
            on:
              workflow_dispatch:
                inputs:
                  target:
                    type: choice
                    required: true
                    default: all
                    options: [all, x20]
                  version:
                    type: string
                  igor_request:
                    type: string
                  build_only:
                    type: boolean
                    default: false
              push:
                branches: [dev-release]
        """.trimIndent()

        val IMAGES = """
            name: Images
            run-name: Images ${'$'}{{ inputs.version }} ${'$'}{{ inputs.igor_request }}
            on:
              workflow_dispatch:
                inputs:
                  version:
                    type: string
                  channel:
                    type: string
                  igor_request:
                    type: string
                  components:
                    type: string
        """.trimIndent()
        const val MANIFEST = """{"schema":1,"version":"3.0-albatros-beta4-dev.7","imagebuilder_commit":"abc","run_id":"100",
            "images":{"pi-bullseye":["qopenhd=3.0-alpha-202612111200-ab","openhd=1.5"],"x20":["openhd-x20=1:4.2.366"]},"extra":"$(reboot)"}"""
        /** The artifact link must be fetched without the GitHub token */
        var tokenLeaked = false

        private fun zipOf(name: String, text: String): ByteArray = java.io.ByteArrayOutputStream().also { out ->
            java.util.zip.ZipOutputStream(out).use { z -> z.putNextEntry(java.util.zip.ZipEntry(name)); z.write(text.toByteArray()); z.closeEntry() }
        }.toByteArray()

        private fun fake(): HttpServer = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0).apply {
            fun reply(x: HttpExchange, status: Int, body: String) {
                if (status == 204) { x.sendResponseHeaders(204, -1); x.close(); return }
                x.sendResponseHeaders(status, body.toByteArray().size.toLong()); x.responseBody.use { it.write(body.toByteArray()) }
            }
            createContext("/") { x ->
                val path = x.requestURI.path
                if (path == "/blob/77") {
                    if (x.requestHeaders.getFirst("Authorization") != null) tokenLeaked = true
                    val zip = zipOf("image-manifest.json", MANIFEST)
                    x.sendResponseHeaders(200, zip.size.toLong()); x.responseBody.use { it.write(zip) }; return@createContext
                }
                if (x.requestHeaders.getFirst("Authorization") != "Bearer gh-token") return@createContext reply(x, 401, """{"message":"Bad credentials"}""")
                when {
                    path == "/user" -> reply(x, 200, """{"login":"octo"}""")
                    path.endsWith("/contents/.github/workflows/build.yml") ->
                        reply(x, 200, """{"content":"${Base64.getMimeEncoder().encodeToString(WORKFLOW.toByteArray()).replace("\r\n", "\\n")}"}""")
                    path.endsWith("/branches") -> reply(x, 200, """[{"name":"feature"},{"name":"dev-release"}]""")
                    path.endsWith("/dispatches") -> {
                        if (refuse) return@createContext reply(x, 403, """{"message":"Resource not accessible by integration"}""")
                        dispatched += String(x.requestBody.readAllBytes()); reply(x, 204, "")
                    }
                    path.endsWith("/contents/.github/workflows/images.yml") ->
                        reply(x, 200, """{"content":"${Base64.getMimeEncoder().encodeToString(IMAGES.toByteArray()).replace("\r\n", "\\n")}"}""")
                    path.endsWith("/actions/runs/100/artifacts") ->
                        reply(x, 200, """{"artifacts":[{"id":76,"expired":true},{"id":77,"expired":false}]}""")
                    path.endsWith("/actions/runs/101/artifacts") -> reply(x, 200, """{"artifacts":[]}""")
                    path.endsWith("/actions/artifacts/77/zip") -> {
                        x.responseHeaders.add("Location", "http://127.0.0.1:${this@apply.address.port}/blob/77"); x.sendResponseHeaders(302, -1); x.close()
                    }
                    path.endsWith("/workflows/build.yml/runs") || path.endsWith("/workflows/images.yml/runs") -> reply(x, 200, """{"workflow_runs":[${listed.joinToString(",")}]}""")
                    path.endsWith("/jobs") -> reply(x, 200, """{"jobs":[{"name":"x20","status":"completed","conclusion":"failure","html_url":"https://gh/j",
                        "steps":[{"name":"Checkout","conclusion":"success"},{"name":"Build image","conclusion":"failure"}]}]}""")
                    path == "/search/issues" -> reply(x, 200, """{"total_count":1,"items":[{"title":"Fix the video","number":42,"user":{"login":"raphael"}}]}""")
                    else -> reply(x, 404, """{"message":"Not Found"}""")
                }
            }
            val server = this
            Thread { server.start() }.apply { isDaemon = true; start(); join() }
        }
        private var server: HttpServer? = null

        @JvmStatic @DynamicPropertySource
        fun github(r: DynamicPropertyRegistry) {
            val s = server ?: fake().also { server = it }
            r.add("igor.github.api-url") { "http://127.0.0.1:${s.address.port}" }
            r.add("igor.ci.poll-ms") { "3600000" }
        }

        @JvmStatic @AfterAll fun stop() { server?.stop(0); server = null }
    }

    @Autowired lateinit var box: SecretBox
    @Autowired lateinit var ci: CiService
    @Autowired lateinit var wipe: Wipe
    @Autowired lateinit var runs: CiRunRepository
    @Autowired lateinit var workflows: CiWorkflowRepository

    @BeforeEach
    fun setup() {
        wipe.all(); runs.deleteAll(); workflows.deleteAll(); dispatched.clear(); listed.clear(); refuse = false
        storage("main", "PRIMARY")
    }

    private fun withGithub(): String {
        val token = tokenOf("gh", Role.ADMIN)
        users.findByUsername("gh")!!.also { it.githubId = 7; it.githubLogin = "octo"; it.githubToken = box.seal("gh-token"); users.save(it) }
        return token
    }

    private fun workflow(token: String) = send("POST", "/api/ci-workflows", token, jsonOf("name" to "Images", "repo" to "OpenHD/OpenHD-ImageBuilder",
        "file" to "build.yml", "defaultRef" to "dev-release", "dispatchable" to true, "buildsImages" to true)).also { assertEquals(200, it.first, it.second.toString()) }.second["id"].asText()

    @Test
    fun `reads the inputs of a workflow, also with a bare on`() {
        val inputs = CiService.inputsOf(WORKFLOW)
        assertEquals(listOf("target", "version", "igor_request", "build_only"), inputs.map { it.name })
        assertEquals(listOf("all", "x20"), inputs[0].options)
        assertTrue(inputs[1].filledByIgor && !inputs[0].filledByIgor)
        // Igor knows the commit only for a stage: a workflow that insists on one lets a person fill it in
        fun commit(required: Boolean) = CiService.inputsOf("on:\n  workflow_dispatch:\n    inputs:\n      commit:\n        required: $required\n").single().filledByIgor
        assertTrue(commit(false)); assertTrue(!commit(true))
    }

    @Test
    fun `starts a build for a release and finds its run`() {
        val gh = withGithub()
        val id = workflow(gh)
        val form = send("GET", "/api/ci-workflows/$id/form", gh).second
        assertEquals("dev-release", form["branches"][0].asText())
        val release = send("POST", "/api/releases", gh, jsonOf("version" to "3.0.0")).second["id"].asText()
        // A local account cannot start builds: GitHub would not know who did
        assertEquals(409, send("POST", "/api/ci-workflows/$id/dispatch", admin, jsonOf("ref" to "dev-release", "releaseId" to release)).first)
        assertEquals(400, send("POST", "/api/ci-workflows/$id/dispatch", gh, jsonOf("ref" to "dev-release", "inputs" to mapOf("target" to "nope"))).first)
        val started = send("POST", "/api/ci-workflows/$id/dispatch", gh, jsonOf("ref" to "dev-release", "releaseId" to release,
            "inputs" to mapOf("target" to "x20", "version" to "ignored")))
        assertEquals(200, started.first, started.second.toString())
        val request = started.second["id"].asText()
        val body = json.readTree(dispatched.single())
        assertEquals("3.0.0", body["inputs"]["version"].asText())
        assertEquals(request, body["inputs"]["igor_request"].asText())
        assertEquals("x20", body["inputs"]["target"].asText())

        // A push run and the run of the request
        listed += """{"id":1,"display_title":"Some push","head_branch":"dev-release","event":"push","status":"completed","conclusion":"success",
            "html_url":"https://gh/1","created_at":"2026-12-01T10:00:00Z","updated_at":"2026-12-01T10:00:00Z","actor":{"login":"raphael"}}"""
        listed += """{"id":2,"display_title":"Build x20 $request","head_branch":"dev-release","event":"workflow_dispatch","status":"completed","conclusion":"failure",
            "html_url":"https://gh/2","created_at":"2026-12-09T10:00:00Z","updated_at":"2026-12-09T10:05:00Z","actor":{"login":"octo"}}"""
        ci.poll()
        val all = send("GET", "/api/ci-runs", gh).second
        assertEquals(2, all.size())
        val mine = send("GET", "/api/ci-runs?release=$release", gh).second
        assertEquals(2L, mine.single()["runId"].asLong())
        assertEquals("failure", mine.single()["conclusion"].asText())
        val jobs = send("GET", "/api/ci-runs/${mine.single()["id"].asText()}/jobs", gh).second
        assertEquals("Build image", jobs.single()["failedSteps"].single().asText())

        refuse = true
        val refused = send("POST", "/api/ci-workflows/$id/dispatch", gh, jsonOf("ref" to "dev-release"))
        assertEquals(403, refused.first)
    }

    @Test
    fun `a stage is cut with the exact packages of its run`() {
        tokenLeaked = false
        val gh = withGithub()
        val id = send("POST", "/api/ci-workflows", gh, jsonOf("name" to "Images", "repo" to "OpenHD/OpenHD-ImageBuilder",
            "file" to "images.yml", "defaultRef" to "dev-release", "dispatchable" to true, "buildsImages" to true)).second["id"].asText()
        for (run in listOf(100, 101)) listed += """{"id":$run,"display_title":"Push $run","head_branch":"dev-release","head_sha":"sha$run","event":"push",
            "status":"completed","conclusion":"success","html_url":"https://gh/$run","created_at":"2026-12-10T10:00:00Z",
            "updated_at":"2026-12-10T10:30:00Z","actor":{"login":"raphael"}}"""
        ci.poll()
        val target = send("POST", "/api/release-targets", gh, jsonOf("version" to "3.0.0", "branch" to "dev-release")).second["id"].asText()

        // Run 101 kept no package list: the stage would get other packages than the tested ones
        val refused = send("POST", "/api/release-targets/$target/stages", gh, jsonOf("kind" to "BETA", "fromRun" to "101"))
        assertEquals(409, refused.first, refused.second.toString())
        assertTrue(dispatched.isEmpty())

        val cut = send("POST", "/api/release-targets/$target/stages", gh, jsonOf("kind" to "BETA", "fromRun" to "100"))
        assertEquals(200, cut.first, cut.second.toString())
        assertTrue(cut.second["stage"]["pinned"].asBoolean())
        val inputs = json.readTree(dispatched.single())["inputs"]
        assertEquals("3.0.0-beta1", inputs["version"].asText())
        assertEquals("testing", inputs["channel"].asText())
        val components = json.readTree(inputs["components"].asText())
        assertEquals(listOf("openhd=1.5", "qopenhd=3.0-alpha-202612111200-ab"), components["images"]["pi-bullseye"].map { it.asText() })
        // Only what a build needs reaches the workflow
        assertTrue(components["extra"] == null)
        assertTrue(!tokenLeaked, "the GitHub token went to the artifact storage")

        val packages = send("GET", "/api/runs/100/packages", gh).second
        assertEquals("openhd-x20=1:4.2.366", packages["images"]["x20"].single().asText())
        assertEquals(404, send("GET", "/api/runs/101/packages", gh).first)
        assertEquals(403, send("GET", "/api/runs/100/packages", user).first)
        // The run list says which runs have their package list, so a cut without one asks for a reason
        val runs = send("GET", "/api/runs", gh).second.associateBy { it["key"].asText() }
        assertTrue(runs.getValue("100")["packages"].asBoolean())
        assertTrue(!runs.getValue("101")["packages"].asBoolean())

        // Started again: the list of the first attempt no longer counts. A late word about that attempt changes nothing
        fun again(attempt: Int, status: String) { listed.clear(); listed += """{"id":100,"run_attempt":$attempt,"display_title":"Push 100","head_branch":"dev-release",
            "head_sha":"sha100","event":"push","status":"$status","conclusion":${if (status == "completed") "\"success\"" else "null"},"html_url":"https://gh/100",
            "created_at":"2026-12-10T10:00:00Z","updated_at":"2026-12-10T12:00:00Z","actor":{"login":"raphael"}}"""; ci.poll() }
        fun run100() = send("GET", "/api/runs", gh).second.single { it["key"].asText() == "100" }
        again(2, "completed")
        assertTrue(!run100()["packages"].asBoolean())
        again(1, "completed"); again(2, "in_progress")
        assertEquals("completed", run100()["status"].asText())
    }

    @Test
    fun `drafts the text from merged pull requests`() {
        val gh = withGithub()
        val release = send("POST", "/api/releases", gh, jsonOf("version" to "3.1.0")).second["id"].asText()
        assertEquals(400, send("PUT", "/api/release-settings", gh, jsonOf("noteRepos" to "not a repo")).first)
        assertEquals(200, send("PUT", "/api/release-settings", gh, jsonOf("noteRepos" to "OpenHD/OpenHD\nOpenHD/QOpenHD@main")).first)
        val draft = send("GET", "/api/releases/$release/notes-draft", gh).second
        assertTrue("- Fix the video (#42, @raphael)" in draft["markdown"].asText(), draft.toString())
        assertEquals(listOf("OpenHD/OpenHD@dev-release", "OpenHD/QOpenHD@main"), draft["sources"].map { it.asText() })
        assertEquals(403, send("GET", "/api/ci-runs", user).first)
    }
}
