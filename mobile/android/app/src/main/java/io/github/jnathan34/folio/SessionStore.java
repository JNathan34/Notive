package io.github.jnathan34.folio;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** Only the application's short-lived opaque session crosses this boundary. */
final class SessionStore {
    private static final String ALIAS = "io.github.jnathan34.folio.sessions.v1";
    private static final String STORE = "AndroidKeyStore";
    private final File directory;

    SessionStore(Context context) {
        directory = context.getNoBackupFilesDir();
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance(STORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(ALIAS, null);
        if (existing != null) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return generator.generateKey();
    }

    private byte[] context(String origin) {
        return (ALIAS + ":" + ShellRules.origin(origin)).getBytes(StandardCharsets.UTF_8);
    }

    AtomicFile file(String origin) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(context(origin));
        String name = Base64.encodeToString(hash, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
        return new AtomicFile(new File(directory, "session-" + name));
    }

    synchronized String get(String origin) throws Exception {
        byte[] envelope;
        AtomicFile source = file(origin);
        try {
            envelope = source.readFully();
        } catch (FileNotFoundException e) {
            if (source.getBaseFile().exists()) throw e;
            return null;
        }
        if (envelope.length < 60 || envelope.length > 156) throw new IllegalStateException();
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Arrays.copyOf(envelope, 12)));
        cipher.updateAAD(context(origin));
        return ShellRules.session(new String(cipher.doFinal(envelope, 12, envelope.length - 12),
                StandardCharsets.US_ASCII));
    }

    synchronized void set(String origin, String token) throws Exception {
        AtomicFile target = file(origin);
        if (token == null) {
            target.delete();
            if (target.getBaseFile().exists()) throw new IllegalStateException();
            return;
        }
        byte[] plaintext = ShellRules.session(token).getBytes(StandardCharsets.US_ASCII);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        cipher.updateAAD(context(origin));
        byte[] encrypted = cipher.doFinal(plaintext);
        if (cipher.getIV().length != 12) throw new IllegalStateException();
        FileOutputStream stream = target.startWrite();
        try {
            stream.write(cipher.getIV());
            stream.write(encrypted);
            target.finishWrite(stream);
        } catch (Exception error) {
            target.failWrite(stream);
            throw error;
        }
        if (!token.equals(get(origin))) throw new IllegalStateException();
    }
}
