package org.openhdfpv.angularbackend.release

import jakarta.persistence.*
import org.hibernate.annotations.ColumnDefault
import org.springframework.data.jpa.repository.JpaRepository
import java.time.Instant
import java.util.UUID

/** Each channel has an image list of its own: /image_lists/nightly, ... */
enum class Channel(val endpoint: String) {
    NIGHTLY("nightly"), TESTING("testing"), RELEASE("release")
}

enum class ReleaseStatus { DRAFT, PUBLISHED, DELETED }

/** IMAGE: written to a card by the ImageWriter. UPDATE: an update package for a running system. */
enum class FileKind { IMAGE, UPDATE }

/** UPLOADING: parts arrive. CHECKING: Igor computes the checksums. READY: can be published. FAILED: see message. */
enum class FileState { UPLOADING, CHECKING, READY, FAILED }

/** One version with its image files: created and filled by CI, then published. */
@Entity
@Table(name = "image_release")
class Release(
    @Column(name = "version_name", nullable = false) var version: String,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)") var channel: Channel,
    /** Commit and build, to find out where it comes from */
    var commitId: String? = null,
    var buildUrl: String? = null,
    @Column(nullable = false) var createdBy: String,
    @Enumerated(EnumType.STRING) @Column(nullable = false, columnDefinition = "varchar(20)")
    var status: ReleaseStatus = ReleaseStatus.DRAFT,
    @Column(nullable = false) var createdAt: Instant = Instant.now(),
    var publishedAt: Instant? = null,
    /** Published as soon as all files are checked (uploads in the admin pages) */
    @Column(columnDefinition = "boolean default false not null") var autoPublish: Boolean = false,
    @OneToMany(mappedBy = "release", cascade = [CascadeType.ALL], orphanRemoval = true, fetch = FetchType.EAGER)
    var files: MutableList<ReleaseFile> = mutableListOf(),
    /** Two simultaneous changes: the second one fails */
    @Version var revision: Long = 0,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

@Entity
@Table(name = "image_release_file")
class ReleaseFile(
    @ManyToOne(optional = false) @JoinColumn(name = "release_id") var release: Release,
    @Column(nullable = false) var filename: String,
    @Column(nullable = false) var objectKey: String,
    @Column(name = "file_size", nullable = false) var size: Long,
    @Column(nullable = false) var sha256: String,
    /** Of the unpacked image, checked by the ImageWriter */
    @Column(nullable = false) var extractSize: Long,
    @Column(nullable = false) var extractSha256: String,
    @Column(nullable = false) var name: String,
    @Column(nullable = false) var description: String,
    @Column(nullable = false) var icon: String,
    @Column(nullable = false) var category: String,
    @Column(nullable = false) var initFormat: String,
    var imageId: UUID? = null,
    /** Slug of a Device; null for files from before devices existed */
    var device: String? = null,
    @Enumerated(EnumType.STRING) @ColumnDefault("'IMAGE'") @Column(nullable = false, columnDefinition = "varchar(20)") var kind: FileKind = FileKind.IMAGE,
    @Enumerated(EnumType.STRING) @ColumnDefault("'READY'") @Column(nullable = false, columnDefinition = "varchar(20)") var state: FileState = FileState.READY,
    /** Never removed by retention rules */
    @Column(columnDefinition = "boolean default false not null") var pinned: Boolean = false,
    /** In the trash: not offered any more, removed from storage later */
    var trashedAt: Instant? = null,
    /** Removed from all storage */
    var purgedAt: Instant? = null,
    @Column(columnDefinition = "bigint default 0 not null") var downloads: Long = 0,
    /** Running multipart upload */
    var uploadId: String? = null,
    @Column(length = 500) var message: String? = null,
    var createdAt: Instant? = Instant.now(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
) {
    /** Offered to people: published, checked, not in the trash */
    val offered get() = release.status == ReleaseStatus.PUBLISHED && state == FileState.READY && trashedAt == null && purgedAt == null
}

interface ReleaseRepository : JpaRepository<Release, UUID> {
    fun findByChannelAndVersionAndStatusNot(channel: Channel, version: String, status: ReleaseStatus): Release?
    fun findByStatusNotOrderByCreatedAtDesc(status: ReleaseStatus): List<Release>
    fun findByChannelAndStatusOrderByPublishedAtDesc(channel: Channel, status: ReleaseStatus): List<Release>
}
