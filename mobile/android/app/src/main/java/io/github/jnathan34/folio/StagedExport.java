package io.github.jnathan34.folio;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.MessageDigest;
import java.util.UUID;

/** A picker only sees a complete staging file. The source vault is never changed. */
final class StagedExport {
    final String id = UUID.randomUUID().toString();
    final String name;
    private final int expected;
    private final File file;
    private final MessageDigest digest;
    private int received;
    private byte[] hash;

    StagedExport(File directory, String name, int size) throws Exception {
        this.name = ShellRules.filename(name);
        if (size < 0 || size > ShellRules.MAX_EXPORT) throw new IllegalArgumentException();
        expected = size;
        digest = MessageDigest.getInstance("SHA-256");
        file = File.createTempFile("vault-", ".part", directory);
    }

    void append(String request, int offset, byte[] bytes) throws IOException {
        if (!id.equals(request) || hash != null || offset != received || bytes.length == 0
                || bytes.length > ShellRules.PART || received + bytes.length > expected)
            throw new IllegalArgumentException();
        try (FileOutputStream stream = new FileOutputStream(file, true)) {
            stream.write(bytes);
        }
        digest.update(bytes);
        received += bytes.length;
    }

    void seal(String request) throws IOException {
        if (!id.equals(request) || hash != null || received != expected || file.length() != expected)
            throw new IllegalStateException();
        try (FileOutputStream stream = new FileOutputStream(file, true)) {
            stream.getFD().sync();
        }
        hash = digest.digest();
    }

    void publish(OutputStream destination) throws Exception {
        if (destination == null || hash == null) throw new IllegalStateException();
        try (InputStream input = new FileInputStream(file)) {
            verify(input, destination);
        }
        destination.flush();
    }

    void verify(InputStream input, OutputStream output) throws Exception {
        if (input == null || hash == null) throw new IllegalStateException();
        int count = 0;
        byte[] buffer = new byte[65536];
        MessageDigest check = MessageDigest.getInstance("SHA-256");
        for (int n; (n = input.read(buffer)) != -1;) {
            if (n <= 0 || count + n > expected) throw new IOException();
            if (output != null) output.write(buffer, 0, n);
            check.update(buffer, 0, n);
            count += n;
        }
        if (count != expected || !MessageDigest.isEqual(check.digest(), hash)) throw new IOException();
    }

    void discard() {
        if (!file.delete() && file.exists()) file.deleteOnExit();
    }
}
