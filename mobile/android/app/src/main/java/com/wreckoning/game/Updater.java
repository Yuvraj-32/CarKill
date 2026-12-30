package com.wreckoning.game;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;

/**
 * Replaces the game's files by newer ones from our server, without a new APK (see client/src/App.js).
 * A new version is on trial until its start screen has said ready(). If that doesn't happen, the app goes
 * back to the last version that worked; after two failures it never tries that version again.
 */
@CapacitorPlugin(name = "Updater")
public class Updater extends Plugin {

    private static final String OURS = "Updater", TRIAL = "trial", GOOD = "good", BAD = "bad", STRIKES = "strikes", APK = "apk";
    private static final int TRIAL_MS = 25000;
    private final Handler clock = new Handler(Looper.getMainLooper());
    private final Runnable giveUp = () -> { failed(getContext()); show(prefs(getContext()).getString(GOOD, "")); };
    private volatile boolean busy;

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(OURS, Context.MODE_PRIVATE); }
    private static File root(Context c) { return new File(c.getNoBackupFilesDir(), "game"); }

    /** Before the game's page loads: was the last start of a new version a failure? Is this a newly installed APK? */
    static void beforeStart(Context c) {
        SharedPreferences p = prefs(c);
        long installed = 0;
        try { installed = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).lastUpdateTime; } catch (Exception e) { /* keep 0 */ }
        if (p.getLong(APK, -1) != installed) {          // its own files are the newest we know
            p.edit().clear().putLong(APK, installed).commit();
            startWith(c, "");
            GameFiles.keepOnly(root(c));
        } else if (!p.getString(TRIAL, "").isEmpty()) {
            failed(c);
            startWith(c, p.getString(GOOD, ""));
        }
    }

    private static void failed(Context c) {
        SharedPreferences p = prefs(c);
        String v = p.getString(TRIAL, "");
        if (v.isEmpty()) return;
        int strikes = p.getInt(STRIKES, 0) + 1;
        SharedPreferences.Editor e = p.edit().remove(TRIAL).putInt(STRIKES, strikes);
        if (strikes >= 2) e.putString(BAD, v).putInt(STRIKES, 0);
        e.commit();
    }

    /** What Capacitor loads at the next start: a folder, or "" for the files inside the APK. */
    private static void startWith(Context c, String version) {
        c.getSharedPreferences(com.getcapacitor.plugin.WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putString(com.getcapacitor.plugin.WebView.CAP_SERVER_PATH, version.isEmpty() ? "" : new File(root(c), version).getPath()).commit();
    }

    /** Load that version now, and at every start from now on. */
    private void show(String version) {
        startWith(getContext(), version);
        if (version.isEmpty()) getBridge().setServerAssetPath("public");
        else getBridge().setServerBasePath(new File(root(getContext()), version).getPath());
    }

    /** { version, files: [[path, sha256, size], …], server } → fetches what is new. Tells 'progress' { part: 0…1 }. */
    @PluginMethod
    public void install(PluginCall call) {
        String version = call.getString("version", ""), server = call.getString("server", "");
        JSArray files = call.getArray("files");
        if (files == null || !server.startsWith("https://")) { call.reject("Bad request"); return; }
        if (version.equals(prefs(getContext()).getString(BAD, ""))) { call.reject("That version did not start on this phone"); return; }
        if (busy) { call.reject("Already updating"); return; }
        busy = true;
        new Thread(() -> {
            try {
                List<GameFiles.Item> items = new ArrayList<>();
                for (int i = 0; i < files.length(); i++) { JSONArray f = files.getJSONArray(i); items.add(new GameFiles.Item(f.getString(0), f.getString(1), f.getLong(2))); }
                GameFiles.Source apk = (path) -> getContext().getAssets().open("public/" + path);
                List<GameFiles.Source> have = new ArrayList<>();
                String good = prefs(getContext()).getString(GOOD, "");
                if (!good.isEmpty()) have.add((path) -> new FileInputStream(new File(new File(root(getContext()), good), path)));
                have.add(apk);
                long[] told = { 0 };
                GameFiles.install(root(getContext()), version, items, have, apk, new String[] { "app-config.js" }, server, (done, total) -> {
                    long now = System.currentTimeMillis();
                    if (now - told[0] < 150 && done < total) return;
                    told[0] = now;
                    notifyListeners("progress", new JSObject().put("part", total == 0 ? 1.0 : (double) done / total));
                });
                call.resolve();
            } catch (Exception e) {
                call.reject(String.valueOf(e.getMessage()), e);
            } finally {
                busy = false;
            }
        }, "Updater").start();
    }

    /** { version }: start it. The page reloads. */
    @PluginMethod
    public void use(PluginCall call) {
        String version = call.getString("version", "");
        if (!version.matches("[0-9a-f]{8,64}") || !new File(new File(root(getContext()), version), "bundle.json").isFile()) { call.reject("Not installed"); return; }
        prefs(getContext()).edit().putString(TRIAL, version).commit();
        call.resolve();
        clock.post(() -> { clock.removeCallbacks(giveUp); clock.postDelayed(giveUp, TRIAL_MS); show(version); });
    }

    /** { version }: the start screen of this version works. */
    @PluginMethod
    public void ready(PluginCall call) {
        SharedPreferences p = prefs(getContext());
        String version = call.getString("version", "");
        if (!version.isEmpty() && version.equals(p.getString(TRIAL, ""))) {
            clock.removeCallbacks(giveUp);
            p.edit().remove(TRIAL).putInt(STRIKES, 0).putString(GOOD, version).commit();
            new Thread(() -> GameFiles.keepOnly(root(getContext()), version)).start();
        }
        call.resolve();
    }
}
