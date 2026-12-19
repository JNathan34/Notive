package io.github.jnathan34.folio;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.interfaces.RSAPublicKey;
import org.junit.BeforeClass;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;
import static org.junit.Assert.*;

public final class ReviewUpdateTest {
    private static KeyPair example;
    private static String publicPart;
    private static String record;
    private static final byte[] contents = "demo".getBytes(StandardCharsets.UTF_8);
    @Rule public TemporaryFolder temp = new TemporaryFolder();

    private static String hex(byte[] input) {
        StringBuilder out = new StringBuilder();
        for (byte b : input) out.append(String.format("%02x", b));
        return out.toString();
    }

    @BeforeClass public static void setup() throws Exception {
        KeyPairGenerator make = KeyPairGenerator.getInstance("RSA");
        make.initialize(3072);
        example = make.generateKeyPair();
        publicPart = ((RSAPublicKey) example.getPublic()).getModulus().toString(16);
        record = "Notive update 1\nandroid-review\n0.10.0\n13\nprivate\n4\n"
                + hex(MessageDigest.getInstance("SHA-256").digest(contents)) + "\nExample update 旅";
    }

    private static String sign(String text) throws Exception {
        Signature signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(example.getPrivate());
        signer.update(text.getBytes(StandardCharsets.UTF_8));
        return hex(signer.sign());
    }

    private static ReviewUpdate read(String message, String signed) throws Exception {
        return new ReviewUpdate(message, sign(signed), publicPart, 12, "0.9.2");
    }

    @Test public void mustVerifyBeforeAskingForPermission() throws Exception {
        assertThrows(IllegalArgumentException.class, () -> read(record + "!", record));
        assertThrows(IllegalArgumentException.class, () -> new ReviewUpdate(
                record, sign(record), BuildConfig.UPDATE_PUBLISHER, 12, "0.9.2"));
        assertEquals(13, read(record, record).build);
        String direct = record.replace("private", "direct");
        assertEquals("0.10.0", read(direct, direct).version);
    }

    @Test public void evenSignedPackagesMustTargetThisInstall() {
        for (String message : new String[]{
                record.replace("android-review", "android-play"), record.replace("private", "play"),
                record.replace("0.10.0", "0.9.1"), record.replace("0.10.0", "0.09.3"),
                record.replace("\n13\n", "\n12\n"), record.replace("\n13\n", "\n11\n"),
                record.replace("\n4\n", "\n26214401\n"), record + "\nOther", record + "\u202e"
        }) assertThrows(IllegalArgumentException.class, () -> read(message, message));
    }

    @Test public void onlyAnExactCopyCanReachTheInstaller() throws Exception {
        File file = temp.newFile();
        ReviewUpdate update = read(record, record);
        assertThrows(IllegalArgumentException.class, () -> update.verifyFile(file));
        try (FileOutputStream stream = new FileOutputStream(file)) { stream.write(contents); }
        update.verifyFile(file);
        try (FileOutputStream stream = new FileOutputStream(file)) { stream.write(new byte[4]); }
        assertThrows(IllegalArgumentException.class, () -> update.verifyFile(file));
    }
}
