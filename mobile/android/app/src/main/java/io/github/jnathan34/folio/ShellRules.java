package io.github.jnathan34.folio;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.util.Locale;

/** Pure checks shared by instrumented code and the host-side test suite. */
final class ShellRules {
    private ShellRules() {}

    static final String HOST = "notive.localhost";
    static final int PART = 192 * 1024;
    static final int MAX_EXPORT = 600 * 1024 * 1024;

    static String origin(String raw) {
        if (raw == null || raw.length() > 300
                || !raw.matches("https://(?:[a-z0-9.-]+|\\[[a-f0-9:]+\\])(?::[1-9][0-9]{0,4})?"))
            throw new IllegalArgumentException();
        URI uri = URI.create(raw);
        String hostname = uri.getHost();
        int port = uri.getPort();
        if (hostname == null || hostname.equals(HOST) || hostname.endsWith(".")
                || hostname.length() > 253 || port == 443 || port > 65535)
            throw new IllegalArgumentException();
        // Don't accept the alternate IPv4 spellings normalized by a browser.
        if (hostname.matches("[0-9.]+")) {
            String[] parts = hostname.split("\\.");
            if (parts.length != 4) throw new IllegalArgumentException();
            for (String part : parts)
                if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255)
                    throw new IllegalArgumentException();
        }
        return raw;
    }

    static String pairing(String raw) {
        if (raw == null || raw.length() > 400) throw new IllegalArgumentException();
        int at = raw.indexOf("/pair/#");
        if (at < 0 || !raw.substring(at + 7).matches("[a-zA-Z0-9_-]{32,80}"))
            throw new IllegalArgumentException();
        origin(raw.substring(0, at));
        return raw;
    }

    static String session(String token) {
        if (token == null || !token.matches("[A-Za-z0-9_-]{32,128}")) throw new IllegalArgumentException();
        return token;
    }

    static String filename(String name) {
        if (name == null || name.trim().isEmpty() || name.startsWith(".") || name.endsWith(".")
                || name.endsWith(" ") || name.getBytes(StandardCharsets.UTF_8).length > 220
                || !Normalizer.isNormalized(name, Normalizer.Form.NFC)
                || name.matches("(?s).*[\\x00-\\x1f\\x7f/\\\\:*?\"<>|\\u202a-\\u202e\\u2066-\\u2069].*"))
            throw new IllegalArgumentException();
        return name;
    }

    static String contentType(String name) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".md")) return "text/markdown";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpeg") || lower.endsWith(".jpg")) return "image/jpeg";
        return "application/octet-stream";
    }
}
