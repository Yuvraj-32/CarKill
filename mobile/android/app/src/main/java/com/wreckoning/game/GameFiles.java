package com.wreckoning.game;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.List;

/**
 * Puts a complete, checked copy of the game's files into a folder. Plain Java without Android,
 * so mobile/test/GameFilesTest.java can try it on a computer.
 */
final class GameFiles {

    static final class Item {
        final String path, sha;
        final long size;
        Item(String path, String sha, long size) { this.path = path; this.sha = sha; this.size = size; }
    }

    /** A copy that is already on the phone. */
    interface Source { InputStream open(String path) throws IOException; }
    interface Progress { void at(long done, long total); }

    private static final String NAME = "[A-Za-z0-9_-][A-Za-z0-9_.-]*(/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*";
    private static final long MOST = 200L << 20;

    private GameFiles() {}

    /**
     * Files we have are copied, the others are downloaded; each must have exactly the promised fingerprint.
     * The folder gets its final name only when everything is there. A broken-off download continues next time.
     * @param own files that belong to the installed app and come from `app`, not from the server
     */
    static File install(File root, String version, List<Item> items, List<Source> have, Source app, String[] own, String server, Progress progress) throws IOException {
        if (!version.matches("[0-9a-f]{8,64}")) throw new IOException("Bad version");
        long total = 0, done = 0;
        for (Item i : items) {
            if (!i.path.matches(NAME) || !i.sha.matches("[0-9a-f]{64}") || i.size < 0) throw new IOException("Bad entry: " + i.path);
            total += i.size;
        }
        if (total > MOST) throw new IOException("Too big");
        File ready = new File(root, version), part = new File(root, version + ".part");
        if (new File(ready, "bundle.json").isFile()) return ready;
        delete(ready);
        if (!part.isDirectory() && !part.mkdirs()) throw new IOException("Cannot write to " + part);
        if (part.getUsableSpace() < total + (20L << 20)) throw new IOException("Not enough free space");

        for (Item i : items) {
            File to = new File(part, i.path);
            File dir = to.getParentFile();
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("Cannot write to " + dir);
            if (!isGood(to, i) && !copy(have, i, to)) download(server, i, to);
            done += i.size;
            progress.at(done, total);
        }
        for (String name : own) try (InputStream in = app.open(name)) { write(in, new File(part, name), MOST); }
        try (OutputStream out = new FileOutputStream(new File(part, "bundle.json"))) { out.write(("{\"version\":\"" + version + "\"}").getBytes(StandardCharsets.UTF_8)); }
        if (!part.renameTo(ready)) throw new IOException("Cannot finish " + ready);
        return ready;
    }

    private static boolean isGood(File f, Item i) throws IOException {
        if (!f.isFile() || f.length() != i.size) return false;
        try (InputStream in = new FileInputStream(f)) { return i.sha.equals(write(in, null, i.size)); }
    }

    private static boolean copy(List<Source> have, Item i, File to) {
        for (Source s : have) {
            try (InputStream in = s.open(i.path)) { if (i.sha.equals(write(in, to, i.size))) return true; }
            catch (IOException e) { /* not there, or another version of it */ }
        }
        return false;
    }

    private static void download(String server, Item i, File to) throws IOException {
        IOException last = null;
        for (int attempt = 0; attempt < 3; attempt++) {
            HttpURLConnection c = (HttpURLConnection) new URL(server + "/app/files/" + i.path + "?v=" + i.sha).openConnection();
            try {
                c.setConnectTimeout(15000); c.setReadTimeout(20000); c.setUseCaches(false); c.setInstanceFollowRedirects(false);
                if (c.getResponseCode() != 200) throw new IOException("Answer " + c.getResponseCode() + " for " + i.path);
                try (InputStream in = c.getInputStream()) { if (i.sha.equals(write(in, to, i.size))) return; }
                throw new IOException("Damaged: " + i.path);
            } catch (IOException e) { last = e; } finally { c.disconnect(); }
        }
        throw last;
    }

    /** Copies to `to` (or nowhere) and returns the fingerprint. Stops when there is more than promised. */
    private static String write(InputStream in, File to, long most) throws IOException {
        MessageDigest sum;
        try { sum = MessageDigest.getInstance("SHA-256"); } catch (NoSuchAlgorithmException e) { throw new IOException(e); }
        byte[] b = new byte[65536];
        long all = 0;
        try (OutputStream out = to == null ? null : new FileOutputStream(to)) {
            for (int n; (n = in.read(b)) > 0; ) {
                if ((all += n) > most) throw new IOException("Longer than promised");
                sum.update(b, 0, n);
                if (out != null) out.write(b, 0, n);
            }
        }
        StringBuilder s = new StringBuilder();
        for (byte x : sum.digest()) s.append(Character.forDigit((x >> 4) & 15, 16)).append(Character.forDigit(x & 15, 16));
        return s.toString();
    }

    /** Remove every version except these. */
    static void keepOnly(File root, String... versions) {
        File[] all = root.listFiles();
        if (all == null) return;
        for (File f : all) {
            boolean keep = false;
            for (String v : versions) keep |= f.getName().equals(v);
            if (!keep) delete(f);
        }
    }

    static void delete(File f) {
        File[] in = f.listFiles();
        if (in != null) for (File x : in) delete(x);
        f.delete();
    }
}
