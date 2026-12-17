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
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import java.io.ByteArrayOutputStream;
import java.util.Collections;
import java.util.Date;
import java.util.function.Consumer;
import java.util.function.Supplier;

public class YisleScreenService extends AccessibilityService {
    static volatile YisleScreenService active;
    private final Handler main = new Handler(Looper.getMainLooper());
    private LinearLayout captureBar;
    private boolean bubbleRequest;
    private boolean bubbleExpanded;
    private Button approvalBubble;
    private boolean capturing;
    private Consumer<JSObject> captureResult;
    private String approvalId;
    private QueuedApproval queuedApproval;
    private final Runnable retryApproval = this::drainApproval;

    private static class QueuedApproval {
        final String id;
        final Runnable show;
        final Consumer<JSObject> deliver;
        final long deadline = SystemClock.elapsedRealtime() + 90_000;

        QueuedApproval(String id, Runnable show, Consumer<JSObject> deliver) {
            this.id = id;
            this.show = show;
            this.deliver = deliver;
        }
    }
    private final Runnable expireCapture = () -> finishCapture(result(false,
        approvalId == null ? "截图已取消" : "操作请求已过期"));
    private FrameLayout blockedAppOverlay;
    private String blockedPackage;
    private long blockedUntil;
    private String possibleDeparture;
    private long departureSeenAt;
    private final Runnable refreshBlock = this::refreshLimitOverlay;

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
        refreshLimitOverlay();
        refreshApprovalBubble();
    }

    @Override public void onDestroy() {
        if (active == this) active = null;
        main.removeCallbacks(refreshBlock);
        dismissLimitOverlay();
        dropQueuedApproval("无障碍服务已关闭");
        finishCapture(result(false, "无障碍服务已关闭"));
        super.onDestroy();
    }

    @Override public void onInterrupt() {
        // Android interrupts accessibility feedback independently of pending approvals.
    }

    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (event.getEventType() != AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED
                && event.getEventType() != AccessibilityEvent.TYPE_WINDOWS_CHANGED) return;
        refreshApprovalBubble();
        if (!control(this).getBoolean("enabled", false) && blockedAppOverlay == null) return;
        refreshLimitOverlay();
        // Some launchers dispatch the event before Android updates the focused window.
        if (blockedAppOverlay == null) {
            main.removeCallbacks(refreshBlock);
            main.postDelayed(refreshBlock, 140);
        }
    }

    void onMain(Runnable task) {
        main.post(task);
    }

    void refreshLimitOverlay() {
        main.removeCallbacks(refreshBlock);
        if (active != this || locked() || !control(this).getBoolean("enabled", false)
                || limits(this).getAll().isEmpty()) {
            dismissLimitOverlay();
            return;
        }
        long now = System.currentTimeMillis();
        if (blockedPackage != null && !restrictedPackage(blockedPackage)) dismissLimitOverlay();

        String pkg = foregroundAppPackage();
        if (pkg == null) {
            // A transient focus loss (for example, while Android composes the lock overlay)
            // does not establish that the restricted app has left the foreground.
            possibleDeparture = null;
            if (blockedPackage != null) recheckBlock(250);
            return;
        }

        long until = limits(this).getLong(pkg, 0);
        if (until <= now || protectedPackage(pkg)) {
            if (until != 0 && until <= now) limits(this).edit().remove(pkg).apply();
            if (blockedPackage == null) return;
            long observed = SystemClock.uptimeMillis();
            if (!pkg.equals(possibleDeparture)) {
                possibleDeparture = pkg;
                departureSeenAt = observed;
            }
            long remaining = 180 - (observed - departureSeenAt);
            if (remaining > 0) recheckBlock(remaining);
            else dismissLimitOverlay();
            return;
        }

        possibleDeparture = null;
        if (blockedAppOverlay == null || !pkg.equals(blockedPackage) || blockedUntil != until) {
            dismissLimitOverlay();
            showLimitOverlay(pkg, until);
        }
        if (until != Long.MAX_VALUE && blockedAppOverlay != null) {
            recheckBlock(until - System.currentTimeMillis());
        }
    }

    private void recheckBlock(long delay) {
        if (blockedUntil != Long.MAX_VALUE) {
            delay = Math.min(delay, blockedUntil - System.currentTimeMillis());
        }
        main.postDelayed(refreshBlock, Math.max(1, delay));
    }

    private String foregroundAppPackage() {
        String activeApp = null;
        for (AccessibilityWindowInfo window : getWindows()) {
            if (window.getType() != AccessibilityWindowInfo.TYPE_APPLICATION ||
                    (!window.isFocused() && !window.isActive())) continue;
            AccessibilityNodeInfo root = window.getRoot();
            if (root == null || root.getPackageName() == null) continue;
            String pkg = root.getPackageName().toString();
            if (window.isFocused()) return pkg;
            activeApp = pkg;
        }
        if (activeApp != null || blockedAppOverlay != null) return activeApp;
        AccessibilityNodeInfo root = getRootInActiveWindow();
        return root == null || root.getPackageName() == null ? null : root.getPackageName().toString();
    }

    String limitTime(long until) {
        return java.text.DateFormat.getDateTimeInstance(
            java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).format(new Date(until));
    }

    private void showLimitOverlay(String pkg, long until) {
        String label = pkg;
        try {
            label = getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0)).toString();
        } catch (android.content.pm.PackageManager.NameNotFoundException ignored) {}

        FrameLayout overlay = new FrameLayout(this);
        overlay.setBackgroundColor(0xbf203331);
        overlay.setClickable(true);
        LinearLayout card = promptCard();
        addPromptText(card, label + "已锁定", true);
        String name = control(this).getString("assistantName", "");
        String returnLabel = name.isEmpty() ? "回 Yisle 解除" : "回 Yisle 找" + name;
        String unlockHint = name.isEmpty() ? "可以回 Yisle 解除。" : "可以回 Yisle 找" + name + "解除。";
        addPromptText(card, until == Long.MAX_VALUE
            ? "想继续使用，" + unlockHint
            : "将在 " + limitTime(until) + " 解除。" + unlockHint, false);
        addPromptActions(card, returnLabel, view -> {
            if (!openYisle()) performGlobalAction(GLOBAL_ACTION_HOME);
            main.postDelayed(refreshBlock, 200);
        }, "回桌面", view -> {
            performGlobalAction(GLOBAL_ACTION_HOME);
            main.postDelayed(refreshBlock, 200);
        }, true);
        overlay.addView(card, new FrameLayout.LayoutParams(promptWidth(), WindowManager.LayoutParams.WRAP_CONTENT, Gravity.CENTER));
        WindowManager.LayoutParams layout = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT, WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        layout.setTitle("Yisle 应用限制");
        overlay.addOnAttachStateChangeListener(new View.OnAttachStateChangeListener() {
            @Override public void onViewAttachedToWindow(View view) {}

            @Override public void onViewDetachedFromWindow(View view) {
                if (blockedAppOverlay != view) return;
                blockedAppOverlay = null;
                main.removeCallbacks(refreshBlock);
                main.post(refreshBlock);
            }
        });
        try {
            getSystemService(WindowManager.class).addView(overlay, layout);
            blockedAppOverlay = overlay;
            blockedPackage = pkg;
            blockedUntil = until;
        } catch (RuntimeException ignored) {
            performGlobalAction(GLOBAL_ACTION_HOME);
        }
    }

    private void dismissLimitOverlay() {
        FrameLayout overlay = blockedAppOverlay;
        blockedAppOverlay = null;
        blockedPackage = null;
        blockedUntil = 0;
        possibleDeparture = null;
        departureSeenAt = 0;
        if (overlay != null) {
            try { getSystemService(WindowManager.class).removeViewImmediate(overlay); }
            catch (IllegalArgumentException ignored) {}
        }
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

    private boolean restrictedPackage(String pkg) {
        return control(this).getBoolean("enabled", false) && !protectedPackage(pkg)
            && limits(this).getLong(pkg, 0) > System.currentTimeMillis();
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
        if (restrictedPackage(pkg)) return result(false, "应用已锁定，请先解除限制");
        StringBuilder out = new StringBuilder();
        collect(root, out, 0, new int[]{0});
        if (out.length() == 0) return result(false, "当前页没有可读取的文字或控件");
        return result(true, "已读取当前页").put("packageName", pkg).put("text", out.toString().trim());
    }

    private static String normalizeLabel(CharSequence value) {
        if (value == null) return "";
        return java.text.Normalizer.normalize(value, java.text.Normalizer.Form.NFC)
            .replaceAll("[\\u200B\\uFEFF]", "").trim();
    }

    private static boolean canClick(AccessibilityNodeInfo node) {
        return node.isEnabled() && (node.isClickable() ||
            node.getActionList().contains(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK));
    }

    private void find(AccessibilityNodeInfo node, String target, String operation, int depth,
                      int[] visited, java.util.List<AccessibilityNodeInfo> matches, boolean[] labelFound) {
        if (node == null || depth > 18 || visited[0]++ >= 400 || matches.size() > 1
                || sensitive(node) || !node.isVisibleToUser()) return;
        boolean scroll = operation.equals("scrollForward") || operation.equals("scrollBackward");
        boolean matchesTarget = target.isEmpty() ? scroll || operation.equals("input")
            : normalizeLabel(label(node)).equals(target) || normalizeLabel(node.getContentDescription()).equals(target);
        if (matchesTarget) labelFound[0] = true;
        if (matchesTarget && (scroll ? node.isScrollable() : operation.equals("input") ? node.isEditable() : true)) {
            AccessibilityNodeInfo candidate = node;
            if (operation.equals("tap")) {
                for (int i = 0; i < 8 && candidate != null && !canClick(candidate); i++)
                    candidate = candidate.getParent();
                if (candidate != null && !canClick(candidate)) candidate = null;
            }
            if (candidate != null && !sensitive(candidate) && !matches.contains(candidate)) matches.add(candidate);
        }
        for (int i = 0; i < node.getChildCount() && visited[0] < 400 && matches.size() < 2; i++)
            find(node.getChild(i), target, operation, depth + 1, visited, matches, labelFound);
    }

    JSObject operate(String pkg, String operation, String target, String text) {
        if (locked()) return result(false, "手机已锁屏");
        AccessibilityNodeInfo root = focusedAppRoot();
        if (root == null || root.getPackageName() == null || !pkg.contentEquals(root.getPackageName())
                || systemPackage(pkg)) return result(false, "当前应用已变化或不支持代操作");
        if (restrictedPackage(pkg)) return result(false, "应用已锁定，请先解除限制");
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
        boolean[] labelFound = {false};
        find(root, normalizeLabel(target), operation, 0, new int[]{0}, matches, labelFound);
        if (matches.size() > 1) return result(false, "有多个同名控件");
        if (matches.isEmpty()) return result(false, labelFound[0] && operation.equals("tap")
            ? "找到了对应文字，但当前应用未提供可点击控件" : "找不到可操作的控件");
        return matches.get(0).performAction(action, args) ? result(true, "操作已执行") : result(false, "目标应用没有执行操作");
    }

    JSObject lockPhone() {
        if (locked()) return result(true, "手机已经锁屏");
        return Build.VERSION.SDK_INT >= 28 && performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
            ? result(true, "已锁屏") : result(false, "系统未执行锁屏");
    }

    void approveAction(String requestId, String title, String details, boolean readPage,
                       boolean allowRemember, Supplier<JSObject> execute, Consumer<JSObject> deliver) {
        approveAction(requestId, title, details, readPage, allowRemember, execute, deliver, 0);
    }

    private void approveAction(String requestId, String title, String details, boolean readPage,
                               boolean allowRemember, Supplier<JSObject> execute, Consumer<JSObject> deliver,
                               int attempt) {
        if (locked() || captureResult != null) {
            queueApproval(requestId, () -> approveAction(requestId, title, details, readPage,
                allowRemember, execute, deliver, attempt), deliver);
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
            view -> finishApproval(requestId, false, execute, readInstruction),
            "拒绝", view -> {
                if (requestId.equals(approvalId))
                    finishCapture(result(false, "你拒绝了这次请求").put("denied", true));
            }, true);
        if (allowRemember) {
            addPromptActions(bar,
                "以后都允许", view -> finishApproval(requestId, true, execute, readInstruction),
                "以后都拒绝", view -> {
                    if (requestId.equals(approvalId))
                        finishCapture(result(false, "你拒绝了这次请求").put("denied", true).put("remember", true));
                }, false);
        }

        JSObject started = showPrompt(bar, deliver, 90_000, execute != null);
        if (started.optBoolean("ok")) {
            approvalId = requestId;
        } else if (attempt < 2) {
            queueApproval(requestId, () -> approveAction(requestId, title, details, readPage,
                allowRemember, execute, deliver, attempt + 1), deliver);
        } else {
            deliver.accept(started.put("unavailable", true));
        }
    }

    private void queueApproval(String id, Runnable show, Consumer<JSObject> deliver) {
        if (queuedApproval != null) {
            deliver.accept(result(false, "已有操作等待确认").put("unavailable", true));
            return;
        }
        queuedApproval = new QueuedApproval(id, show, deliver);
        main.postDelayed(retryApproval, 400);
    }

    private void drainApproval() {
        main.removeCallbacks(retryApproval);
        QueuedApproval next = queuedApproval;
        if (next == null) return;
        if (SystemClock.elapsedRealtime() > next.deadline) {
            dropQueuedApproval("操作请求已过期");
        } else if (captureResult != null || locked()) {
            main.postDelayed(retryApproval, 500);
        } else {
            queuedApproval = null;
            next.show.run();
        }
    }

    private void finishApproval(String requestId, boolean remember, Supplier<JSObject> execute, TextView message) {
        if (!requestId.equals(approvalId) || captureResult == null) return;
        if (locked()) {
            finishCapture(result(false, "手机已锁屏"));
            return;
        }
        JSObject reply = execute == null ? result(true, "已允许") : execute.get();
        if (message != null && reply.optBoolean("needsTarget")) {
            message.setText("请先切到目标应用，再点「读取此页」。");
            return;
        }
        finishCapture(reply.put("remember", remember));
    }

    void cancelActionApproval(String requestId) {
        if (queuedApproval != null && requestId.equals(queuedApproval.id)) dropQueuedApproval("请求已取消");
        if (requestId.equals(approvalId)) finishCapture(result(false, "请求已取消"));
    }

    void cancelInteractiveRequests() {
        dropQueuedApproval("对话已关闭");
        if (captureResult != null) finishCapture(result(false, "对话已关闭"));
    }

    private void dropQueuedApproval(String message) {
        main.removeCallbacks(retryApproval);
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
            boolean returnToChat = !requestedByAi || !bubbleRequest;
            capturing = true;
            removeCaptureBar();
            refreshApprovalBubble();
            main.postDelayed(() -> capture(deliver, returnToChat), 350);
        }, "取消", view -> {
            finishCapture(result(false, "截图已取消"));
            if (!requestedByAi) openYisle();
        }, true);
        JSObject started = showPrompt(bar, deliver, 120_000, true);
        return started.optBoolean("ok")
            ? result(true, bubbleRequest ? "请点悬浮球确认截图" : "截图请求已显示，等你确认")
            : started;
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
        GradientDrawable glass = promptBackground(0xf7f7fffc, 0xfff9fffe, 24);
        glass.setOrientation(GradientDrawable.Orientation.TL_BR);
        glass.setColors(new int[]{0xf5fafffd, 0xf0e2f2ed, 0xf0d6ebe6});
        card.setBackground(glass);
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
        label.setTextColor(title ? 0xff233936 : 0xff445c57);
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
        button.setTextColor(0xff2a4540);
        button.setTextSize(13);
        button.setAllCaps(false);
        button.setMinHeight(dp(44));
        button.setMinimumHeight(dp(44));
        button.setPadding(dp(6), dp(4), dp(6), dp(4));
        button.setStateListAnimator(null);
        button.setBackgroundTintList(null);
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x24456f65),
            promptBackground(primary ? 0xffbddbd2 : 0x99ffffff, 0xfff5fffc, 22), null));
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

    private int promptWidth() {
        return Math.max(1, Math.min(dp(320), getResources().getDisplayMetrics().widthPixels - dp(32)));
    }

    private boolean bubbleEnabled() {
        return control(this).getBoolean("approvalBubble", false);
    }

    private WindowManager.LayoutParams approvalLayout(int width, int height) {
        WindowManager.LayoutParams layout = new WindowManager.LayoutParams(
            width, height, WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE, PixelFormat.TRANSLUCENT);
        layout.setTitle("Yisle 跨应用确认");
        return layout;
    }

    void refreshApprovalBubble() {
        boolean pending = bubbleRequest && captureBar != null;
        if (active != this || !bubbleEnabled() || locked() || capturing) {
            hideApprovalBubble();
            if (pending && bubbleExpanded) collapseBubblePanel();
            return;
        }
        if (!pending) {
            String pkg = foregroundAppPackage();
            if (pkg == null) return;
            if (systemPackage(pkg)) {
                hideApprovalBubble();
                return;
            }
        }
        if (approvalBubble == null) {
            Button button = promptButton("·", view -> toggleBubblePanel(), true);
            GradientDrawable surface = promptBackground(0xffe2f2ed, 0xfffbfffd, 25);
            button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x24456f65), surface, null));
            button.setElevation(dp(4));
            WindowManager.LayoutParams layout = approvalLayout(dp(48), dp(48));
            layout.gravity = Gravity.CENTER_VERTICAL | Gravity.END;
            layout.x = dp(10);
            try {
                getSystemService(WindowManager.class).addView(button, layout);
                approvalBubble = button;
            } catch (RuntimeException ignored) {
                return;
            }
        }
        String face = pending ? "●" : "岛";
        if (!face.contentEquals(approvalBubble.getText())) approvalBubble.setText(face);
        String description = pending ? "Yisle 有待确认的操作" : "Yisle 跨应用确认";
        if (!description.equals(approvalBubble.getContentDescription())) approvalBubble.setContentDescription(description);
    }

    private void toggleBubblePanel() {
        if (locked()) return;
        if (!bubbleRequest || captureBar == null) {
            android.widget.Toast.makeText(this, "暂无待确认的操作", android.widget.Toast.LENGTH_SHORT).show();
            return;
        }
        if (bubbleExpanded) {
            collapseBubblePanel();
        } else if (attachPrompt(captureBar)) {
            bubbleExpanded = true;
        } else {
            android.widget.Toast.makeText(this, "确认小窗暂时打不开，请再点一次", android.widget.Toast.LENGTH_SHORT).show();
        }
    }

    private void collapseBubblePanel() {
        detachOverlay(captureBar);
        bubbleExpanded = false;
    }

    private void hideApprovalBubble() {
        Button button = approvalBubble;
        approvalBubble = null;
        detachOverlay(button);
    }

    private void detachOverlay(View view) {
        if (view == null) return;
        try { getSystemService(WindowManager.class).removeViewImmediate(view); }
        catch (IllegalArgumentException ignored) {}
    }

    void applyBubbleSetting() {
        if (!bubbleEnabled() && bubbleRequest && captureBar != null) {
            bubbleRequest = false;
            if (!bubbleExpanded && !attachPrompt(captureBar)) {
                finishCapture(result(false, "打不开请求浮窗").put("unavailable", true));
            }
            bubbleExpanded = false;
        }
        refreshApprovalBubble();
    }

    private boolean attachPrompt(LinearLayout bar) {
        WindowManager.LayoutParams layout = approvalLayout(promptWidth(), WindowManager.LayoutParams.WRAP_CONTENT);
        layout.gravity = Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL;
        layout.y = dp(56);
        try {
            getSystemService(WindowManager.class).addView(bar, layout);
            return true;
        } catch (RuntimeException ignored) {
            return false;
        }
    }

    private JSObject showPrompt(LinearLayout bar, Consumer<JSObject> deliver, long timeout, boolean useBubble) {
        if (captureResult != null) return result(false, "已有一个请求在等待确认");
        captureBar = bar;
        bubbleRequest = useBubble && bubbleEnabled();
        if (bubbleRequest) refreshApprovalBubble();
        if (!bubbleRequest || approvalBubble == null) {
            bubbleRequest = false;
            if (!attachPrompt(bar)) {
                captureBar = null;
                return result(false, "打不开请求浮窗");
            }
        }
        captureResult = deliver;
        main.postDelayed(expireCapture, timeout);
        return result(true, bubbleRequest ? "请点悬浮球确认" : "请求已显示，等你确认");
    }

    @android.annotation.TargetApi(30)
    private void capture(Consumer<JSObject> deliver, boolean returnToChat) {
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
                    if (returnToChat) openYisle();
                }
                @Override public void onFailure(int code) {
                    if (captureResult != deliver) return;
                    finishCapture(result(false, "当前页面无法截图"));
                    if (returnToChat) openYisle();
                }
            });
        } catch (RuntimeException e) {
            finishCapture(result(false, "当前页面无法截图"));
            if (returnToChat) openYisle();
        }
    }

    private void removeCaptureBar() {
        if (captureBar == null) return;
        LinearLayout bar = captureBar;
        captureBar = null;
        detachOverlay(bar);
        bubbleExpanded = false;
    }

    private void finishCapture(JSObject reply) {
        main.removeCallbacks(expireCapture);
        removeCaptureBar();
        Consumer<JSObject> deliver = captureResult;
        captureResult = null;
        approvalId = null;
        bubbleRequest = false;
        capturing = false;
        if (deliver != null) deliver.accept(reply);
        drainApproval();
        refreshApprovalBubble();
    }
}
