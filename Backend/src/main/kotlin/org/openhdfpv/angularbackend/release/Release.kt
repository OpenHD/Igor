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

/** IMAGE: written to a card by the ImageWriter. UPDATE: an update package for a running system. APP: an installer of one of the apps. */
enum class FileKind { IMAGE, UPDATE, APP }

/** What a release is of: OpenHD itself (images), or one of the apps around it, each with its own versions. */
enum class Product(val slug: String, val label: String) {
    OPENHD("openhd", "OpenHD"), IMAGEWRITER("imagewriter", "ImageWriter");
    val app get() = this != OPENHD
    companion object { fun of(slug: String) = entries.firstOrNull { it.slug == slug } }
}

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
    /** Shown above the text, e.g. "Albatros beta 5" */
    @Column(nullable = false, columnDefinition = "varchar(255) default '' not null") var title: String = "",
    /** What is new, in Markdown; written in Igor, shown once the release is published */
    @Column(nullable = false, columnDefinition = "text default '' not null") var notes: String = "",
    /** Git branch the images were built from; dev builds can come from several branches */
    var branch: String? = null,
    /** Why it went out although testers had not confirmed every device */
    @Column(length = 500) var overrideReason: String? = null,
    /** Published as soon as all files are checked (uploads in the admin pages) */
    @Column(columnDefinition = "boolean default false not null") var autoPublish: Boolean = false,
    /** Made in Igor ahead of its builds; not cleaned up like drafts that CI left behind */
    @Column(columnDefinition = "boolean default false not null") var planned: Boolean = false,
    @Enumerated(EnumType.STRING) @ColumnDefault("'OPENHD'") @Column(nullable = false, columnDefinition = "varchar(20)")
    var product: Product = Product.OPENHD,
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
    /** CI build the file comes from (run id); a newer build of the same release replaces the files of older ones */
    @Column(length = 100) var build: String? = null,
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
    fun findByProductAndChannelAndVersionAndStatusNot(product: Product, channel: Channel, version: String, status: ReleaseStatus): Release?
    fun findByStatusNotOrderByCreatedAtDesc(status: ReleaseStatus): List<Release>
    fun findByProductAndChannelAndStatusOrderByPublishedAtDesc(product: Product, channel: Channel, status: ReleaseStatus): List<Release>
}
