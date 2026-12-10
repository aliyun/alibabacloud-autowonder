# Single-host connection and concurrency configuration baseline

Goal: provide a base capacity configuration for 100 concurrent users and 5000 connections while avoiding large resident thread and connection counts in small deployments. This goal is not a load-test conclusion: 5000 idle WebSockets and 5000 executors continuously executing tasks are different loads.

All built-in environments inherit the capacity configuration from `application.yml`; environment files keep only addresses, credentials, ports, and existing business differences. External deployment configuration can still override these values; verify the final effective configuration after release.

| Parameter | Default | Environment variable | Purpose |
| --- | ---: | --- | --- |
| Tomcat max connections | 8192 | AW_HTTP_MAX_CONNECTIONS | Leaves HTTP and reconnection headroom for 5000 connections; not a thread count |
| Tomcat worker threads max/min | 400 / 10 | AW_HTTP_THREADS_MAX / AW_HTTP_THREADS_MIN | Grows on demand, balancing synchronous Redis waits and HTTP processing; does not pre-create 400 threads |
| accept-count | 1000 | AW_HTTP_ACCEPT_COUNT | OS accept queue after the connection limit; not a business-request or worker-thread queue |
| Request-line wait | 20s | AW_HTTP_CONNECTION_TIMEOUT | Waits for request data after accepting a connection; not a business execution timeout |
| HTTP keep-alive idle wait | 30s | AW_HTTP_KEEP_ALIVE_TIMEOUT | Reclaims idle HTTP connections; does not set a WebSocket session timeout |
| Max requests per HTTP connection | 1000 | AW_HTTP_MAX_KEEP_ALIVE_REQUESTS | Reduces reconnection for high-frequency requests while keeping reuse bounded |
| Redis max/max-idle/min-idle | 200 / 100 / 8 | AW_REDIS_POOL_MAX / AW_REDIS_POOL_MAX_IDLE / AW_REDIS_POOL_MIN_IDLE | Max idle retains some burst reuse capacity; min idle does not scale proportionally with max capacity |
| Redis borrow wait | 1000ms | AW_REDIS_POOL_WAIT_MS | Bounded wait when the pool is exhausted; no unbounded backlog |
| MySQL max/min-idle | 50 / 5 | AW_DB_POOL_MAX / AW_DB_POOL_MIN_IDLE | Avoids scaling database connections with the HTTP connection count |
| MySQL borrow wait | 3000ms | AW_DB_POOL_WAIT_MS | Keeps the original bounded wait |

Redis keeps borrow and idle validation but drops return validation, removing one synchronous PING per operation; connect/read timeouts keep each environment's existing 1000ms. MySQL idle eviction changes from 10 seconds to 10 minutes, reducing repeated reconnection after troughs. Protocol, heartbeat frequency, session routing, authentication, and business execution mechanisms are unchanged.

## Applicability boundaries

- If 5000 executors each send a heartbeat every 15 seconds, heartbeats alone are about 333/second, each involving multiple Redis round trips; task progress and HTTP requests are additional. 400 threads and 200 Redis connections are only a bounded resource budget, not a throughput guarantee. Rising Redis latency can still exhaust worker threads.
- An 8GiB instance is used as the example; 400 platform threads also need thread stacks and native memory. JVM heap, direct memory, connection buffers, and other threads must all leave headroom together — do not allocate all memory to the heap.
- Each instance adds at most 50 database connections and a 200-connection Redis budget; as instance count grows, check the shared services' total connection limits. Enlarging client pools alone cannot fix slow queries or slow Redis.
- The application process's nofile soft limit should be at least 32768; Linux `net.core.somaxconn` at least 1000, otherwise the OS may truncate accept-count. Application capacity configuration does not automatically modify host or container settings.
- Spring Boot 2.7.18 has no direct configuration for Tomcat worker queue capacity. This change keeps Tomcat's native executor and adds no custom queuing/rejection mechanism. accept-count cannot limit the work queue length of already-accepted requests.
- WebSocket connections are not automatically rebalanced when another instance comes online; capacity must be evaluated against the busiest instance, not just the cluster total.

## Release observation and rollback

Watch each instance's listening Recv-Q, Tomcat current connections/busy threads, Redis borrow waits, database active/waiting connections, GC, and HTTP latency. Start investigating when connections or busy threads persistently exceed 70% of the limit; when queues keep backing up, do not simply keep enlarging them. Host checks can use `ss -lnt '( sport = :7001 )'`, `cat /proc/<java-pid>/limits`, and `sysctl net.core.somaxconn`.

Environment variables allow shrinking the configuration independently; a full rollback restores the configuration recorded before release and performs a rolling restart. Long-lived connections will reconnect, so release instance by instance and observe. The defaults above do not constitute a 5000-connection capacity commitment; a formal capacity commitment requires verifying, in an isolated environment, a combined load of 5000 connections plus representative HTTP, heartbeat, and task traffic.

Configuration references: [Spring Boot 2.7.18 properties](https://docs.spring.io/spring-boot/docs/2.7.18/reference/html/application-properties.html), [Tomcat HTTP Connector](https://tomcat.apache.org/tomcat-9.0-doc/config/http.html).