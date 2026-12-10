package org.openhdfpv.angularbackend.storage

import jakarta.persistence.*
import org.springframework.data.jpa.repository.JpaRepository
import java.time.Instant
import java.util.UUID

/**
 * PRIMARY: new files go there, exactly one.
 * MIRROR: Igor copies every file there and sends downloads there when the primary fails.
 * SOURCE: only read, for taking over files that are already somewhere (old buckets).
 */
enum class StorageRole { PRIMARY, MIRROR, SOURCE }

/** An S3 bucket Igor uses. The secret key is stored encrypted, see SecretBox. */
@Entity
@Table(name = "storage_location")
class StorageLocation(
    @Column(nullable = false, unique = true) var name: String,
    @Column(nullable = false) var endpoint: String,
    /** If uploads must use another address than Igor itself, e.g. a public one */
    @Column(nullable = false) var uploadEndpoint: String = "",
    @Column(nullable = false) var region: String = "us-east-1",
    @Column(nullable = false) var bucket: String,
    /** Where people download from: this plus prefix and object key, e.g. https://data.example.org/bucket */
    @Column(nullable = false) var publicUrl: String,
    @Column(nullable = false) var accessKey: String,
    @Column(nullable = false, length = 1000) var secretSealed: String,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var role: StorageRole,
    @Column(nullable = false) var enabled: Boolean = true,
    /** Objects are under this prefix in the bucket, empty for the whole bucket */
    @Column(nullable = false) var prefix: String = "",
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    @Column(nullable = false) var updatedAt: Instant = Instant.now(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface StorageLocationRepository : JpaRepository<StorageLocation, UUID> {
    fun findByRole(role: StorageRole): List<StorageLocation>
    fun existsByName(name: String): Boolean
}
