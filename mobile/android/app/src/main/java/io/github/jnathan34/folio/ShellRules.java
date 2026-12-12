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
        if (hostname == null || hostname.equals(HOST) || hostname.equals("tauri.localhost") || hostname.endsWith(".")
                || hostname.length() > 253 || port == 443 || port > 65535)
            throw new IllegalArgumentException();
        if (hostname.contains(":")) {
            checkIpv6(raw.substring(raw.indexOf('[') + 1, raw.indexOf(']')));
            return raw;
        }
        for (String label : hostname.split("\\.", -1)) {
            if (!label.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) throw new IllegalArgumentException();
        }
        // Don't accept the alternate IPv4 spellings normalized by a browser.
        if (hostname.matches("[0-9.]+")) {
            String[] parts = hostname.split("\\.");
            if (parts.length != 4) throw new IllegalArgumentException();
            for (String part : parts)
                if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255)
                    throw new IllegalArgumentException();
        } else if (hostname.substring(hostname.lastIndexOf('.') + 1).matches("0x[0-9a-f]*|[0-9]+"))
            throw new IllegalArgumentException();
        return raw;
    }

    // URI has parsed the literal already. Match the browser's canonical spelling:
    // no leading zeros, compress the first longest run of at least two zero groups.
    private static void checkIpv6(String literal) {
        String[] halves = literal.split("::", -1);
        String[] left = halves[0].isEmpty() ? new String[0] : halves[0].split(":", -1);
        String[] right = halves.length < 2 || halves[1].isEmpty() ? new String[0] : halves[1].split(":", -1);
        int omitted = 8 - left.length - right.length;
        if (halves.length > 2 || (halves.length == 1 ? omitted != 0 : omitted < 2))
            throw new IllegalArgumentException();
        int run = 0, best = 1, start = -1;
        for (int i = 0; i < 8; i++) {
            String group = i < left.length ? left[i] : i < left.length + omitted ? "0" : right[i - left.length - omitted];
            if (!group.matches("0|[1-9a-f][0-9a-f]{0,3}")) throw new IllegalArgumentException();
            run = group.equals("0") ? run + 1 : 0;
            if (run > best) {
                best = run;
                start = i - run + 1;
            }
        }
        if (start >= 0 && (start != left.length || best != omitted)) throw new IllegalArgumentException();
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
        if (token == null || !token.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException();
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
