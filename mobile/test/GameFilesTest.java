package com.wreckoning.game;

import java.io.*;
import java.nio.file.*;
import java.util.*;

/** Tries the app's updater against a running server. Started by tests/app.test.mjs: server, folder, version, list file, www folder. */
public class GameFilesTest {
    static void check(boolean ok, String what) { if (!ok) throw new AssertionError(what); System.out.println("ok " + what); }
    static boolean fails(String what, Object[] a) {
        try { run(a); return false; } catch (IOException e) { System.out.println("   (" + what + ": " + e.getMessage() + ")"); return true; }
    }
    @SuppressWarnings("unchecked")
    static File run(Object[] a) throws IOException {
        GameFiles.Source www = (GameFiles.Source) a[4];
        return GameFiles.install((File) a[0], (String) a[1], (List<GameFiles.Item>) a[2], (List<GameFiles.Source>) a[3], www, new String[] { "app-config.js" }, (String) a[5], (d, t) -> {});
    }

    public static void main(String[] arg) throws Exception {
        String server = arg[0], version = arg[2]; File root = new File(arg[1]); Path www = Paths.get(arg[4]);
        List<GameFiles.Item> items = new ArrayList<>();
        for (String l : Files.readAllLines(Paths.get(arg[3]))) { String[] p = l.split(" "); items.add(new GameFiles.Item(p[0], p[1], Long.parseLong(p[2]))); }
        GameFiles.Source app = (path) -> new FileInputStream(www.resolve(path).toFile());
        List<GameFiles.Source> none = new ArrayList<>(), have = List.of(app);

        File ready = run(new Object[] { root, version, items, none, app, server });
        check(new File(ready, "bundle.json").isFile() && new File(ready, "app-config.js").isFile(), "everything downloaded");
        for (GameFiles.Item i : items) if (new File(ready, i.path).length() != i.size) throw new AssertionError(i.path);
        check(run(new Object[] { root, version, items, none, app, "http://127.0.0.1:1" }).equals(ready), "already there: no internet needed");

        String v2 = "aaaaaaaaaaaaaaaa";
        check(run(new Object[] { root, v2, items, have, app, "http://127.0.0.1:1" }).isDirectory(), "unchanged files come from the phone, not from the internet");

        String v3 = "bbbbbbbbbbbbbbbb"; GameFiles.Item f = items.get(3);
        List<GameFiles.Item> wrong = new ArrayList<>(items); wrong.set(3, new GameFiles.Item(f.path, "0".repeat(64), f.size));
        check(fails("wrong fingerprint", new Object[] { root, v3, wrong, have, app, server }) && !new File(root, v3).exists(), "a damaged file is refused");
        wrong.set(3, new GameFiles.Item("../../evil.js", f.sha, f.size));
        check(fails("path", new Object[] { root, v3, wrong, have, app, server }), "a path outside the folder is refused");
        check(run(new Object[] { root, v3, items, none, app, server }).isDirectory(), "a broken-off update continues");

        GameFiles.keepOnly(root, version);
        check(Arrays.equals(root.list(), new String[] { version }), "old versions are removed");
    }
}
