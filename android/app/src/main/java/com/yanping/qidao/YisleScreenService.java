package com.yanping.qidao;

import android.accessibilityservice.AccessibilityService;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Typeface;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.Display;
import android.view.Gravity;
import android.view.WindowManager;
import android.view.View;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.util.Collections;
import java.util.function.Consumer;

public class YisleScreenService extends AccessibilityService {
    static volatile YisleScreenService active;
    private final Handler main = new Handler(Looper.getMainLooper());
    private LinearLayout captureBar;
    private Consumer<JSObject> captureResult;
    private String approvalId;
    private QueuedApproval queuedApproval;

    private static class QueuedApproval {
        final String id;
        final Runnable show;
        final Consumer<JSObject> deliver;

        QueuedApproval(String id, Runnable show, Consumer<JSObject> deliver) {
            this.id = id;
            this.show = show;
            this.deliver = deliver;
        }
    }
    private final Runnable expireCapture = () -> finishCapture(result(false,
        approvalId == null ? "截图已取消" : "操作请求已过期"));
    private boolean redirecting;

    static SharedPreferences control(Context context) {
        return context.getSharedPreferences("yisle_app_control", Context.MODE_PRIVATE);
    }

    static SharedPreferences limits(Context context) {
        return context.getSharedPreferences("yisle_app_limits", Context.MODE_PRIVATE);
    }

    static JSObject result(boolean ok, String message) {
        return new JSObject().put("ok", ok).put("message", message);
    }

    @Override protected void onServiceConnected() {
        active = this;
    }

    @Override public void onDestroy() {
        if (active == this) active = null;
        dropQueuedApproval("无障碍服务已关闭");
        finishCapture(result(false, "无障碍服务已关闭"));
        super.onDestroy();
    }

    @Override public void onInterrupt() {
        dropQueuedApproval("操作请求已取消");
        finishCapture(result(false, approvalId == null ? "截图已取消" : "操作请求已取消"));
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED || redirecting) return;
        if (!control(this).getBoolean("enabled", false)) return;
        if (event.getPackageName() == null) return;
        String pkg = event.getPackageName().toString();
        long until = limits(this).getLong(pkg, 0);
        if (until == 0) return;
        if (until <= System.currentTimeMillis()) {
            limits(this).edit().remove(pkg).apply();
            return;
        }
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || root.getPackageName() == null || !pkg.contentEquals(root.getPackageName())
                || protectedPackage(pkg)) return;
        enforceLimit();
    }

    void onMain(Runnable task) {
        main.post(task);
    }

    void applyLimitToCurrentApp(String pkg) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (!redirecting && root != null && root.getPackageName() != null
                && pkg.contentEquals(root.getPackageName()) && !protectedPackage(pkg)
                && control(this).getBoolean("enabled", false)
                && limits(this).getLong(pkg, 0) > System.currentTimeMillis()) enforceLimit();
    }

    JSObject returnIfAllowed() {
        if (locked() || !control(this).getBoolean("enabled", false)) return result(false, "当前不能返回 Yisle");
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || root.getPackageName() == null) return result(false, "无法识别当前应用");
        String pkg = root.getPackageName().toString();
        if (pkg.equals(getPackageName())) return result(true, "已经在 Yisle");
        if (protectedPackage(pkg)) return result(false, "当前应用不在管控范围内");
        return openYisle() ? result(true, "已请求返回 Yisle") : result(false, "系统没有调起 Yisle");
    }

    private void enforceLimit() {
        redirecting = true;
        if (performGlobalAction(GLOBAL_ACTION_HOME)) {
            openYisle();
            android.widget.Toast.makeText(this, "Yisle 暂时限制了这个应用", android.widget.Toast.LENGTH_SHORT).show();
        }
        main.postDelayed(() -> redirecting = false, 750);
    }

    boolean protectedPackage(String pkg) {
        return systemPackage(pkg) || control(this).getStringSet("allowlist", Collections.emptySet()).contains(pkg);
    }

    private boolean systemPackage(String pkg) {
        android.content.pm.ResolveInfo home = getPackageManager().resolveActivity(
            new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME), android.content.pm.PackageManager.MATCH_DEFAULT_ONLY);
        android.telecom.TelecomManager telecom = getSystemService(android.telecom.TelecomManager.class);
        return pkg.equals(getPackageName()) || pkg.equals("android") || pkg.equals("com.android.systemui")
            || (home != null && home.activityInfo != null && pkg.equals(home.activityInfo.packageName))
            || (telecom != null && pkg.equals(telecom.getDefaultDialerPackage()))
            || pkg.equals("com.android.settings") || pkg.endsWith(".permissioncontroller")
            || pkg.endsWith(".packageinstaller") || pkg.equals("com.hihonor.systemmanager");
    }

    private boolean locked() {
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        return keyguard != null && keyguard.isKeyguardLocked();
    }

    private boolean openYisle() {
        try {
            startActivity(new Intent(this, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private static String label(AccessibilityNodeInfo node) {
        CharSequence value = node.getText();
        if (value == null || value.length() == 0) value = node.getContentDescription();
        if ((value == null || value.length() == 0) && Build.VERSION.SDK_INT >= 26) value = node.getHintText();
        return value == null ? "" : value.toString().trim();
    }

    private static boolean sensitive(AccessibilityNodeInfo node) {
        return node.isPassword() || (Build.VERSION.SDK_INT >= 34 && node.isAccessibilityDataSensitive());
    }

    private void collect(AccessibilityNodeInfo node, StringBuilder out, int depth, int[] visited) {
        if (node == null || depth > 18 || visited[0]++ >= 400 || out.length() >= 4000
                || sensitive(node) || !node.isVisibleToUser()) return;
        String label = label(node);
        if (!label.isEmpty()) {
            out.append(node.isEditable() ? "[输入框] " : node.isClickable() ? "[按钮] " : "");
            out.append(label.substring(0, Math.min(label.length(), 220))).append('\n');
        }
        for (int i = 0; i < node.getChildCount() && visited[0] < 400 && out.length() < 4000; i++)
            collect(node.getChild(i), out, depth + 1, visited);
    }

    // A tap on our overlay can briefly make that overlay the active accessibility
    // window. The focused application window remains the user's chosen target.
    private AccessibilityNodeInfo focusedAppRoot() {
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() == AccessibilityWindowInfo.TYPE_APPLICATION && window.isFocused()) {
                AccessibilityNodeInfo root = window.getRoot();
                if (root != null) return root;
            }
        }
        return getRootInActiveWindow();
    }

    void waitForApp(String targetPackage, Consumer<JSObject> deliver) {
        if (targetPackage.isEmpty() || systemPackage(targetPackage)) {
            deliver.accept(result(false, "此应用不支持读屏"));
            return;
        }
        waitForApp(targetPackage, SystemClock.uptimeMillis() + 4_000, deliver);
    }

    private void waitForApp(String targetPackage, long deadline, Consumer<JSObject> deliver) {
        if (active != this || locked()) {
            deliver.accept(result(false, "请解锁手机并开启安卓无障碍"));
            return;
        }
        AccessibilityNodeInfo root = focusedAppRoot();
        if (root != null && targetPackage.contentEquals(root.getPackageName() == null ? "" : root.getPackageName())) {
            deliver.accept(result(true, "目标应用已到前台"));
            return;
        }
        if (SystemClock.uptimeMillis() >= deadline) {
            deliver.accept(result(false, "目标应用没有切到前台。可以切到目标应用后重新发起读取。"));
            return;
        }
        main.postDelayed(() -> waitForApp(targetPackage, deadline, deliver), 150);
    }

    JSObject readPage(String targetPackage) {
        if (locked()) return result(false, "手机已锁屏");
        AccessibilityNodeInfo root = focusedAppRoot();
        if (root == null || root.getPackageName() == null) return result(false, "当前页不可读取");
        String pkg = root.getPackageName().toString();
        if (systemPackage(pkg) || (!targetPackage.isEmpty() && !targetPackage.equals(pkg)))
            return result(false, "请先切到要读取的应用").put("needsTarget", true);
        StringBuilder out = new StringBuilder();
        collect(root, out, 0, new int[]{0});
        if (out.length() == 0) return result(false, "当前页没有可读取的文字或控件");
        return result(true, "已读取当前页").put("packageName", pkg).put("text", out.toString().trim());
    }

    private void find(AccessibilityNodeInfo node, String target, String operation, int depth,
                      int[] visited, java.util.List<AccessibilityNodeInfo> matches) {
        if (node == null || depth > 18 || visited[0]++ >= 400 || matches.size() > 1
                || sensitive(node) || !node.isVisibleToUser()) return;
        boolean scroll = operation.equals("scrollForward") || operation.equals("scrollBackward");
        boolean matchesTarget = target.isEmpty() ? scroll || operation.equals("input") : label(node).equals(target);
        if (matchesTarget && (scroll ? node.isScrollable() : operation.equals("input") ? node.isEditable() : true)) {
            AccessibilityNodeInfo candidate = node;
            if (operation.equals("tap")) {
                for (int i = 0; i < 5 && candidate != null && !candidate.isClickable(); i++)
                    candidate = candidate.getParent();
                if (candidate != null && !candidate.isClickable()) candidate = null;
            }
            if (candidate != null && !sensitive(candidate) && !matches.contains(candidate)) matches.add(candidate);
        }
        for (int i = 0; i < node.getChildCount() && visited[0] < 400 && matches.size() < 2; i++)
            find(node.getChild(i), target, operation, depth + 1, visited, matches);
    }

    JSObject operate(String pkg, String operation, String target, String text) {
        if (locked()) return result(false, "手机已锁屏");
        AccessibilityNodeInfo root = focusedAppRoot();
        if (root == null || root.getPackageName() == null || !pkg.contentEquals(root.getPackageName())
                || systemPackage(pkg)) return result(false, "当前应用已变化或不支持代操作");
        int action;
        Bundle args = null;
        switch (operation) {
            case "tap": action = AccessibilityNodeInfo.ACTION_CLICK; break;
            case "input":
                if (text.length() > 3000) return result(false, "输入内容太长");
                action = AccessibilityNodeInfo.ACTION_SET_TEXT;
                args = new Bundle();
                args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
                break;
            case "scrollForward": action = AccessibilityNodeInfo.ACTION_SCROLL_FORWARD; break;
            case "scrollBackward": action = AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD; break;
            default: return result(false, "未知操作");
        }
        java.util.List<AccessibilityNodeInfo> matches = new java.util.ArrayList<>();
        find(root, target, operation, 0, new int[]{0}, matches);
        if (matches.size() != 1) return result(false, matches.isEmpty() ? "找不到可操作的控件" : "有多个同名控件");
        return matches.get(0).performAction(action, args) ? result(true, "操作已执行") : result(false, "目标应用没有执行操作");
    }

    JSObject lockPhone() {
        if (locked()) return result(true, "手机已经锁屏");
        return Build.VERSION.SDK_INT >= 28 && performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
            ? result(true, "已锁屏") : result(false, "系统未执行锁屏");
    }

    void approveAction(String requestId, String title, String details, boolean readPage,
                       boolean allowRemember, String targetPackage, Consumer<JSObject> deliver) {
        if (captureResult != null && approvalId == null && queuedApproval == null) {
            queuedApproval = new QueuedApproval(requestId,
                () -> approveAction(requestId, title, details, readPage, allowRemember, targetPackage, deliver), deliver);
            return;
        }
        if (locked()) {
            deliver.accept(result(false, "手机已锁屏"));
            return;
        }
        LinearLayout bar = promptCard();
        addPromptText(bar, title, true);
        TextView instruction = null;
        if (readPage) {
            instruction = addPromptText(bar, "切到目标应用后点「读取此页」。", false);
        }
        if (!details.isEmpty()) {
            ScrollView scroll = new ScrollView(this) {
                @Override protected void onMeasure(int widthSpec, int heightSpec) {
                    super.onMeasure(widthSpec, MeasureSpec.makeMeasureSpec(dp(168), MeasureSpec.AT_MOST));
                }
            };
            TextView detail = promptText(details, false);
            detail.setPadding(0, dp(6), 0, 0);
            scroll.addView(detail);
            bar.addView(scroll);
        }

        TextView readInstruction = instruction;
        addPromptActions(bar,
            readPage ? "读取此页" : "允许一次",
            view -> finishApproval(requestId, readPage, false, targetPackage, readInstruction),
            "拒绝", view -> {
                if (requestId.equals(approvalId))
                    finishCapture(result(false, "你拒绝了这次请求").put("denied", true));
            }, true);
        if (allowRemember) {
            addPromptActions(bar,
                "以后都允许", view -> finishApproval(requestId, readPage, true, targetPackage, readInstruction),
                "以后都拒绝", view -> {
                    if (requestId.equals(approvalId))
                        finishCapture(result(false, "你拒绝了这次请求").put("denied", true).put("remember", true));
                }, false);
        }

        JSObject started = showPrompt(bar, deliver, 40_000);
        if (started.optBoolean("ok")) approvalId = requestId;
        else deliver.accept(started.put("unavailable", true));
    }

    private void finishApproval(String requestId, boolean readPage, boolean remember, String targetPackage, TextView message) {
        if (!requestId.equals(approvalId) || captureResult == null) return;
        if (locked()) {
            finishCapture(result(false, "手机已锁屏"));
            return;
        }
        JSObject reply = readPage ? readPage(targetPackage) : result(true, "已允许");
        if (reply.optBoolean("needsTarget")) {
            message.setText("请先切到目标应用，再点「读取此页」。");
            return;
        }
        finishCapture(reply.put("remember", remember));
    }

    void cancelActionApproval(String requestId) {
        if (queuedApproval != null && requestId.equals(queuedApproval.id)) dropQueuedApproval("请求已取消");
        if (requestId.equals(approvalId)) finishCapture(result(false, "请求已取消"));
    }

    private void dropQueuedApproval(String message) {
        QueuedApproval next = queuedApproval;
        queuedApproval = null;
        if (next != null) next.deliver.accept(result(false, message));
    }

    JSObject armCapture(boolean requestedByAi, Consumer<JSObject> deliver) {
        if (Build.VERSION.SDK_INT < 30) return result(false, "截图需要 Android 11 或更新版本");
        if (captureResult != null) return result(false, "已有一个截图请求在等待确认");
        if (locked()) return result(false, "手机已锁屏");
        LinearLayout bar = promptCard();
        addPromptText(bar, requestedByAi ? "AI 请求截图" : "截取当前屏幕", true);
        addPromptText(bar, "切到要截图的页面，截图会发到聊天里。", false);
        addPromptActions(bar, "截图并发送", view -> {
            if (captureResult != deliver || captureBar != bar) return;
            if (locked()) {
                finishCapture(result(false, "手机已锁屏"));
                return;
            }
            removeCaptureBar();
            main.postDelayed(() -> capture(deliver), 350);
        }, "取消", view -> {
            finishCapture(result(false, "截图已取消"));
            if (!requestedByAi) openYisle();
        }, true);
        JSObject started = showPrompt(bar, deliver, 120_000);
        return started.optBoolean("ok") ? result(true, "截图请求已显示，等你确认") : started;
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private GradientDrawable promptBackground(int fill, int stroke, int radius) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(fill);
        background.setCornerRadius(dp(radius));
        background.setStroke(dp(1), stroke);
        return background;
    }

    private LinearLayout promptCard() {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(16), dp(14), dp(16), dp(14));
        card.setBackground(promptBackground(0xfffbf8f3, 0xffe4dcd1, 22));
        card.setElevation(dp(6));
        TextView brand = promptText("Yisle", false);
        brand.setTextSize(12);
        brand.setPadding(0, 0, 0, dp(4));
        card.addView(brand);
        return card;
    }

    private TextView promptText(String text, boolean title) {
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextColor(title ? 0xff29241f : 0xff62594f);
        label.setTextSize(title ? 16 : 13);
        if (title) label.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return label;
    }

    private TextView addPromptText(LinearLayout card, String text, boolean title) {
        TextView label = promptText(text, title);
        if (!title) label.setPadding(0, dp(4), 0, 0);
        card.addView(label);
        return label;
    }

    private Button promptButton(String text, View.OnClickListener action, boolean primary) {
        Button button = new Button(this);
        button.setText(text);
        button.setTextColor(0xff29241f);
        button.setTextSize(13);
        button.setAllCaps(false);
        button.setMinHeight(dp(44));
        button.setMinimumHeight(dp(44));
        button.setPadding(dp(6), dp(4), dp(6), dp(4));
        button.setStateListAnimator(null);
        button.setBackgroundTintList(null);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x22453a2e),
            promptBackground(primary ? 0xffeee2d3 : 0xfffaf6f0, 0xffe1d7ca, 22), null));
        if (primary) button.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        button.setOnClickListener(action);
        return button;
    }

    private void addPromptActions(LinearLayout card, String primaryText, View.OnClickListener primaryAction,
                                  String secondaryText, View.OnClickListener secondaryAction, boolean emphasize) {
        LinearLayout row = new LinearLayout(this);
        LinearLayout.LayoutParams rowLayout = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        rowLayout.topMargin = dp(emphasize ? 12 : 6);
        LinearLayout.LayoutParams first = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1);
        first.setMarginEnd(dp(8));
        row.addView(promptButton(primaryText, primaryAction, emphasize), first);
        row.addView(promptButton(secondaryText, secondaryAction, false),
            new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.MATCH_PARENT, 1));
        card.addView(row, rowLayout);
    }

    private JSObject showPrompt(LinearLayout bar, Consumer<JSObject> deliver, long timeout) {
        if (captureResult != null) return result(false, "已有一个请求在等待确认");
        int width = Math.min(dp(320), getResources().getDisplayMetrics().widthPixels - dp(32));
        WindowManager.LayoutParams layout = new WindowManager.LayoutParams(
            width, WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        layout.gravity = Gravity.BOTTOM | Gravity.END;
        layout.x = dp(16);
        layout.y = dp(64);
        try {
            getSystemService(WindowManager.class).addView(bar, layout);
            captureResult = deliver;
            captureBar = bar;
            main.postDelayed(expireCapture, timeout);
            return result(true, "请求已显示，等你确认");
        } catch (RuntimeException e) {
            return result(false, "打不开请求浮窗");
        }
    }

    @android.annotation.TargetApi(30)
    private void capture(Consumer<JSObject> deliver) {
        if (captureResult != deliver) return;
        if (locked()) {
            finishCapture(result(false, "手机已锁屏"));
            return;
        }
        try {
            takeScreenshot(Display.DEFAULT_DISPLAY, getMainExecutor(), new TakeScreenshotCallback() {
                @Override public void onSuccess(ScreenshotResult image) {
                    String data = null;
                    Bitmap source = null;
                    Bitmap scaled = null;
                    try (android.hardware.HardwareBuffer buffer = image.getHardwareBuffer();
                         ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                        if (captureResult != deliver) return;
                        source = Bitmap.wrapHardwareBuffer(buffer, image.getColorSpace());
                        if (source != null) {
                            float ratio = Math.min(1f, 1800f / Math.max(source.getWidth(), source.getHeight()));
                            scaled = Bitmap.createScaledBitmap(source, Math.max(1, Math.round(source.getWidth() * ratio)),
                                Math.max(1, Math.round(source.getHeight() * ratio)), true);
                            if (scaled.compress(Bitmap.CompressFormat.JPEG, 84, bytes))
                                data = Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
                        }
                    } catch (Exception ignored) {
                        // Protected or unavailable buffers are not sent.
                    } finally {
                        if (scaled != null && scaled != source) scaled.recycle();
                        if (source != null) source.recycle();
                    }
                    if (captureResult != deliver) return;
                    finishCapture(data == null ? result(false, "无法读取截图") : result(true, "已截图").put("base64", data));
                    openYisle();
                }
                @Override public void onFailure(int code) {
                    if (captureResult != deliver) return;
                    finishCapture(result(false, "当前页面无法截图"));
                    openYisle();
                }
            });
        } catch (RuntimeException e) {
            finishCapture(result(false, "当前页面无法截图"));
            openYisle();
        }
    }

    private void removeCaptureBar() {
        if (captureBar == null) return;
        LinearLayout bar = captureBar;
        captureBar = null;
        if (bar.isAttachedToWindow()) getSystemService(WindowManager.class).removeView(bar);
    }

    private void finishCapture(JSObject reply) {
        main.removeCallbacks(expireCapture);
        removeCaptureBar();
        Consumer<JSObject> deliver = captureResult;
        captureResult = null;
        approvalId = null;
        if (deliver != null) deliver.accept(reply);
        QueuedApproval next = queuedApproval;
        queuedApproval = null;
        if (next != null) next.show.run();
    }
}
