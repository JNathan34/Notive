package io.github.jnathan34.folio;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Base64;

/** Host JVM only. Exercises the production stager with the browser's exact chunk boundaries. */
public final class ExportProbe {
    private static void require(boolean ok) {
        if (!ok) throw new AssertionError("Unexpected export result");
    }

    public static void main(String[] args) throws Exception {
        Path folder = Path.of(args[0]);
        Path target = folder.resolve("delivered.zip");
        var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.US_ASCII));
        var base64 = Base64.getDecoder();
        String name = new String(base64.decode(reader.readLine()), StandardCharsets.UTF_8);
        int size = Integer.parseInt(reader.readLine());
        require(size > 2 * ShellRules.PART && size < 1024 * 1024);
        require("application/zip".equals(ShellRules.contentType(name)));
        StagedExport job = new StagedExport(folder.toFile(), name, size);
        try {
            for (String line; (line = reader.readLine()) != null;) {
                int split = line.indexOf(' ');
                int offset = Integer.parseInt(line.substring(0, split));
                job.append(job.id, offset, base64.decode(line.substring(split + 1)));
            }
            job.seal(job.id);
            // A destination fails partway through the write. Never report success for it.
            try {
                job.publish(new OutputStream() {
                    private int remaining = 78000;
                    @Override public void write(int value) throws IOException {
                        if (--remaining == 0) throw new IOException("Synthetic interruption");
                    }
                });
                throw new AssertionError("A partial write was accepted");
            } catch (IOException expected) {
                require("Synthetic interruption".equals(expected.getMessage()));
            }
            // Save to an independent file, reopen, and check against the sealed digest.
            try (var output = Files.newOutputStream(target)) {
                job.publish(output);
            }
            try (var input = Files.newInputStream(target)) {
                job.verify(input, null);
            }
            byte[] changed = Files.readAllBytes(target);
            require(changed.length == size);
            changed[size / 2] ^= 1;
            try {
                job.verify(new ByteArrayInputStream(changed), null);
                throw new AssertionError("Changed bytes were accepted");
            } catch (IOException expected) {
                // Expected from StagedExport.verify.
            }
        } finally {
            job.discard();
        }
        try (var items = Files.list(folder)) {
            require(items.noneMatch(file -> file.getFileName().toString().endsWith(".part")));
        }
    }
}
