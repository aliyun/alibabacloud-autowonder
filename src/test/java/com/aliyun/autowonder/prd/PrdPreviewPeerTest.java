package com.aliyun.autowonder.prd;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;

class PrdPreviewPeerTest {
    private static final String ASSET_PATH = "/design-preview/binding/src/App.tsx";
    private static final PrdPreviewCluster.Owner OWNER = new PrdPreviewCluster.Owner("owner", "generation", true);

    @ParameterizedTest
    @ValueSource(strings = {"GET", "HEAD", "POST"})
    void forwardsOnlySafeMethodsAgainAfterPeerResetsAReusedConnection(String method) throws Exception {
        var peer = new PrdPreviewPeer();
        try (var executor = Executors.newSingleThreadExecutor();
             var listener = new ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))) {
            listener.setSoTimeout(3000);
            boolean safe = !"POST".equals(method);
            var upstream = executor.submit(() -> {
                try (Socket reused = listener.accept()) {
                    reused.setSoTimeout(3000);
                    var reader = reader(reused);
                    assertRequest(reader, "GET");
                    respond(reused, "HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
                    assertRequest(reader, method);
                    reused.setSoLinger(true, 0);
                }
                if (safe) {
                    try (Socket fresh = listener.accept()) {
                        fresh.setSoTimeout(3000);
                        assertRequest(reader(fresh), method);
                        respond(fresh, "HTTP/1.1 304 Not Modified\r\nConnection: close\r\n\r\n");
                    }
                } else {
                    listener.setSoTimeout(300);
                    assertThrows(SocketTimeoutException.class, listener::accept);
                }
                return null;
            });

            URI origin = URI.create("http://127.0.0.1:" + listener.getLocalPort());
            assertEquals(200, forward(peer, origin, "GET").getStatus());
            if (safe) {
                var response = forward(peer, origin, method);
                assertEquals(304, response.getStatus());
                assertEquals("aw-preview-peer-retry", response.getHeader("Server-Timing"));
            } else {
                assertThrows(IOException.class, () -> forward(peer, origin, method));
            }
            upstream.get(5, TimeUnit.SECONDS);
        } finally {
            peer.shutdown();
        }
    }

    private static BufferedReader reader(Socket socket) throws IOException {
        return new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.US_ASCII));
    }

    private static void assertRequest(BufferedReader reader, String method) throws IOException {
        assertEquals(method + " " + ASSET_PATH + " HTTP/1.1", reader.readLine());
        for (String header = reader.readLine(); header != null && !header.isEmpty(); header = reader.readLine()) {
            // Consume the headers before replying or resetting the connection.
        }
    }

    private static void respond(Socket socket, String response) throws IOException {
        socket.getOutputStream().write(response.getBytes(StandardCharsets.US_ASCII));
        socket.getOutputStream().flush();
    }

    private static MockHttpServletResponse forward(PrdPreviewPeer peer, URI origin, String method) throws Exception {
        var request = new MockHttpServletRequest(method, ASSET_PATH);
        var response = new MockHttpServletResponse();
        peer.browser(origin, OWNER, request, response, "test-session");
        return response;
    }
}
