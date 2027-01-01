package com.rapphim.warehouse.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;

/**
 * Cau hinh ket noi PostgreSQL hop nhat cho du lieu site chinh (schema {@code app}).
 * Mac dinh tai su dung pool {@code adultDataSource} neu {@code rapphim.adult.infra-enabled=true}
 * de tranh nhan doi so ket noi va RAM tren VPS nho.
 */
@ConfigurationProperties(prefix = "rapphim.app-db")
public record AppDbProperties(
        boolean enabled,
        String url,
        String username,
        String password,
        int maxPoolSize
) {
    @ConstructorBinding
    public AppDbProperties {
        url = hasText(url) ? url.trim() : "jdbc:postgresql://localhost:5432/vuaphim";
        username = hasText(username) ? username.trim() : "rapphim";
        password = password == null ? "" : password;
        maxPoolSize = maxPoolSize <= 0 ? 10 : Math.max(2, Math.min(50, maxPoolSize));
    }

    public static AppDbProperties defaults() {
        return new AppDbProperties(false, "jdbc:postgresql://localhost:5432/vuaphim", "rapphim", "", 10);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }
}
