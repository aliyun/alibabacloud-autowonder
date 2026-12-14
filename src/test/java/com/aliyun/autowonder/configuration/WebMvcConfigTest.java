package com.aliyun.autowonder.configuration;

import com.aliyun.autowonder.audit.WebAuditInterceptor;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockServletContext;
import org.springframework.web.context.support.StaticWebApplicationContext;
import org.springframework.web.servlet.config.annotation.ResourceHandlerRegistry;
import org.springframework.web.servlet.handler.SimpleUrlHandlerMapping;
import org.springframework.web.servlet.resource.ResourceHttpRequestHandler;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.mockito.Mockito.mock;

class WebMvcConfigTest {
    @Test
    void spaEntryMustRevalidateWithoutChangingAssetCaching() {
        try (StaticWebApplicationContext context = new StaticWebApplicationContext()) {
            context.setServletContext(new MockServletContext());
            context.refresh();
            TestResourceRegistry registry = new TestResourceRegistry(context);
            new WebMvcConfig(mock(WebAuditInterceptor.class)).addResourceHandlers(registry);

            SimpleUrlHandlerMapping mapping = registry.mapping();
            ResourceHttpRequestHandler index = (ResourceHttpRequestHandler)
                    mapping.getUrlMap().get("/index.html");
            assertNotNull(index, "The SPA entry needs its own cache policy so stale routes do not keep redirecting to the login page");
            assertNotNull(index.getCacheControl());
            assertEquals("no-cache", index.getCacheControl().getHeaderValue());

            ResourceHttpRequestHandler assets = (ResourceHttpRequestHandler)
                    mapping.getUrlMap().get("/**");
            assertNull(assets.getCacheControl(), "Keep the existing cache policy for static assets");
        }
    }

    private static class TestResourceRegistry extends ResourceHandlerRegistry {
        TestResourceRegistry(StaticWebApplicationContext context) {
            super(context, context.getServletContext());
        }

        SimpleUrlHandlerMapping mapping() {
            return (SimpleUrlHandlerMapping) getHandlerMapping();
        }
    }
}
