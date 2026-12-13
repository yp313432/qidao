package com.yanping.qidao;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.animation.DecelerateInterpolator;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "MessageCapsule")
public class MessageCapsulePlugin extends Plugin {
    private static final long DISPLAY_MS = 3900;
    private static final long CONTENT_EXIT_MS = 110;
    private static final long SHELL_EXIT_MS = 190;
    private static final float COMPACT_WIDTH = .34f;
    private static final float COMPACT_HEIGHT = .82f;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Runnable exit = this::animateOut;
    private final Runnable remove = this::dismiss;
    private FrameLayout overlay;
    private WindowManager windows;

    @PluginMethod
    public void status(PluginCall call) {
        call.resolve(new JSObject().put("supported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
            .put("granted", canDraw()));
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        main.post(() -> {
            boolean opened = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                && open(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.fromParts("package", getContext().getPackageName(), null)));
            call.resolve(new JSObject().put("opened", opened));
        });
    }

    @PluginMethod
    public void show(PluginCall call) {
        main.post(() -> call.resolve(new JSObject().put("shown", showCapsule(call))));
    }

    @Override
    protected void handleOnResume() {
        dismiss();
    }

    @Override
    protected void handleOnDestroy() {
        dismiss();
    }

    private boolean canDraw() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && Settings.canDrawOverlays(getContext());
    }

    private boolean showCapsule(PluginCall call) {
        if (!canDraw() || MainActivity.backgroundWebView() == null) return false;

        Context context = getContext().getApplicationContext();
        PowerManager power = context.getSystemService(PowerManager.class);
        KeyguardManager lock = context.getSystemService(KeyguardManager.class);
        if (power == null || !power.isInteractive() || lock == null || lock.isKeyguardLocked()) return false;

        String body = call.getString("body", "").trim();
        String name = call.getString("name", "Yisle").trim();
        String conversationId = call.getString("conversationId", "");
        String messageId = call.getString("messageId", "");
        if (body.isEmpty() || conversationId.isEmpty() || messageId.isEmpty()) return false;
        boolean liquid = Boolean.TRUE.equals(call.getBoolean("liquid", false));

        dismiss();
        WindowManager manager = context.getSystemService(WindowManager.class);
        if (manager == null) return false;

        int screenWidth = context.getResources().getDisplayMetrics().widthPixels;
        int width = Math.min(dp(context, 324), screenWidth - dp(context, 32));
        if (width <= 0) return false;
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
            width,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        params.y = dp(context, 8);
        params.setTitle("Yisle 消息胶囊");
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_NEVER;
        }

        FrameLayout view = createView(context, name.isEmpty() ? "Yisle" : name, body, liquid);
        view.setOnClickListener(v -> openMessage(conversationId, messageId));
        boolean motion = Boolean.TRUE.equals(call.getBoolean("motion", true));
        View shell = view.getChildAt(0);
        View content = view.getChildAt(1);
        if (motion) {
            shell.setScaleX(COMPACT_WIDTH);
            shell.setScaleY(COMPACT_HEIGHT);
            shell.setAlpha(0);
            content.setAlpha(0);
        }
        try {
            manager.addView(view, params);
        } catch (RuntimeException e) {
            return false;
        }
        windows = manager;
        overlay = view;
        if (motion) {
            shell.animate().alpha(1).setDuration(75).withEndAction(() ->
                shell.animate().scaleX(1).scaleY(1).setDuration(260)
                    .setInterpolator(new DecelerateInterpolator()).start()
            ).start();
            content.animate().alpha(1).setStartDelay(210).setDuration(170).start();
            main.postDelayed(exit, DISPLAY_MS);
        } else {
            main.postDelayed(remove, DISPLAY_MS + CONTENT_EXIT_MS + SHELL_EXIT_MS);
        }
        return true;
    }

    private FrameLayout createView(Context context, String name, String body, boolean liquid) {
        FrameLayout frame = new FrameLayout(context);
        frame.setContentDescription(name + "，" + body);
        frame.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);

        View shell = new View(context);
        GradientDrawable background = rounded(context, liquid ? 0xF2FBF2E5 : 0xFFF6F3EE, 24);
        background.setStroke(dp(context, 1), liquid ? Color.WHITE : 0x20302B2A);
        shell.setBackground(background);
        frame.addView(shell, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        LinearLayout card = new LinearLayout(context);
        card.setOrientation(LinearLayout.HORIZONTAL);
        card.setGravity(Gravity.CENTER_VERTICAL);
        card.setMinimumHeight(dp(context, 46));
        card.setPadding(dp(context, 8), dp(context, 6), dp(context, 14), dp(context, 6));
        card.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        frame.addView(card, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        TextView avatar = label(context, new String(Character.toChars(name.codePointAt(0))), 13, true);
        avatar.setGravity(Gravity.CENTER);
        avatar.setBackground(rounded(context, 0xFFE9E0D9, 16));
        card.addView(avatar, new LinearLayout.LayoutParams(dp(context, 31), dp(context, 31)));

        LinearLayout copy = new LinearLayout(context);
        copy.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams copyParams = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
        copyParams.setMarginStart(dp(context, 9));
        card.addView(copy, copyParams);
        TextView sender = label(context, name, 11, true);
        sender.setMaxLines(1);
        sender.setEllipsize(TextUtils.TruncateAt.END);
        copy.addView(sender);
        TextView message = label(context, body, 13, false);
        message.setMaxLines(2);
        message.setEllipsize(TextUtils.TruncateAt.END);
        copy.addView(message);
        return frame;
    }

    private TextView label(Context context, String text, int size, boolean bold) {
        TextView view = new TextView(context);
        view.setText(text);
        view.setTextSize(size);
        view.setTextColor(0xFF302B2A);
        view.setIncludeFontPadding(false);
        if (bold) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return view;
    }

    private GradientDrawable rounded(Context context, int color, int radius) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(context, radius));
        return shape;
    }

    private int dp(Context context, int size) {
        return Math.round(size * context.getResources().getDisplayMetrics().density);
    }

    private void animateOut() {
        if (overlay == null) return;
        overlay.setClickable(false);
        View shell = overlay.getChildAt(0);
        View content = overlay.getChildAt(1);
        content.animate().alpha(0).setStartDelay(0).setDuration(CONTENT_EXIT_MS).start();
        shell.animate().scaleX(COMPACT_WIDTH).scaleY(COMPACT_HEIGHT).alpha(0)
            .setStartDelay(CONTENT_EXIT_MS).setDuration(SHELL_EXIT_MS).start();
        main.postDelayed(remove, CONTENT_EXIT_MS + SHELL_EXIT_MS);
    }

    private void dismiss() {
        main.removeCallbacks(exit);
        main.removeCallbacks(remove);
        if (overlay == null) return;
        overlay.getChildAt(0).animate().cancel();
        overlay.getChildAt(1).animate().cancel();
        if (overlay.isAttachedToWindow()) windows.removeViewImmediate(overlay);
        overlay = null;
        windows = null;
    }

    private void openMessage(String conversationId, String messageId) {
        Uri link = new Uri.Builder().scheme("qidao").authority("notice")
            .appendPath(conversationId).appendPath(messageId).build();
        open(new Intent(getContext(), MainActivity.class).setAction(Intent.ACTION_VIEW)
            .setData(link).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        dismiss();
    }

    private boolean open(Intent intent) {
        try {
            getContext().startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }
}
