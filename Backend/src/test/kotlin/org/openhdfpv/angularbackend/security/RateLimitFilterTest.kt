package org.openhdfpv.angularbackend.security

import jakarta.servlet.FilterChain
import org.junit.jupiter.api.Test
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import kotlin.test.assertEquals

class RateLimitFilterTest {
    private val chain = FilterChain { _, _ -> }

    private fun call(filter: RateLimitFilter, uri: String): Int {
        val request = MockHttpServletRequest("POST", uri).apply { remoteAddr = "203.0.113.7" }
        val response = MockHttpServletResponse()
        filter.doFilter(request, response, chain)
        return response.status
    }

    @Test
    fun `encoded spellings of a path share its limit`() {
        val filter = RateLimitFilter()
        val spellings = listOf("/api/auth/login", "/api/auth/%6Cogin", "/api/auth/login;x=1", "/api//auth/login", "/api/%61uth/login")
        // Ten tries a minute for the login, however it is written
        val answers = (0 until 12).map { call(filter, spellings[it % spellings.size]) }
        assertEquals(List(10) { 200 } + listOf(429, 429), answers)
    }

    @Test
    fun `the website answer has its own generous limit`() {
        val filter = RateLimitFilter()
        val answers = (0 until 121).map { call(filter, if (it % 2 == 0) "/api/site/downloads" else "/api/site/%64ownloads") }
        assertEquals(200, answers[119])
        assertEquals(429, answers[120])
    }
}
