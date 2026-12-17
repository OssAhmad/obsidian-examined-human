package org.examinedhuman.app;

import java.io.IOException;
import java.security.MessageDigest;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.UUID;
import java.util.regex.Pattern;

/** Only the local folder selected by the user. No path supplied by a note or SQL result is accepted. */
final class DatabaseFiles {
    static final int LIMIT = 64 * 1024 * 1024;
    static final String BACKUPS = ".examined-human-backups";
    static final class Entry {
        final String id;
        final long size;
        final long modified;
        Entry(String id, long size, long modified) {
            this.id = id;
            this.size = size;
            this.modified = modified;
        }
        String fingerprint() { return id + ":" + size + ":" + modified; }
    }
    interface Folder {
        Map<String, Entry> list() throws Exception;
        byte[] read(String name) throws Exception;
        void create(String name, byte[] data) throws Exception;
        void rename(String from, String to) throws Exception;
        void remove(String name) throws Exception;
        Folder backups() throws Exception;
    }
    static final class Saved {
        String backup = "";
        String warning = "";
        /** Fingerprint of the file as saved, so the page can skip re-reading it. */
        String stamp = "";
        /** Milliseconds per step, for opt-in profiling in the page. */
        final Map<String, Long> timings = new LinkedHashMap<>();
        private long mark = System.nanoTime();
        void lap(String step) {
            long now = System.nanoTime();
            timings.put(step, (now - mark) / 1_000_000);
            mark = now;
        }
    }
    static final class Loaded {
        final byte[] bytes;
        final String stamp;
        Loaded(byte[] bytes, String stamp) { this.bytes = bytes; this.stamp = stamp; }
    }
    private static final String CHANGED = "The database changed since you opened it. Refresh and review the edit again.";
    private static final String RACED = "Another writer changed this file. Inspect the folder before retrying.";
    private final Folder folder;
    DatabaseFiles(Folder folder) { this.folder = folder; }

    static boolean validName(String name) {
        return name != null && name.length() <= 180 && name.equals(name.trim())
            && name.matches("(?i)[^/\\\\:*?\"<>|\\p{Cntrl}]+\\.db")
            && !name.matches("(?i).*\\.before-daily-import-\\d{17}\\.db");
    }

    static String hash(byte[] bytes) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder text = new StringBuilder();
        for (byte b : digest) text.append(String.format(Locale.ROOT, "%02x", b & 255));
        return text.toString();
    }

    private Entry guard(String name) throws Exception { return guard(name, ""); }

    private Entry guard(String name, String ownRollback) throws Exception {
        return guard(folder.list(), name, ownRollback);
    }

    /** Rejects a pending SQLite write, a foreign interrupted save or a case mismatch in one folder listing. */
    private static Entry guard(Map<String, Entry> entries, String name, String ownRollback) throws Exception {
        if (!validName(name)) throw new IOException("Choose a local file ending in .db.");
        for (String file : entries.keySet()) {
            if (file.equalsIgnoreCase(name) && !file.equals(name)) throw new IOException("Use the exact database name.");
            Entry item = entries.get(file);
            boolean wal = file.equalsIgnoreCase(name + "-wal");
            boolean journal = file.equalsIgnoreCase(name + "-journal");
            if ((wal || journal) && (item.size < 0 || item.size > (wal ? 32 : 0))) {
                throw new IOException("SQLite has a pending write. Close the other app and refresh. Leave journal and WAL files in place.");
            }
            if (file.startsWith(name + ".eh-") && file.endsWith(".old") && !file.equals(ownRollback)) {
                throw new IOException("An interrupted save left " + file + " in your folder. Preserve both files and check them before continuing.");
            }
        }
        return entries.get(name);
    }

    String fingerprint(String name) throws Exception {
        Entry entry = guard(name);
        if (entry == null) throw new IOException("File unavailable. Choose the folder and database again.");
        return entry.fingerprint();
    }

    /** Reads the file while its fingerprint stays the same, and returns that fingerprint. */
    Loaded load(String name) throws Exception {
        String before = fingerprint(name);
        byte[] bytes = folder.read(name);
        String after = fingerprint(name);
        if (!before.equals(after)) throw new IOException("The file changed while opening. Refresh and retry.");
        return new Loaded(bytes, after);
    }

    byte[] read(String name) throws Exception { return load(name).bytes; }

    // The folder implementation creates only the exact name requested and never replaces a file.
    private static void createVerified(Folder target, String name, byte[] bytes, String hash) throws Exception {
        target.create(name, bytes);
        if (!hash(target.read(name)).equals(hash)) throw new IOException("Could not verify the new file. The database was not replaced.");
    }

    // SAF cannot lock other writers or atomically replace an existing document.
    // Stage alongside the original, verify, then use two renames. A crash leaves a recoverable original.
    // `stamp` is the fingerprint the page last opened or saved. When it still matches, the early content check
    // is skipped; the copy moved aside is always hashed against `expected` before the new file takes its place.
    Saved save(String name, String expected, String stamp, byte[] bytes, String checksum, boolean daily, int keep,
               RunnableCheck checkNote) throws Exception {
        Saved result = new Saved();
        if (bytes.length > LIMIT || bytes.length < 100 || !hash(bytes).equals(checksum))
            throw new IOException("The staged database is incomplete.");
        if (expected.isEmpty()) {
            if (guard(name) != null) throw new IOException("That file already exists. Choose another name.");
        } else {
            Entry current = guard(name);
            if (current == null) throw new IOException("File unavailable. Choose the folder and database again.");
            if (!current.fingerprint().equals(stamp) && !hash(read(name)).equals(expected)) throw new IOException(CHANGED);
        }
        result.lap("check");
        Folder backups = null;
        if (daily && !expected.isEmpty()) {
            backups = folder.backups();
            SimpleDateFormat format = new SimpleDateFormat("yyyyMMddHHmmssSSS", Locale.ROOT);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            result.backup = name.substring(0, name.length() - 3) + ".before-daily-import-" + format.format(new Date()) + name.substring(name.length() - 3);
            byte[] original = read(name);
            if (!hash(original).equals(expected)) throw new IOException("Database changed before backup.");
            createVerified(backups, result.backup, original, expected);
            result.lap("backup");
        }
        String prefix = name + ".eh-" + UUID.randomUUID();
        String temp = prefix + ".new", old = prefix + ".old";
        boolean moved = false;
        Entry aside = null;
        Map<String, Entry> entries;
        try {
            createVerified(folder, temp, bytes, checksum);
            checkNote.run();
            result.lap("stage");
            if (!expected.isEmpty()) {
                folder.rename(name, old);
                moved = true;
            }
            // Only our own .old may exist during this swap, and it must hold exactly the reviewed bytes.
            entries = folder.list();
            if (guard(entries, name, old) != null) throw new IOException(RACED);
            if (moved) {
                aside = entries.get(old);
                if (aside == null || !hash(folder.read(old)).equals(expected)) throw new IOException(RACED);
            }
            result.lap("aside");
            folder.rename(temp, name);
            entries = folder.list();
            Entry saved = guard(entries, name, old);
            if (saved == null || saved.size != bytes.length || !hash(folder.read(name)).equals(checksum))
                throw new IOException("The saved database did not pass verification.");
            result.stamp = saved.fingerprint();
            result.lap("swap");
        } catch (Exception failure) {
            if (moved) {
                try {
                    if (folder.list().containsKey(name)) throw new IOException();
                    folder.rename(old, name);
                } catch (Exception recovery) {
                    throw new IOException("Save interrupted. The original is " + old + ". Keep it and inspect the folder before retrying.");
                }
            }
            try {
                if (folder.list().containsKey(temp) && hash(folder.read(temp)).equals(checksum)) folder.remove(temp);
            } catch (Exception ignored) { /* Only our own staged file is eligible. */ }
            throw failure;
        }
        if (moved) {
            // Remove the copy moved aside only while it is still the file whose content was verified above.
            Entry still = entries.get(old);
            try {
                if (still == null || still.size != aside.size || still.modified != aside.modified) throw new IOException();
                folder.remove(old);
            } catch (Exception failure) { result.warning = "Saved. The recovery file " + old + " needs review."; }
            result.lap("cleanup");
        }
        if (backups != null && keep > 0) {
            try {
                String stem = Pattern.quote(name.substring(0, name.length() - 3));
                String suffix = Pattern.quote(name.substring(name.length() - 3));
                Pattern exact = Pattern.compile(stem + "\\.before-daily-import-\\d{17}" + suffix);
                ArrayList<String> files = new ArrayList<>();
                for (String file : backups.list().keySet()) if (exact.matcher(file).matches() && !file.equals(result.backup)) files.add(file);
                Collections.sort(files, Collections.reverseOrder());
                for (int i = keep - 1; i < files.size(); i++) backups.remove(files.get(i));
            } catch (Exception failed) { result.warning += " Saved. Older Daily backups could not all be removed."; }
        }
        return result;
    }
    interface RunnableCheck { void run() throws Exception; }
}
