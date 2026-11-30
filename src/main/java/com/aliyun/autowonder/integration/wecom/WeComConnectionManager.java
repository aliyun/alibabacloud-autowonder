package com.aliyun.autowonder.integration.wecom;

import com.aliyun.autowonder.im.*;
import com.aliyun.autowonder.redis.RedisManager;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import okhttp3.OkHttpClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import redis.clients.jedis.Jedis;
import redis.clients.jedis.params.SetParams;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;

/** One Redis-leased connection per platform bot; senders on other replicas use a bounded RPC queue. */
@Component
public class WeComConnectionManager implements SmartLifecycle {
    private static final Logger log = LoggerFactory.getLogger(WeComConnectionManager.class);
    private static final String PREFIX = "autowonder:wecom:";
    private static final String RENEW = "if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('expire',KEYS[1],20) end return 0";
    private static final String RELEASE = "if redis.call('get',KEYS[1])==ARGV[1] then redis.call('del',KEYS[1]); if redis.call('get',KEYS[2])==ARGV[1] then redis.call('del',KEYS[2]) end return 1 end return 0";
    private final String owner = UUID.randomUUID().toString();
    private final Map<Long, Session> sessions = new ConcurrentHashMap<>();
    private final Map<Long, Long> nextConnect = new ConcurrentHashMap<>();
    private final RedisManager redis;
    private final PlatformImChannelConfigDao dao;
    private final PlatformImChannelConfigService configs;
    private final ObjectProvider<WeComInboundService> inbound;
    private final ObjectMapper json;
    private final OkHttpClient http = new OkHttpClient.Builder().connectTimeout(Duration.ofSeconds(10))
            .readTimeout(Duration.ZERO).followRedirects(false).followSslRedirects(false).build();
    private final ExecutorService messages = new ThreadPoolExecutor(2, 2, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(256), work -> { var thread = new Thread(work, "wecom-inbound"); thread.setDaemon(true); return thread; });
    interface SocketFactory {
        WeComSocketClient create(PlatformImChannelConfigDO config, String secret,
                java.util.function.BiConsumer<WeComSocketClient, JsonNode> inbound);
    }
    private final SocketFactory clientFactory;
    private volatile boolean running;
    private long lastReconcile;

    @Autowired
    public WeComConnectionManager(RedisManager redis, PlatformImChannelConfigDao dao,
            PlatformImChannelConfigService configs, ObjectProvider<WeComInboundService> inbound, ObjectMapper json) {
        this(redis, dao, configs, inbound, json, null);
    }
    WeComConnectionManager(RedisManager redis, PlatformImChannelConfigDao dao,
            PlatformImChannelConfigService configs, ObjectProvider<WeComInboundService> inbound,
            ObjectMapper json, SocketFactory clientFactory) {
        this.redis = redis; this.dao = dao; this.configs = configs; this.inbound = inbound; this.json = json;
        this.clientFactory = clientFactory == null
                ? (config, secret, receiver) -> new WeComSocketClient(http, json, config.getAppKey(), secret, receiver)
                : clientFactory;
    }
    @Override public void start() { running = true; }
    @Override public boolean isRunning() { return running; }
    @Override public synchronized void stop() {
        running = false;
        for (Long id : List.copyOf(sessions.keySet())) stop(id);
        messages.shutdownNow(); http.dispatcher().executorService().shutdown(); http.connectionPool().evictAll();
    }
    @Scheduled(fixedDelay = 1000)
    public synchronized void tick() {
        if (!running) return;
        try {
            long now = System.currentTimeMillis();
            if (now - lastReconcile >= 5000) { reconcile(); lastReconcile = now; }
            for (Session session : List.copyOf(sessions.values())) {
                try (Jedis jedis = redis.getJedisPool().getResource()) {
                    if (!Long.valueOf(1).equals(jedis.eval(RENEW, List.of(lease(session.config().getId())), List.of(owner)))) {
                        stop(session.config().getId()); continue;
                    }
                    if (session.client().closed()) { stop(session.config().getId()); continue; }
                    session.client().heartbeat();
                    if (session.client().ready()) {
                        jedis.setex(PREFIX + "connected:" + session.config().getId(), 20, owner);
                        drain(jedis, session);
                    }
                }
            }
        } catch (RuntimeException e) {
            // Losing Redis means losing authority to own a bot connection: fail closed.
            for (Long id : List.copyOf(sessions.keySet())) stop(id);
            log.warn("wecom reconciliation deferred errorType={}", e.getClass().getSimpleName());
        }
    }
    private void reconcile() {
        List<PlatformImChannelConfigDO> desired = new ArrayList<>();
        for (String purpose : List.of("NOTIFY", "GROUP_CHAT")) {
            var config = dao.findByProviderAndPurpose("WECOM", purpose);
            if (config != null && Integer.valueOf(1).equals(config.getEnabled()) && config.getAppKey() != null) desired.add(config);
        }
        long generation = configs.selectionGeneration();
        for (Long id : List.copyOf(sessions.keySet())) {
            Session old = sessions.get(id);
            if (desired.stream().noneMatch(c -> Objects.equals(c.getId(), id)
                    && Objects.equals(c.getVersion(), old.config().getVersion()) && generation == old.generation())) stop(id);
        }
        for (var config : desired) {
            Long id = config.getId();
            if (sessions.containsKey(id) || System.currentTimeMillis() < nextConnect.getOrDefault(id, 0L)) continue;
            try (Jedis jedis = redis.getJedisPool().getResource()) {
                if (!"OK".equals(jedis.set(lease(id), owner, SetParams.setParams().nx().ex(20)))) continue;
                nextConnect.put(id, System.currentTimeMillis() + 30000);
                try {
                    String secret = "GROUP_CHAT".equals(config.getPurpose())
                            ? configs.decryptGroupChatCredentials(config).appSecret() : configs.decryptSecret(config);
                    if (secret == null || secret.isBlank()) throw new IllegalStateException();
                    var client = clientFactory.create(config, secret, (source, frame) -> {
                        log.debug("wecom message callback received configId={} purpose={}", id, config.getPurpose());
                        try {
                            messages.execute(() -> {
                                try {
                                    inbound.getObject().handle(config, generation, frame,
                                            content -> replyGroupInfo(id, source, frame, content));
                                }
                                catch (RuntimeException e) { log.warn("wecom inbound failed configId={} errorType={}", id, e.getClass().getSimpleName()); }
                            });
                        } catch (RejectedExecutionException e) { log.warn("wecom inbound capacity reached configId={}", id); }
                    });
                    sessions.put(id, new Session(config, generation, client));
                } catch (RuntimeException e) {
                    jedis.eval(RELEASE, List.of(lease(id), PREFIX + "connected:" + id), List.of(owner));
                    log.warn("wecom connection unavailable configId={} errorType={}", id, e.getClass().getSimpleName());
                }
            }
        }
    }

    private void replyGroupInfo(Long configId, WeComSocketClient client, JsonNode frame, String content) {
        try (Jedis jedis = redis.getJedisPool().getResource()) {
            if (!owner.equals(jedis.get(lease(configId)))) {
                log.warn("wecom group info reply skipped configId={} reason=lease_lost", configId);
                return;
            }
        }
        log.info("wecom group info command received configId={}", configId);
        client.replyText(frame.path("headers").path("req_id").asText(), content).whenComplete((ack, error) -> {
            if (error == null) log.info("wecom group info reply acknowledged configId={}", configId);
            else log.warn("wecom group info reply failed configId={} reason={}", configId,
                    WeComSocketClient.failureCode(error));
        });
    }

    private void stop(Long id) {
        Session session = sessions.remove(id);
        if (session != null) session.client().close();
        try (Jedis jedis = redis.getJedisPool().getResource()) { jedis.eval(RELEASE, List.of(lease(id), PREFIX + "connected:" + id), List.of(owner)); }
        catch (RuntimeException ignored) { /* Lease expires without deleting another owner's lease. */ }
    }
    public void sendMarkdown(PlatformImChannelConfigDO config, String chatId, String content) {
        if (chatId == null || chatId.isBlank() || content == null
                || content.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 20480) {
            throw new WeComTransportException("invalid_message", false, false);
        }
        if (!connected(config.getId())) throw new WeComTransportException("not_connected", false, true);
        String id = UUID.randomUUID().toString();
        String replyKey = PREFIX + "response:" + id;
        try {
            var request = json.createObjectNode();
            request.put("id", id); request.put("createdAt", System.currentTimeMillis());
            request.put("routeVersion", route(config));
            request.set("body", json.valueToTree(Map.of("chatid", chatId, "msgtype", "markdown", "markdown", Map.of("content", content))));
            try (Jedis jedis = redis.getJedisPool().getResource()) {
                String queue = queue(config.getId());
                jedis.rpush(queue, json.writeValueAsString(request)); jedis.expire(queue, 30);
            }
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(12);
            while (System.nanoTime() < deadline) {
                String code;
                // Never hold a pool connection while waiting: the socket owner also needs Redis to ACK.
                try (Jedis jedis = redis.getJedisPool().getResource()) { code = jedis.lpop(replyKey); }
                if (code != null) {
                    if (!"ok".equals(code)) {
                        boolean retryable = code.startsWith("retryable:") || "not_connected".equals(code);
                        throw new WeComTransportException(code.startsWith("retryable:") ? code.substring(10) : code,
                                "unknown".equals(code), retryable);
                    }
                    return;
                }
                Thread.sleep(100);
            }
            throw new WeComTransportException("ack_timeout", true, false);
        } catch (WeComTransportException e) { throw e; }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new WeComTransportException("unknown", true, false); }
        catch (Exception e) { throw new WeComTransportException("unknown", true, false); }
    }

    private void drain(Jedis jedis, Session session) {
        for (int index = 0; index < 32; index++) {
            String raw = jedis.lpop(queue(session.config().getId()));
            if (raw == null) return;
            try {
                JsonNode request = json.readTree(raw);
                String id = request.path("id").asText();
                if (!id.matches("[a-f0-9-]{36}")) continue;
                if (System.currentTimeMillis() - request.path("createdAt").asLong() > 10000) { respond(id, "expired"); continue; }
                if (request.path("routeVersion").asLong(-1) != route(session.config())) { respond(id, "target_changed"); continue; }
                session.client().send("aibot_send_msg", request.path("body")).whenComplete((ack, error) -> {
                    String code = "ok";
                    if (error instanceof WeComTransportException known) code = known.unknown() ? "unknown" : known.retryable() ? "retryable:" + known.code() : known.code();
                    else if (error != null) code = "unknown";
                    respond(id, code);
                });
            } catch (Exception e) { log.warn("wecom outbound invalid configId={}", session.config().getId()); }
        }
    }
    private void respond(String id, String code) {
        try (Jedis jedis = redis.getJedisPool().getResource()) {
            String key = PREFIX + "response:" + id;
            jedis.rpush(key, code); jedis.expire(key, 30);
        } catch (RuntimeException ignored) { /* Sender reports UNKNOWN when the ACK cannot be recovered. */ }
    }
    public boolean connected(Long configId) {
        try (Jedis jedis = redis.getJedisPool().getResource()) {
            String leaseOwner = jedis.get(lease(configId));
            return leaseOwner != null && leaseOwner.equals(jedis.get(PREFIX + "connected:" + configId));
        } catch (RuntimeException e) { return false; }
    }
    private static long route(PlatformImChannelConfigDO config) { return config.getRouteVersion() == null ? 0 : config.getRouteVersion(); }
    private static String lease(Long id) { return PREFIX + "lease:" + id; }
    private static String queue(Long id) { return PREFIX + "outbound:" + id; }
    private record Session(PlatformImChannelConfigDO config, long generation, WeComSocketClient client) {}
}
