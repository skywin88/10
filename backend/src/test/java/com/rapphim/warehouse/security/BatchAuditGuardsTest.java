package com.rapphim.warehouse.security;

import com.rapphim.warehouse.config.ZCloudProperties;
import com.rapphim.warehouse.dto.MovieQuery;
import com.rapphim.warehouse.exception.ResourceNotFoundException;
import com.rapphim.warehouse.exception.UpstreamException;
import com.rapphim.warehouse.provider.homelab.HomelabProvider;
import com.rapphim.warehouse.provider.homelab.ZCloudClient;
import com.rapphim.warehouse.provider.tmdb.PublicArtworkClient;
import com.rapphim.warehouse.service.SettingsService;
import com.rapphim.warehouse.service.SubtitleService;
import com.rapphim.warehouse.service.ThumbnailService;
import com.rapphim.warehouse.web.FirewallFilter;
import com.rapphim.warehouse.web.HomelabController;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.time.Duration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.anything;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;

class BatchAuditGuardsTest {

    @Test
    void publicArtworkClientRejectsLoopbackInProductionInstance() {
        PublicArtworkClient prod = new PublicArtworkClient(new ObjectMapper());
        URI prodResult = ReflectionTestUtils.invokeMethod(prod, "validateAllowedUri", "http://127.0.0.1:8080/internal");
        assertNull(prodResult);

        PublicArtworkClient testMock = PublicArtworkClient.forCustomBase(
                new ObjectMapper(), "http://127.0.0.1:9999", "http://127.0.0.1:9999");
        URI testResult = ReflectionTestUtils.invokeMethod(testMock, "validateAllowedUri", "http://127.0.0.1:9999/meta");
        assertEquals("127.0.0.1", testResult.getHost());
    }

    @Test
    void homelabSubtitleRejectsUnknownKeyWithoutCallingZCloud() {
        ZCloudClient zcloud = mock(ZCloudClient.class);
        HomelabProvider provider = mock(HomelabProvider.class);
        when(provider.hasSubtitleKey("secret/other.txt")).thenReturn(false);

        HomelabController ctrl = new HomelabController(
                zcloud, mock(SubtitleService.class), provider, mock(ThumbnailService.class));

        assertThrows(ResourceNotFoundException.class, () -> ctrl.subtitle("secret/other.txt"));
        verifyNoInteractions(zcloud);
    }

    @Test
    void zcloudDownloadReturnsNullOnlyOn404AndThrowsOn500() {
        RestClient.Builder builder = RestClient.builder().baseUrl("http://zcloud.test");
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        SettingsService settings = mock(SettingsService.class);
        when(settings.zcloudApiKey()).thenReturn("k");
        ZCloudProperties props = new ZCloudProperties(
                "http://zcloud.test", "k", null, "", Duration.ofMinutes(5), 50);
        ZCloudClient client = new ZCloudClient(builder.build(), props, settings);

        server.expect(anything()).andRespond(withStatus(HttpStatus.NOT_FOUND));
        server.expect(anything()).andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR));
        assertNull(client.download("missing.srt"));
        assertThrows(UpstreamException.class, () -> client.download("broken.srt"));
        server.verify();
    }

    @Test
    void homelabPaginationDoesNotOverflowOnMaxPage() {
        ZCloudClient zcloud = mock(ZCloudClient.class);
        when(zcloud.isConfigured()).thenReturn(false);
        ZCloudProperties props = new ZCloudProperties(
                "http://zcloud.test", null, null, "", Duration.ofMinutes(5), 50);
        HomelabProvider provider = new HomelabProvider(zcloud, props);

        var res = provider.latest(MovieQuery.of(Integer.MAX_VALUE, 20));
        assertTrue(res.items().isEmpty());
    }

    @Test
    void firewallRateLimitsGoogleAuthEndpoint() throws Exception {
        FirewallFilter filter = new FirewallFilter(null, new ObjectMapper());
        for (int i = 0; i < 25; i++) {
            MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/v1/auth/google");
            req.setRemoteAddr("198.51.100.42");
            MockHttpServletResponse res = new MockHttpServletResponse();
            filter.doFilter(req, res, new MockFilterChain());
            assertEquals(200, res.getStatus());
        }
        MockHttpServletRequest blocked = new MockHttpServletRequest("POST", "/api/v1/auth/google");
        blocked.setRemoteAddr("198.51.100.42");
        MockHttpServletResponse blockedRes = new MockHttpServletResponse();
        filter.doFilter(blocked, blockedRes, new MockFilterChain());
        assertEquals(429, blockedRes.getStatus());
    }
}
