package org.openhdfpv.angularbackend.tester

import jakarta.persistence.*
import org.springframework.data.jpa.repository.JpaRepository
import java.time.Instant
import java.util.UUID

/** A link the team hands out. Whoever opens it can join. */
@Entity
@Table(name = "tester_invite")
class TesterInvite(
    @Column(nullable = false, unique = true) var code: String,
    @Column(nullable = false) var label: String,
    @Column(nullable = false) var createdBy: String,
    @Column(nullable = false) var expiresAt: Instant,
    @Column(nullable = false) var joined: Int = 0,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

/** Someone who joined with an invitation. No password and no email: the browser keeps a token. */
@Entity
@Table(name = "tester")
class Tester(
    @Column(nullable = false) var name: String,
    /** The token itself is never stored. */
    @Column(nullable = false, unique = true) var hash: String,
    /** The invitation, in words */
    @Column(nullable = false) var invitedBy: String,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

enum class EntryKind(val byTeam: Boolean = false) {
    WORKS, ME_TOO, CHECK, REPORT, POST, MEASUREMENT, TASK_ANSWER,
    STATE(true), MERGED(true), WARNING(true), TASK(true), CLOSED_TASK(true), TEAM_PROBLEM(true), TEAM_POST(true)
}

/** One thing somebody said: "works", a report, a reply, ... The same owner, kind and ref is the same entry. */
@Entity
@Table(name = "tester_entry", uniqueConstraints = [UniqueConstraint(columnNames = ["owner_id", "entry_kind", "entry_ref"])])
class TesterEntry(
    /** The id of the tester, or TEAM */
    @Column(name = "owner_id", nullable = false, length = 40) var owner: String,
    @Enumerated(EnumType.STRING) @Column(name = "entry_kind", nullable = false, columnDefinition = "varchar(20)") var kind: EntryKind,
    @Column(name = "entry_ref", nullable = false, length = TesterEntry.MAX_REF) var ref: String,
    /** Checked JSON, see EntryBodies */
    @Column(nullable = false, length = TesterEntry.MAX_BODY) var body: String,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) {
    companion object {
        const val TEAM = "team"
        const val MAX_REF = 600
        const val MAX_BODY = 20_000
    }
}

interface TesterInviteRepository : JpaRepository<TesterInvite, UUID> {
    fun findByCode(code: String): TesterInvite?
}

interface TesterRepository : JpaRepository<Tester, UUID> {
    fun findByHash(hash: String): Tester?
}

interface TesterEntryRepository : JpaRepository<TesterEntry, UUID> {
    fun findByOwnerAndKindAndRef(owner: String, kind: EntryKind, ref: String): TesterEntry?
    fun existsByKindAndRefAndOwnerNot(kind: EntryKind, ref: String, owner: String): Boolean
    fun countByOwner(owner: String): Long
    fun findAllByOrderByCreatedAt(): List<TesterEntry>
    fun deleteByOwner(owner: String)
}
