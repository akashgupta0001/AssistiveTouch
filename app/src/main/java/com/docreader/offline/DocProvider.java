package com.docreader.offline;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;

/** Read-only access to the app's private copies, so they can be shared with other apps. */
public class DocProvider extends ContentProvider {
    @Override public boolean onCreate() { return true; }

    private File file(Uri uri) throws FileNotFoundException {
        String id = uri.getPathSegments().isEmpty() ? "" : uri.getPathSegments().get(0);
        if (!id.matches("[0-9a-f]{32}")) throw new FileNotFoundException();
        return new File(new File(getContext().getFilesDir(), "docs"), id);
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("read only");
        return ParcelFileDescriptor.open(file(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String s, String[] a, String o) {
        String[] cols = projection != null ? projection : new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor c = new MatrixCursor(cols, 1);
        MatrixCursor.RowBuilder row = c.newRow();
        for (String col : cols) {
            Object v = null;
            if (OpenableColumns.DISPLAY_NAME.equals(col)) v = uri.getLastPathSegment();
            else if (OpenableColumns.SIZE.equals(col)) {
                try { v = file(uri).length(); } catch (FileNotFoundException ignored) { }
            }
            row.add(v);
        }
        return c;
    }

    @Override public String getType(Uri uri) { return MainActivity.mimeFor(uri.getLastPathSegment(), null); }
    @Override public Uri insert(Uri uri, ContentValues v) { return null; }
    @Override public int delete(Uri uri, String s, String[] a) { return 0; }
    @Override public int update(Uri uri, ContentValues v, String s, String[] a) { return 0; }
}
