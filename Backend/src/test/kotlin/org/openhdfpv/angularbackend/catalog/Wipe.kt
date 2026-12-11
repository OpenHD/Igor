package org.openhdfpv.angularbackend.catalog

import org.openhdfpv.angularbackend.buildartefact.BuildImagesRepository
import org.openhdfpv.angularbackend.imager.ImagesListRepository
import org.openhdfpv.angularbackend.release.Channel
import org.openhdfpv.angularbackend.release.ReleaseRepository
import org.openhdfpv.angularbackend.storage.Buckets
import org.openhdfpv.angularbackend.storage.MemoryBuckets
import org.openhdfpv.angularbackend.storage.StorageLocationRepository
import org.springframework.stereotype.Component
import org.springframework.transaction.annotation.Transactional

/** Tests share one database: removes everything about images and storage */
@Component
class Wipe(
    private val releases: ReleaseRepository,
    private val copies: FileCopyRepository,
    private val parts: UploadPartRepository,
    private val rules: RetentionRuleRepository,
    private val locations: StorageLocationRepository,
    private val images: BuildImagesRepository,
    private val lists: ImagesListRepository,
    private val buckets: Buckets,
    private val lines: org.openhdfpv.angularbackend.release.ReleaseLineRepository,
    private val targets: org.openhdfpv.angularbackend.release.ReleaseTargetRepository,
    private val marks: org.openhdfpv.angularbackend.release.RunMarkRepository,
    private val runRules: org.openhdfpv.angularbackend.release.RunRetentionRuleRepository
) {
    @Transactional
    fun all() {
        copies.deleteAll()
        parts.deleteAll()
        releases.deleteAll()
        lines.deleteAll()
        targets.deleteAll()
        marks.deleteAll()
        runRules.deleteAll()
        lists.findAll().forEach { it.imageEntities.clear(); lists.save(it) }
        images.findAll().forEach { it.isDeleted = true; images.save(it) }
        rules.deleteAll()
        rules.save(RetentionRule(Channel.NIGHTLY, null, 3, 30))
        locations.deleteAll()
        (buckets as? MemoryBuckets)?.apply { this.buckets.clear(); broken.clear() }
    }
}
