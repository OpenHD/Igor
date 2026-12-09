package org.openhdfpv.angularbackend.release

/**
 * What an app is built for. Its slug is the device of the file, so retention rules and the newest-build-wins rule work
 * per platform as they do per board. The app asks for its own slug when it looks for an update.
 */
data class AppPlatform(val slug: String, val product: Product, val label: String, val os: String, val arch: String, val position: Int)

object AppPlatforms {
    val all = listOf(
        AppPlatform("imagewriter-windows", Product.IMAGEWRITER, "Windows", "windows", "x86", 0),
        AppPlatform("imagewriter-macos-arm64", Product.IMAGEWRITER, "macOS (Apple silicon)", "macos", "arm64", 1),
        AppPlatform("imagewriter-macos-x86_64", Product.IMAGEWRITER, "macOS (Intel)", "macos", "x86_64", 2),
        AppPlatform("imagewriter-ubuntu-noble", Product.IMAGEWRITER, "Ubuntu 24.04 (.deb)", "linux", "amd64", 3),
        AppPlatform("imagewriter-ubuntu-jammy", Product.IMAGEWRITER, "Ubuntu 22.04 (.deb)", "linux", "amd64", 4),
    )
    fun of(slug: String) = all.firstOrNull { it.slug == slug }
    fun of(product: Product) = all.filter { it.product == product }
}
