package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.buildartefact.ImageEntity
import org.openhdfpv.angularbackend.buildartefact.ImageUrl
import org.openhdfpv.angularbackend.imager.ImagesList
import org.openhdfpv.angularbackend.imager.ImagesListRepository
import org.openhdfpv.angularbackend.oscategory.OsCategory
import org.openhdfpv.angularbackend.oscategory.OsCategoryService
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.ReleaseFile
import org.springframework.stereotype.Component
import org.springframework.transaction.annotation.Transactional
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * Older ImageWriters read the lists /image_lists/<endpoint>, made of ImageEntity.
 * Every file in the catalog gets one, in the list of its channel; statistics count by it too.
 */
@Component
@Transactional
class LegacyImages(
    private val images: BuildImagesRepository,
    private val lists: ImagesListRepository,
    private val categories: OsCategoryService
) {
    fun create(file: ReleaseFile, url: String) {
        if (file.imageId != null) return
        val category = categories.findCategoryByName(file.category)
            ?: categories.createOsCategory(OsCategory(name = file.category, icon = file.icon))
        val image = images.save(ImageEntity(
            name = file.name, description = file.description, icon = file.icon,
            urls = mutableListOf(ImageUrl(url, isAvailable = true, isDefault = true)),
            extractSize = file.extractSize, extractSha256 = file.extractSha256, imageDownloadSize = file.size,
            releaseDate = LocalDate.now(ZoneOffset.UTC).toString(), initFormat = file.initFormat, category = category
        ))
        file.imageId = image.id
        list(file.release.channel).imageEntities.add(image)
    }

    /** A mirror has it too: older ImageWriters get it from there when the primary fails */
    fun addUrl(file: ReleaseFile, url: String) {
        val image = file.imageId?.let { images.findById(it).orElse(null) } ?: return
        if (image.urls.none { it.url == url }) {
            image.urls.add(ImageUrl(url, isAvailable = true, isDefault = false))
            images.save(image)
        }
    }

    fun removeUrl(file: ReleaseFile, url: String) {
        val image = file.imageId?.let { images.findById(it).orElse(null) } ?: return
        if (image.urls.removeIf { it.url == url }) images.save(image)
    }

    fun show(file: ReleaseFile, shown: Boolean) {
        val image = file.imageId?.let { images.findById(it).orElse(null) } ?: return
        image.isDeleted = !shown
        images.save(image)
        val list = list(file.release.channel)
        if (shown) list.imageEntities.add(image) else list.imageEntities.removeIf { it.id == image.id }
    }

    fun move(file: ReleaseFile, from: Channel, to: Channel) {
        val image = file.imageId?.let { images.findById(it).orElse(null) } ?: return
        list(from).imageEntities.removeIf { it.id == image.id }
        if (!image.isDeleted) list(to).imageEntities.add(image)
    }

    private fun list(channel: Channel) = lists.findByEndpoint(channel.endpoint) ?: lists.save(
        ImagesList(name = "CI ${channel.endpoint}", endpoint = channel.endpoint, description = "Filled by CI")
    )
}
