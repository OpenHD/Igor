package org.openhdfpv.angularbackend.oscategory

import org.springframework.transaction.annotation.Transactional

import org.openhdfpv.angularbackend.special.EntityNotFoundException
import org.springframework.stereotype.Service
import java.util.*

@Service
@Transactional
class OsCategoryService(
    private val osCategoryRepository: OsCategoryRepository
) {

    // Erstellt eine neue OS-Kategorie
    fun createOsCategory(osCategory: OsCategory): OsCategory {
        if (osCategoryRepository.findByName(osCategory.name) != null) {
            throw IllegalArgumentException("OS-Kategorie mit Namen '${osCategory.name}' existiert bereits.")
        }
        osCategoryRepository.incrementAllPositions()
        osCategory.position = 0
        return osCategoryRepository.save(osCategory)
    }


    // Aktualisiert eine bestehende Kategorie
    fun updateOsCategory(categoryId: Long, updatedData: OsCategory): OsCategory {
        val existingCategory = osCategoryRepository.findById(categoryId)
            .orElseThrow { EntityNotFoundException("OS-Kategorie mit ID $categoryId nicht gefunden") }

        // Namenskonflikt prüfen und direkt die Felder aktualisieren
        if (updatedData.name != existingCategory.name) {
            osCategoryRepository.findByName(updatedData.name)?.let {
                throw IllegalArgumentException("OS-Kategorie mit Namen '${updatedData.name}' existiert bereits.")
            }
        }

        existingCategory.name = updatedData.name
        existingCategory.description = updatedData.description
        existingCategory.icon = updatedData.icon

        return osCategoryRepository.save(existingCategory)
    }


    // Löscht eine Kategorie
    fun deleteOsCategory(categoryId: Long) {
        val category = osCategoryRepository.findById(categoryId)
            .orElseThrow { EntityNotFoundException("OS-Kategorie mit ID $categoryId nicht gefunden") }
        // Its images stay, without a category
        osCategoryRepository.detachImages(categoryId)
        osCategoryRepository.delete(category)
    }

    // Holt alle Kategorien
    @Transactional(readOnly = true)
    fun findAllCategories(): List<OsCategory> = osCategoryRepository.findAllByOrderByPositionAsc()

    // Holt eine Kategorie nach ID
    @Transactional(readOnly = true)
    fun findCategoryById(categoryId: Long): OsCategory =
        osCategoryRepository.findById(categoryId)
            .orElseThrow { EntityNotFoundException("OS-Kategorie mit ID $categoryId nicht gefunden") }

    // Holt eine Kategorie nach Name
    @Transactional(readOnly = true)
    fun findCategoryByName(name: String): OsCategory? =
        osCategoryRepository.findByName(name)


    // Löscht alle Kategorien
    fun deleteAll() {
        osCategoryRepository.deleteAll()
    }

    fun updateOsCategoryPartial(input: OsCategoryInputUpdate): OsCategory {
        val existingCategory = osCategoryRepository.findById(input.id)
            .orElseThrow { EntityNotFoundException("OS-Kategorie mit ID ${input.id} nicht gefunden") }

        input.name?.let { newName ->
            if (newName != existingCategory.name && osCategoryRepository.findByName(newName) != null) {
                throw IllegalArgumentException("OS-Kategorie mit Namen '$newName' existiert bereits.")
            }
            existingCategory.name = newName
        }

        input.description?.let { existingCategory.description = it }
        input.icon?.let { existingCategory.icon = it }

        input.position?.let { newPosition ->
            // Numbered again from 0, so that gaps left by deleted categories do not matter
            val all = osCategoryRepository.findAllByOrderByPositionAsc().filter { it.id != existingCategory.id }.toMutableList()
            all.add(newPosition.coerceIn(0, all.size), existingCategory)
            all.forEachIndexed { index, category -> category.position = index }
            osCategoryRepository.saveAll(all)
        }

        return osCategoryRepository.save(existingCategory)
    }

}
