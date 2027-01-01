package com.rapphim.warehouse.config;

import com.zaxxer.hikari.HikariConfig;
import com.zaxxer.hikari.HikariDataSource;
import org.flywaydb.core.Flyway;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.sql.DataSource;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Khoi tao schema {@code app} trong PostgreSQL cho toan bo du lieu site chinh.
 * Uu tien tai su dung {@code adultDataSource} khi da bat; chi tao pool rieng neu
 * {@code rapphim.app-db.enabled=true} va {@code rapphim.adult.infra-enabled=false}.
 */
@Configuration
@EnableConfigurationProperties(AppDbProperties.class)
public class AppDbConfig {

    private static final Logger log = LoggerFactory.getLogger(AppDbConfig.class);

    @Bean(name = "appStandaloneDataSource", destroyMethod = "close")
    @ConditionalOnExpression("${rapphim.app-db.enabled:false} && !${rapphim.adult.infra-enabled:false}")
    public HikariDataSource appStandaloneDataSource(AppDbProperties properties) {
        int clampedPool = Math.max(2, Math.min(50, properties.maxPoolSize()));
        HikariConfig config = new HikariConfig();
        config.setPoolName("rapphim-app-hikari");
        config.setJdbcUrl(properties.url());
        config.setUsername(properties.username());
        config.setPassword(properties.password());
        config.setMaximumPoolSize(clampedPool);
        config.setMinimumIdle(Math.min(2, clampedPool));
        config.setConnectionTimeout(10_000L);
        config.setIdleTimeout(300_000L);
        config.setMaxLifetime(1_800_000L);
        config.setKeepaliveTime(120_000L);
        config.setValidationTimeout(3_000L);
        config.setInitializationFailTimeout(-1L);
        config.setLeakDetectionThreshold(15_000L);
        config.addDataSourceProperty("reWriteBatchedInserts", "true");
        config.addDataSourceProperty("prepareThreshold", "0");
        // Giu socketTimeout > statement_timeout '60s' cua backup/restore de tranh cat ket noi som
        config.addDataSourceProperty("socketTimeout", "65");
        // Neu dung PgBouncer transaction mode, chuyen sang ALTER ROLE ... SET statement_timeout = '5s'
        config.addDataSourceProperty("options", "-c statement_timeout=5000");
        return new HikariDataSource(config);
    }

    @Bean(name = "appDbRuntime")
    public AppDbRuntime appDbRuntime(
            AppDbProperties properties,
            @Qualifier("adultDataSource") ObjectProvider<DataSource> adultDataSourceProvider,
            @Qualifier("adultFlyway") ObjectProvider<Flyway> adultFlywayProvider,
            @Qualifier("appStandaloneDataSource") ObjectProvider<DataSource> standaloneDataSourceProvider
    ) {
        DataSource adultDs = adultDataSourceProvider.getIfAvailable();
        DataSource shared = adultDs != null ? adultDs : standaloneDataSourceProvider.getIfAvailable();
        if (shared == null) {
            return AppDbRuntime.disabled();
        }
        // Chay Flyway cua /phim18 truoc khi tao schema `app` neu dung chung pool PostgreSQL.
        if (adultDs != null) {
            adultFlywayProvider.getIfAvailable();
        }
        // Chay Flyway rieng cho schema `app`, tach biet voi lich su migration cua /phim18.
        AtomicBoolean migrated = new AtomicBoolean(false);
        try {
            Flyway flyway = Flyway.configure()
                    .dataSource(shared)
                    .schemas("app")
                    .defaultSchema("app")
                    .createSchemas(true)
                    .locations("classpath:db/app/migration")
                    .table("flyway_app_schema_history")
                    .baselineOnMigrate(true)
                    .load();
            flyway.migrate();
            migrated.set(true);
            log.info("[app-db] Da san sang PostgreSQL schema 'app' (reusedAdultPool={})", adultDs != null);
        } catch (Exception ex) {
            log.error("[app-db] Flyway schema 'app' that bai (enabled={}, reusedAdultPool={}): {}",
                    properties.enabled(), adultDs != null, ex.getMessage());
            // Fail-fast khi da bat PostgreSQL: cam am tham fallback ve file .json cu gay lech du lieu.
            if (properties.enabled()) {
                throw new IllegalStateException(
                        "Khong ket noi duoc PostgreSQL (RAPPHIM_APP_DB_ENABLED=true): " + ex.getMessage(), ex);
            }
        }
        NamedParameterJdbcTemplate jdbc = new NamedParameterJdbcTemplate(shared);
        TransactionTemplate tx = new TransactionTemplate(new DataSourceTransactionManager(shared));
        return new AppDbRuntime(migrated.get(), jdbc, tx);
    }

    public record AppDbRuntime(
            boolean ready,
            NamedParameterJdbcTemplate jdbc,
            TransactionTemplate tx
    ) {
        public static AppDbRuntime disabled() {
            return new AppDbRuntime(false, null, null);
        }
    }
}
