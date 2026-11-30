package com.aliyun.autowonder.configuration;

import com.aliyun.autowonder.redis.RedisManager;
import org.apache.commons.pool2.impl.GenericObjectPool;
import org.junit.jupiter.api.Test;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.JedisClientConfig;
import redis.clients.jedis.JedisPool;
import redis.clients.jedis.util.Pool;

import java.lang.reflect.Field;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class RedisConfigTest {

    @Test
    void blankPasswordDisablesRedisAuthentication() {
        assertNull(RedisConfig.optionalPassword(null));
        assertNull(RedisConfig.optionalPassword(""));
        assertNull(RedisConfig.optionalPassword("   "));
        assertEquals("secret", RedisConfig.optionalPassword("secret"));
    }

    @Test
    void redisManagerHonoursConfiguredDatabaseIndex() throws Exception {
        RedisConfig config = new RedisConfig();
        RedisManager manager = config.redisManager(
                "127.0.0.1", 6379, "", 1000, 1000, 10, 5, 0, 1000L, 7, "daily");
        JedisPool pool = manager.getJedisPool();
        try {
            Field internalPoolField = Pool.class.getDeclaredField("internalPool");
            internalPoolField.setAccessible(true);
            @SuppressWarnings("unchecked")
            GenericObjectPool<Jedis> internalPool = (GenericObjectPool<Jedis>) internalPoolField.get(pool);
            Object factory = internalPool.getFactory();
            Field clientConfigField = factory.getClass().getDeclaredField("clientConfig");
            clientConfigField.setAccessible(true);
            JedisClientConfig clientConfig = (JedisClientConfig) clientConfigField.get(factory);
            assertEquals(7, clientConfig.getDatabase());
        } finally {
            pool.close();
        }
    }
}
