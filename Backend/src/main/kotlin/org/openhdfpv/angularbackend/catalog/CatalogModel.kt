package org.openhdfpv.angularbackend.catalog

import jakarta.persistence.*
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.ReleaseFile
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query
import java.time.Instant
import java.util.UUID

/** A board the images are made for, as the ImageWriter shows it. */
@Entity
@Table(name = "device")
class Device(
    /** Stays the same: CI and the ImageWriter use it, e.g. raspberry-pi-5 */
    @Column(nullable = false, unique = true) var slug: String,
    @Column(nullable = false) var name: String,
    /** e.g. raspberry-pi; the ImageWriter picks its icon by it */
    @Column(nullable = false) var manufacturer: String,
    @Column(nullable = false) var manufacturerName: String,
    @Column(nullable = false) var description: String = "",
    @Column(nullable = false) var icon: String = "",
    @Column(nullable = false) var position: Int = 0,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface DeviceRepository : JpaRepository<Device, UUID> {
    fun findBySlug(slug: String): Device?
    fun findAllByOrderByPositionAscNameAsc(): List<Device>
}

enum class CopyState { OK, FAILED }

/** A file of the catalog in one storage location */
@Entity
@Table(name = "file_copy", uniqueConstraints = [UniqueConstraint(columnNames = ["file_id", "location_id"])])
class FileCopy(
    @Column(name = "file_id", nullable = false) var fileId: UUID,
    @Column(name = "location_id", nullable = false) var locationId: UUID,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var state: CopyState,
    /** Where it is in that bucket, if not at the object key of the file (files taken over from old buckets) */
    @Column(length = 1024) var objectKey: String? = null,
    @Column(length = 500) var message: String? = null,
    @Column(nullable = false) var checkedAt: Instant = Instant.now(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface FileCopyRepository : JpaRepository<FileCopy, UUID> {
    fun findByFileId(fileId: UUID): List<FileCopy>
    fun findByFileIdIn(fileIds: Collection<UUID>): List<FileCopy>
    fun findByFileIdAndLocationId(fileId: UUID, locationId: UUID): FileCopy?
    fun deleteByFileId(fileId: UUID)
}

/** One part of an upload from the admin pages */
@Entity
@Table(name = "upload_part", uniqueConstraints = [UniqueConstraint(columnNames = ["file_id", "part_number"])])
class UploadPart(
    @Column(name = "file_id", nullable = false) var fileId: UUID,
    @Column(name = "part_number", nullable = false) var number: Int,
    @Column(nullable = false) var etag: String,
    @Column(nullable = false) var size: Long,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface UploadPartRepository : JpaRepository<UploadPart, UUID> {
    fun findByFileIdOrderByNumber(fileId: UUID): List<UploadPart>
    fun deleteByFileId(fileId: UUID)
}

/**
 * Which files of a channel stay: for each device the newest keepCount, and all younger than keepDays.
 * A rule without device is for all devices that have no rule of their own.
 */
@Entity
@Table(name = "retention_rule")
class RetentionRule(
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var channel: Channel,
    var device: String? = null,
    @Column(nullable = false) var keepCount: Int,
    @Column(nullable = false) var keepDays: Int,
    @Column(nullable = false) var enabled: Boolean = true,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface RetentionRuleRepository : JpaRepository<RetentionRule, UUID>

interface ReleaseFileRepository : JpaRepository<ReleaseFile, UUID> {
    @Query("select f from ReleaseFile f join fetch f.release where f.purgedAt is null")
    fun findAllPresent(): List<ReleaseFile>
    fun findByState(state: org.openhdfpv.angularbackend.release.FileState): List<ReleaseFile>
}
