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

/** Stages of a release: betas and release candidates go to testers, the final version to everyone */
enum class StageKind(val channel: Channel, val suffix: String) { BETA(Channel.TESTING, "beta"), RC(Channel.TESTING, "rc"), FINAL(Channel.RELEASE, "") }

/** IMAGE: written to a card by the ImageWriter. UPDATE: an update package for a running system. APP: an installer of one of the apps. */
enum class FileKind { IMAGE, UPDATE, APP }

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
    /** IMAGES, or the slug of an App */
    @ColumnDefault("'openhd'") @Column(nullable = false, length = 60) var product: String = IMAGES,
    /** Slug of the ReleaseLine of the product it belongs to, e.g. 3.0; null: none fits */
    @Column(name = "release_line", length = 60) var line: String? = null,
    /** The release (target) this version is a stage of, e.g. 3.0.0 for 3.0.0-beta2; null for runs (nightlies) */
    var targetId: UUID? = null,
    /** BETA, RC or FINAL when it is a stage */
    @Enumerated(EnumType.STRING) @Column(columnDefinition = "varchar(10)") var stage: StageKind? = null,
    /** 2 for beta2; 0 for the final version and for test builds from before stages */
    @Column(columnDefinition = "integer default 0 not null") var stageNumber: Int = 0,
    /** Key of the run (GitHub run id) whose commit the stage was cut from */
    @Column(length = 100) var fromRun: String? = null,
    /** Package list a stage is built from: image-manifest.json of the run it was cut from (or of the last release candidate) */
    @Column(columnDefinition = "text") var components: String? = null,
    /** Taken back: testers no longer get it */
    var withdrawnAt: Instant? = null,
    /** Also shown as a release on GitHub, in the repository it was built in; off unless somebody ticks it */
    @Column(columnDefinition = "boolean default false not null") var github: Boolean = false,
    /** The release on GitHub, once there is one */
    var githubId: Long? = null,
    var githubUrl: String? = null,
    /** Checksum of what GitHub was told last */
    @Column(length = 64) var githubSent: String? = null,
    /** Why GitHub does not have it (yet) */
    @Column(length = 500) var githubError: String? = null,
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
    fun findByProductAndChannelAndVersionAndStatusNot(product: String, channel: Channel, version: String, status: ReleaseStatus): Release?
    fun findByStatusNotOrderByCreatedAtDesc(status: ReleaseStatus): List<Release>
    fun findByProductAndChannelAndStatusOrderByPublishedAtDesc(product: String, channel: Channel, status: ReleaseStatus): List<Release>
    fun findByGithubTrueOrGithubIdNotNull(): List<Release>
    fun findByTargetIdAndStatusNot(targetId: UUID, status: ReleaseStatus): List<Release>
}
