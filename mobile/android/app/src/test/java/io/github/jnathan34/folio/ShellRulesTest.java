package io.github.jnathan34.folio;

import static org.junit.Assert.*;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class ShellRulesTest {
    @Rule public final TemporaryFolder temporary = new TemporaryFolder();

    @Test public void pairingIsStrictAndOriginBound() {
        String proof = "A1_-".repeat(10);
        String page = "https://cloud.example:8045/pair/#" + proof;
        assertEquals(page, ShellRules.pairing(page));
        for (String invalid : new String[]{
                "http://cloud.example", "https://cloud.example/", "https://cloud.example?",
                "https://cloud.example:443", "https://cloud.example:0", "https://cloud.example:88888",
                "https://CLOUD.example", "https://user:password@cloud.example",
                "https://cloud.example.", "https://cloud.example#code",
                "https://cloud.example/%2e/", "https://notive.localhost",
                "https://127.1", "https://10.0.0.001", "https://cloud.example\\@other.example",
                "https://0x7f000001", "https://127.0.0.0x1", "https://tauri.localhost",
                "https://[0:0:0:0:0:0:0:1]", "https://[2001:0db8::1]", "https://[0:0:1::2:3:4]"
        }) {
            assertThrows(IllegalArgumentException.class, () -> ShellRules.origin(invalid));
            assertThrows(IllegalArgumentException.class, () -> ShellRules.pairing(invalid + "/pair/#" + proof));
        }
        for (String invalid : new String[]{page + "\n", page + "?a", page + "/b", page.replace("#", "?x#"),
                page.replace(proof, "short"), page.replace(proof, proof.repeat(3)),
                page.replace("/pair/", "/pair/../pair/"), page.replace("pair", "other")})
            assertThrows(IllegalArgumentException.class, () -> ShellRules.pairing(invalid));
    }

    @Test public void onlyBoundedNamesAndOpaqueSessions() {
        for (String name : new String[]{"", " ", ".secret", "../note", "\\note", "note\n.png", "a:b",
                "note\u202Egpj.exe", "e\u0301", "日".repeat(74)})
            assertThrows(IllegalArgumentException.class, () -> ShellRules.filename(name));
        assertEquals("山と海 – café.md", ShellRules.filename("山と海 – café.md"));
        assertEquals("text/markdown", ShellRules.contentType("海.md"));
        assertThrows(IllegalArgumentException.class, () -> ShellRules.session(null));
        assertThrows(IllegalArgumentException.class, () -> ShellRules.session("e".repeat(31)));
        assertThrows(IllegalArgumentException.class, () -> ShellRules.session("e".repeat(42)));
        assertThrows(IllegalArgumentException.class, () -> ShellRules.session("e".repeat(44)));
        assertThrows(IllegalArgumentException.class, () -> ShellRules.session("e".repeat(42) + "."));
    }

    @Test public void acceptsCanonicalHttpsAddressesWithoutNetworkResolution() {
        for (String origin : new String[]{"https://127.0.0.1:9443", "https://[::1]",
                "https://[2001:db8::1]:5000", "https://[1:2:3:0:4:5:6:7]", "https://[::1:0:0:2:3:4]",
                "https://xn--bcher-kva.example", "https://cloud-2.example"})
            assertEquals(origin, ShellRules.origin(origin));
    }

    @Test public void freshExportRefusesBadChunksAndRequiresExactContent() throws Exception {
        byte[] text = "\ufeff---\r\nunknown: '早'\r\n---\r\n".getBytes(StandardCharsets.UTF_8);
        StagedExport job = new StagedExport(temporary.getRoot(), "café.md", text.length);
        try {
            assertThrows(IllegalArgumentException.class, () -> job.append("wrong", 0, text));
            assertThrows(IllegalArgumentException.class, () -> job.append(job.id, 1, text));
            job.append(job.id, 0, Arrays.copyOf(text, 10));
            assertThrows(IllegalStateException.class, () -> job.seal(job.id));
            assertThrows(IllegalArgumentException.class, () -> job.append(job.id, 0, text));
            job.append(job.id, 10, Arrays.copyOfRange(text, 10, text.length));
            job.seal(job.id);
            ByteArrayOutputStream saved = new ByteArrayOutputStream();
            job.publish(saved);
            assertArrayEquals(text, saved.toByteArray());
            job.verify(new ByteArrayInputStream(saved.toByteArray()), null);
            text[2] ^= 1;
            assertThrows(IOException.class, () -> job.verify(new ByteArrayInputStream(text), null));
            assertThrows(IOException.class, () -> job.verify(new ByteArrayInputStream(new byte[0]), null));
        } finally {
            job.discard();
        }
        assertEquals(0, temporary.getRoot().listFiles().length);
    }

    @Test public void zeroBytesAreValidAndInterruptedStagingIsDisposable() throws Exception {
        StagedExport empty = new StagedExport(temporary.getRoot(), "empty.txt", 0);
        empty.seal(empty.id);
        ByteArrayOutputStream written = new ByteArrayOutputStream();
        empty.publish(written);
        assertEquals(0, written.size());
        empty.discard();
        StagedExport interrupted = new StagedExport(temporary.getRoot(), "pending.zip", 20);
        interrupted.append(interrupted.id, 0, new byte[3]);
        interrupted.discard();
        assertEquals(0, temporary.getRoot().listFiles().length);
        assertThrows(IllegalArgumentException.class, () ->
                new StagedExport(temporary.getRoot(), "large", ShellRules.MAX_EXPORT + 1));
    }
}
