package org.examinedhuman.app;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

final class LocalFolder implements DatabaseFiles.Folder {
    private final ContentResolver resolver;
    private final Uri tree, directory;
    private final String parent;
    static void requireLocal(Uri uri) throws IOException {
        if (uri == null || !"content".equals(uri.getScheme()) || !"com.android.externalstorage.documents".equals(uri.getAuthority()))
            throw new IOException("Choose a folder or file under this device’s internal storage or SD card.");
    }
    LocalFolder(ContentResolver resolver, Uri tree) throws IOException {
        this(resolver, tree, DocumentsContract.getTreeDocumentId(tree));
    }
    private LocalFolder(ContentResolver resolver, Uri tree, String parent) throws IOException {
        requireLocal(tree);
        this.resolver = resolver;
        this.tree = tree;
        this.parent = parent;
        this.directory = DocumentsContract.buildDocumentUriUsingTree(tree, parent);
    }
    private String child(String name) throws IOException {
        if (name.isEmpty() || name.contains("/") || name.contains("\\") || name.equals(".") || name.equals(".."))
            throw new IOException("Invalid document name.");
        return parent + (parent.endsWith(":") ? "" : "/") + name;
    }
    private Uri doc(String name) throws IOException {
        return DocumentsContract.buildDocumentUriUsingTree(tree, child(name));
    }
    public Map<String, DatabaseFiles.Entry> list() throws Exception {
        Map<String, DatabaseFiles.Entry> result = new HashMap<>();
        Uri uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent);
        String[] columns = {Document.COLUMN_DISPLAY_NAME, Document.COLUMN_DOCUMENT_ID, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_MIME_TYPE};
        try (Cursor cursor = resolver.query(uri, columns, null, null, null)) {
            if (cursor == null || cursor.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING))
                throw new IOException("Could not inspect the entire folder. Retry after it finishes loading.");
            while (cursor.moveToNext()) {
                String name = cursor.getString(0), id = cursor.getString(1);
                if (Document.MIME_TYPE_DIR.equals(cursor.getString(4)) && !name.equals(DatabaseFiles.BACKUPS)) continue;
                if (!child(name).equals(id) || result.containsKey(name)) throw new IOException("Unsupported or ambiguous file in this folder.");
                result.put(name, new DatabaseFiles.Entry(id, cursor.isNull(2) ? -1 : cursor.getLong(2), cursor.getLong(3)));
            }
        }
        return result;
    }
    static byte[] readBounded(ContentResolver resolver, Uri uri, int limit) throws Exception {
        requireLocal(uri);
        try (InputStream input = resolver.openInputStream(uri);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            if (input == null) throw new IOException("The file could not be opened.");
            byte[] buffer = new byte[65536];
            int n;
            while ((n = input.read(buffer)) != -1) {
                if (output.size() + n > limit) throw new IOException("File exceeds the " + limit / 1048576 + " MiB limit.");
                output.write(buffer, 0, n);
            }
            return output.toByteArray();
        }
    }
    public byte[] read(String name) throws Exception {
        return readBounded(resolver, doc(name), DatabaseFiles.LIMIT);
    }
    private Uri newDocument(String name, String mime) throws Exception {
        Uri created = DocumentsContract.createDocument(resolver, directory, mime, name);
        if (created == null || !child(name).equals(DocumentsContract.getDocumentId(created)))
            throw new IOException("Android could not create the exact file name. Check the folder.");
        return created;
    }
    public void create(String name, byte[] data) throws Exception { write(newDocument(name, "application/octet-stream"), data); }
    /** A new Markdown note; the caller picks a name the folder does not have yet. */
    public void createText(String name, byte[] data) throws Exception { write(newDocument(name, "text/markdown"), data); }
    private void write(Uri created, byte[] data) throws Exception {
        try (ParcelFileDescriptor descriptor = resolver.openFileDescriptor(created, "w")) {
            if (descriptor == null) throw new IOException("Could not write the staged file.");
            try (FileOutputStream stream = new ParcelFileDescriptor.AutoCloseOutputStream(descriptor)) {
                stream.write(data);
                stream.getFD().sync();
            }
        }
    }
    // The caller checks the target name in its own folder listing. The provider never replaces an existing
    // file; it picks a different name, which the document id check below rejects.
    public void rename(String from, String to) throws Exception {
        Uri renamed = DocumentsContract.renameDocument(resolver, doc(from), to);
        if (renamed == null || !child(to).equals(DocumentsContract.getDocumentId(renamed)))
            throw new IOException("The storage provider could not safely rename the file.");
    }
    public void remove(String name) throws Exception {
        if (!DocumentsContract.deleteDocument(resolver, doc(name))) throw new IOException("Cleanup failed.");
    }
    public LocalFolder backups() throws Exception {
        String name = DatabaseFiles.BACKUPS;
        if (!list().containsKey(name)) newDocument(name, Document.MIME_TYPE_DIR);
        return new LocalFolder(resolver, tree, child(name));
    }
}
