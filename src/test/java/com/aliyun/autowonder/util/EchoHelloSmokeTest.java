package com.aliyun.autowonder.util;

import org.junit.jupiter.api.Test;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Ticket 50466 smoke verification: qodercli 1.1.31 MCP token compatibility, which requires running `echo hello`.
 */
class EchoHelloSmokeTest {

    @Test
    void shouldEchoHelloFromShell() throws Exception {
        Process process = new ProcessBuilder("echo", "hello")
                .redirectErrorStream(true)
                .start();
        String output;
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(process.getInputStream(), StandardCharsets.UTF_8))) {
            output = reader.readLine();
        }
        int exitCode = process.waitFor();

        assertEquals(0, exitCode, "echo hello should exit normally");
        assertEquals("hello", output);
    }
}
