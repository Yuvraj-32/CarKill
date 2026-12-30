package com.wreckoning.game;

import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/** The game's window: the whole screen except the strip with the camera hole, and it never dims while playing. */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        Updater.beforeStart(this);
        registerPlugin(Updater.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams p = getWindow().getAttributes();
            p.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(p);
        }
        // Keep buttons out from under the camera hole, and the name box above the keyboard.
        ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content), (view, insets) -> {
            Insets hole = insets.getInsets(WindowInsetsCompat.Type.displayCutout()), keys = insets.getInsets(WindowInsetsCompat.Type.ime());
            view.setPadding(hole.left, hole.top, hole.right, Math.max(hole.bottom, keys.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
        // Sounds may start without another tap.
        getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
    }

    /** Android brings its bars back after the keyboard or another app was in front. */
    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus) return;
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        bars.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        bars.hide(WindowInsetsCompat.Type.systemBars());
    }
}
