package org.openhdfpv.angularbackend.tester

import tools.jackson.databind.JsonNode
import tools.jackson.databind.node.ObjectNode
import tools.jackson.databind.json.JsonMapper
import org.springframework.stereotype.Component

// What testers send is shown to everyone else. Anything that does not look like this is refused,
// so that nobody can break the pages of others.
data class Part(val kind: String, val text: String)
data class Station(val id: String, val side: String, val device: String, val modules: List<String>, val camera: String,
                   val version: String, val picture: String, val parts: List<Part> = emptyList())
data class Snapshot(val air: Station, val ground: Station, val note: String = "")
data class Detail(val kind: String, val label: String = "", val text: String)
/** The rest of it is filled in by Igor. */
data class FileRef(val id: java.util.UUID)
data class Radio(val width: String, val mcs: String)

data class WorksBody(val used: Snapshot)
data class MeTooBody(val problem: String, val used: Snapshot)
data class CheckBody(val problem: String, val value: String, val used: Snapshot)
data class ReportBody(val used: Snapshot, val also: List<Snapshot> = emptyList(), val area: String, val areas: List<String> = emptyList(),
                      val text: String, val harm: String = "", val flight: Boolean = false, val details: List<Detail> = emptyList(), val files: List<FileRef> = emptyList())
data class PostBody(val problem: String, val kind: String, val text: String, val used: Snapshot, val files: List<FileRef> = emptyList())
data class MeasurementBody(val used: Snapshot, val radio: Radio, val benchmark: String, val value: Double, val at: Long)
data class TaskAnswerBody(val task: String, val value: String, val text: String = "", val used: Snapshot)

@Component
class EntryBodies(private val json: JsonMapper, private val files: TesterFileService) {
    /** The JSON to store. Throws IllegalArgumentException or JacksonException. */
    fun check(owner: String, kind: EntryKind, node: JsonNode): String {
        require(node.isObject) { "Not an object" }
        fun attached(refs: List<FileRef>) = files.own(owner, refs.map { it.id })
        var found = emptyList<FileView>()
        val body: Any = when (kind) {
            EntryKind.WORKS -> read<WorksBody>(node).also { ok(it.used) }
            EntryKind.ME_TOO -> read<MeTooBody>(node).also { ok(it.used) }
            EntryKind.CHECK -> read<CheckBody>(node).also { ok(it.used); one(it.value, YES_NO) }
            EntryKind.REPORT -> read<ReportBody>(node).also { r ->
                (r.also + r.used).forEach { ok(it) }
                (r.areas + r.area).forEach { one(it, AREAS) }
                one(r.harm, HARMS)
                found = attached(r.files)
                require(r.text.isNotBlank() || found.isNotEmpty()) { "Empty report" }
            }
            EntryKind.POST -> read<PostBody>(node).also { ok(it.used); one(it.kind, POSTS); found = attached(it.files) }
            EntryKind.MEASUREMENT -> read<MeasurementBody>(node).also { ok(it.used); require(it.value.isFinite() && it.value >= 0) { "Bad value" } }
            EntryKind.TASK_ANSWER -> read<TaskAnswerBody>(node).also { ok(it.used); one(it.value, YES_NO) }
            else -> node // by the team
        }
        val tree = json.valueToTree<ObjectNode>(body)
        if (tree.has("files") && !kind.byTeam) tree.set("files", json.valueToTree<JsonNode>(found))
        return json.writeValueAsString(tree).also { require(it.length <= TesterEntry.MAX_BODY) { "Too long" } }
    }

    private inline fun <reified T> read(node: JsonNode): T = json.treeToValue(node, T::class.java)

    private fun ok(s: Snapshot) {
        require(s.air.side == "air" && s.ground.side == "ground") { "Bad setup" }
        listOf(s.air, s.ground).forEach {
            require(it.modules.isNotEmpty() && it.device.isNotBlank() && it.version.isNotBlank()) { "Bad setup" }
        }
    }

    private fun one(value: String, allowed: Set<String>) = require(value in allowed) { "Unknown value" }

    private companion object {
        val YES_NO = setOf("yes", "no")
        val AREAS = setOf("picture", "radio", "telemetry", "recording", "start", "ui", "other")
        val HARMS = setOf("", "minor", "annoying", "unusable", "flight")
        val POSTS = setOf("same", "but", "not", "fixed", "almost", "broken", "note")
    }
}
