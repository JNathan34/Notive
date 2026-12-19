package io.github.jnathan34.folio;

import java.io.File;
import java.io.FileInputStream;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.RSAPublicKeySpec;

/** Trusted record format shared with the Windows installer and Web Crypto. */
final class ReviewUpdate {
    final int build;
    final int size;
    final String version;
    private final byte[] digest;

    private static byte[] decode(String text, int count) {
        if (text == null || text.length() != count * 2 || !text.matches("[a-f0-9]+"))
            throw new IllegalArgumentException();
        byte[] out = new byte[count];
        for (int i = 0; i < count; i++) out[i] = (byte) Integer.parseInt(text.substring(2*i, 2*i+2), 16);
        return out;
    }

    private static long versionNumber(String value) {
        if (!value.matches("(0|[1-9][0-9]{0,5})(\\.(0|[1-9][0-9]{0,5})){2}"))
            throw new IllegalArgumentException();
        long number = 0;
        for (String digit : value.split("\\.")) number = number * 1000000L + Integer.parseInt(digit);
        return number;
    }

    ReviewUpdate(String text, String signature, String modulus, int installed, String current) throws Exception {
        if (text == null || text.length() > 1024) throw new IllegalArgumentException();
        Signature verifier = Signature.getInstance("SHA256withRSA");
        verifier.initVerify(KeyFactory.getInstance("RSA").generatePublic(new RSAPublicKeySpec(
                new BigInteger(1, decode(modulus, 384)), BigInteger.valueOf(65537))));
        verifier.update(text.getBytes(StandardCharsets.UTF_8));
        if (!verifier.verify(decode(signature, 384))) throw new IllegalArgumentException();
        String[] lines = text.split("\n", -1);
        if (lines.length != 8 || !lines[0].equals("Notive update 1") || !lines[1].equals("android-review")
                || !lines[4].matches("private|direct") || !lines[3].matches("[1-9][0-9]{0,9}")
                || !lines[5].matches("[1-9][0-9]{0,7}") || lines[7].isEmpty() || lines[7].length() > 360
                || !lines[7].matches("[^\\p{Cc}\\p{Cf}\\u2028\\u2029]+"))
            throw new IllegalArgumentException();
        version = lines[2];
        build = Integer.parseInt(lines[3]);
        size = Integer.parseInt(lines[5]);
        if (versionNumber(version) < versionNumber(current) || build <= installed || build > 2100000000
                || size > 25 * 1024 * 1024) throw new IllegalArgumentException();
        digest = decode(lines[6], 32);
    }

    void verifyFile(File file) throws Exception {
        if (file.length() != size) throw new IllegalArgumentException();
        MessageDigest hash = MessageDigest.getInstance("SHA-256");
        try (FileInputStream input = new FileInputStream(file)) {
            byte[] buffer = new byte[65536];
            for (int n; (n = input.read(buffer)) != -1;) hash.update(buffer, 0, n);
        }
        if (!MessageDigest.isEqual(digest, hash.digest())) throw new IllegalArgumentException();
    }
}
