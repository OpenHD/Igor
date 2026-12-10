package org.openhdfpv.angularbackend.release

import jakarta.persistence.*
import org.springframework.data.jpa.repository.JpaRepository
import java.util.UUID

/** Releases of OpenHD itself have this product: images for the boards. Every other product is an app. */
const val IMAGES = "openhd"
val Release.isApp get() = product != IMAGES

/** The builds a release offers now, e.g. "100-1+101-1"; the tester portal compares confirmations with it. Null without builds. */
fun buildStamp(release: Release): String? = release.files
    .filter { it.trashedAt == null && it.purgedAt == null && it.state == FileState.READY }.mapNotNull { it.build }.distinct().sorted()
    .joinToString("+").ifEmpty { null }

/**
 * An application released through Igor next to the images, e.g. the ImageWriter: its own versions, installers per
 * platform, update channels. Made in the admin pages; nothing in Igor's code knows a particular app.
 */
@Entity
@Table(name = "app")
class App(
    /** Stays the same: CI (--product), the app (/api/apps/<slug>) and file keys use it */
    @Column(nullable = false, unique = true) var slug: String,
    @Column(nullable = false) var name: String,
    /** owner/repo on GitHub: release texts from its merged pull requests, workflows that may build it */
    @Column(nullable = false) var repo: String = "",
    @Column(nullable = false) var description: String = "",
    /** Bootstrap icon name, e.g. bi-sd-card */
    @Column(nullable = false) var icon: String = "",
    @Column(nullable = false) var position: Int = 0,
    @OneToMany(mappedBy = "app", cascade = [CascadeType.ALL], orphanRemoval = true, fetch = FetchType.EAGER)
    @OrderBy("position ASC, slug ASC")
    var platforms: MutableList<AppPlatform> = mutableListOf(),
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

/** What an app is built for. Its slug is the device of a file, so retention rules and newer builds work per platform. */
@Entity
@Table(name = "app_platform")
class AppPlatform(
    @ManyToOne(optional = false) @JoinColumn(name = "app_id") var app: App,
    /** Unique among all platforms and devices, e.g. imagewriter-windows; the app asks for it when it looks for updates */
    @Column(nullable = false, unique = true) var slug: String,
    @Column(nullable = false) var label: String,
    /** windows, macos, linux, android or other: the download page marks the visitor's */
    @Column(nullable = false) var os: String = "other",
    @Column(nullable = false) var arch: String = "",
    @Column(nullable = false) var position: Int = 0,
    @Id @GeneratedValue(strategy = GenerationType.UUID) var id: UUID? = null
)

interface AppRepository : JpaRepository<App, UUID> {
    fun findBySlug(slug: String): App?
    fun findAllByOrderByPositionAscNameAsc(): List<App>
}

interface AppPlatformRepository : JpaRepository<AppPlatform, UUID> {
    fun findBySlug(slug: String): AppPlatform?
}

/** The release line to show; null for none, also when an admin took it out of every line */
val Release.lineSlug get() = line?.takeIf { it.isNotEmpty() }
