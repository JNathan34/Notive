package io.github.jnathan34.folio;

import static org.junit.Assert.*;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.annotation.RequiresApi;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Only for the offline throwaway emulator. Drive the system picker boundary with
 * test-owned MediaStore documents. Never enumerate external files or request
 * storage permissions. The real WebView, file input, resolver and Android bridge
 * still handle every byte. This does not exercise the system Files interface.
 */
@RequiresApi(29)
final class ReviewDocuments implements AutoCloseable {
    static final String ATTACHMENT = "Field 早.bin";
    private final Instrumentation runner;
    private final Context context;
    private final ContentResolver resolver;
    private final List<Uri> created = new ArrayList<>();
    private final String folder = Environment.DIRECTORY_DOWNLOADS + "/NotiveReview-" + UUID.randomUUID();
    private final byte[] sample = new byte[442368];
    private Instrumentation.ActivityMonitor current;
    Uri attachment;
    Uri archive;

    ReviewDocuments(Instrumentation runner) {
        this.runner = runner;
        context = runner.getTargetContext();
        assertEquals("io.github.jnathan34.folio.review", context.getPackageName());
        assertTrue(Build.HARDWARE.contains("ranchu") || Build.HARDWARE.contains("goldfish"));
        resolver = context.getContentResolver();
    }

    private Uri reserve(String name, String mime) {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
        values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, folder);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        assertNotNull(uri);
        created.add(uri);
        return uri;
    }

    private void ready(Uri uri) {
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.IS_PENDING, 0);
        assertEquals(1, resolver.update(uri, values, null, null));
    }

    void prepare() throws IOException {
        // Deliberately incompressible, larger than two transfer chunks.
        new Random(781).nextBytes(sample);
        attachment = reserve(ATTACHMENT, "application/octet-stream");
        try (OutputStream output = resolver.openOutputStream(attachment, "wt")) {
            assertNotNull(output);
            output.write(sample);
        }
        ready(attachment);
        archive = reserve("Notebook 早.zip", "application/zip");
    }

    void expectPicker(String action, Uri uri) throws Exception {
        assertNull(current);
        assertTrue(created.contains(uri));
        IntentFilter filter = new IntentFilter(action);
        filter.addCategory(Intent.CATEGORY_OPENABLE);
        filter.addDataType("*/*");
        Intent selection = new Intent().setData(uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (Intent.ACTION_CREATE_DOCUMENT.equals(action))
            selection.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        current = runner.addMonitor(filter, new Instrumentation.ActivityResult(Activity.RESULT_OK, selection), true);
    }

    void verifyPicker() {
        assertNotNull(current);
        assertEquals(1, current.getHits());
        runner.removeMonitor(current);
        current = null;
    }

    private static void copy(InputStream source, OutputStream destination) throws IOException {
        assertNotNull(source);
        byte[] bytes = new byte[16384];
        int total = 0, length;
        while ((length = source.read(bytes)) != -1) {
            total += length;
            assertTrue("Unexpected synthetic file size.", total <= 4 * 1024 * 1024);
            destination.write(bytes, 0, length);
        }
    }

    private static byte[] bytes(ZipFile zip, ZipEntry entry) throws IOException {
        assertNotNull(entry);
        try (InputStream input = zip.getInputStream(entry)) {
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            copy(input, output);
            return output.toByteArray();
        }
    }

    void verifyArchive(String label, String edit) throws IOException {
        ready(archive);
        File copy = File.createTempFile("review-roundtrip", ".zip", context.getCacheDir());
        try {
            try (InputStream input = resolver.openInputStream(archive);
                 OutputStream output = new FileOutputStream(copy)) {
                copy(input, output);
            }
            assertTrue(copy.length() > 2L * ShellRules.PART);
            try (ZipFile zip = new ZipFile(copy)) {
                assertNotNull(zip.getEntry(".vault/manifest.json"));
                String note = new String(bytes(zip, zip.getEntry("Getting started.md")), StandardCharsets.UTF_8);
                assertTrue(note.contains(label) && note.contains(edit) && note.contains(ATTACHMENT));
                assertArrayEquals(sample, bytes(zip, zip.getEntry("Attachments/" + ATTACHMENT)));
            }
        } finally {
            assertTrue(copy.delete());
        }
    }

    @Override public void close() {
        if (current != null) runner.removeMonitor(current);
        int removed = 0;
        for (Uri uri : created) removed += resolver.delete(uri, null, null);
        assertEquals(created.size(), removed);
    }
}
