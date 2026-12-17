package com.yanping.qidao;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ResolveInfo;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.function.Supplier;

@CapacitorPlugin(name = "YisleScreen")
public class YisleScreenPlugin extends Plugin {
    private static final java.util.ArrayDeque<JSObject> events = new java.util.ArrayDeque<>();

    static synchronized void trace(String id, String stage) {
        if (events.size() == 100) events.removeFirst();
        events.addLast(new JSObject().put("at", System.currentTimeMillis()).put("id", id).put("stage", stage));
    }

    @PluginMethod public void approvalTrace(PluginCall call) {
        JSArray rows = new JSArray();
        synchronized (YisleScreenPlugin.class) {
            for (JSObject event : events) rows.put(event);
        }
        call.resolve(new JSObject().put("rows", rows));
    }

    @PluginMethod public void status(PluginCall call) {
        SharedPreferences config = YisleScreenService.control(getContext());
        JSArray list = new JSArray();
        for (String pkg : config.getStringSet("allowlist", Collections.emptySet())) list.put(pkg);
        JSArray limits = new JSArray();
        long now = System.currentTimeMillis();
        for (java.util.Map.Entry<String, ?> entry : YisleScreenService.limits(getContext()).getAll().entrySet()) {
            if (entry.getValue() instanceof Long && (Long) entry.getValue() > now) {
                long until = (Long) entry.getValue();
                JSObject lock = new JSObject().put("app", entry.getKey());
                if (until != Long.MAX_VALUE) lock.put("until", until);
                limits.put(lock);
            }
        }
        call.resolve(new JSObject().put("connected", YisleScreenService.active != null)
            .put("enabled", config.getBoolean("enabled", false))
            .put("allowlist", list).put("limits", limits));
    }

    @PluginMethod public void openSettings(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
            call.resolve(YisleScreenService.result(true, "已打开系统设置"));
        } catch (RuntimeException e) {
            call.resolve(YisleScreenService.result(false, "打不开系统设置"));
        }
    }

    @PluginMethod public void setControl(PluginCall call) {
        SharedPreferences config = YisleScreenService.control(getContext());
        SharedPreferences.Editor edit = config.edit();
        Boolean enabled = call.getBoolean("enabled");
        String name = call.getString("assistantName");
        if (name != null) {
            String cleanName = name.replaceAll("[\\p{Cntrl}\\p{Zl}\\p{Zp}]+", " ").trim();
            int end = cleanName.offsetByCodePoints(0, Math.min(24, cleanName.codePointCount(0, cleanName.length())));
            edit.putString("assistantName", cleanName.substring(0, end));
        }
        JSArray items = call.getArray("allowlist");
        Set<String> list = new HashSet<>();
        if (items != null) {
            for (int i = 0; i < items.length(); i++) {
                String pkg = items.optString(i);
                if (pkg.matches("[a-zA-Z0-9_.]+")) list.add(pkg);
            }
            edit.putStringSet("allowlist", list);
        }
        if (enabled != null) edit.putBoolean("enabled", enabled);
        if (!edit.commit()) {
            call.resolve(YisleScreenService.result(false, "应用管控设置未保存"));
            return;
        }
        SharedPreferences.Editor limits = YisleScreenService.limits(getContext()).edit();
        if (Boolean.FALSE.equals(enabled)) limits.clear();
        else for (String pkg : list) limits.remove(pkg);
        limits.apply();
        refreshLimits();
        call.resolve(YisleScreenService.result(true, "已保存"));
    }

    private void refreshLimits() {
        YisleScreenService service = YisleScreenService.active;
        if (service != null) service.onMain(service::refreshLimitOverlay);
    }

    private String findApp(String query) {
        if (query.isEmpty()) return null;
        Intent launcher = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
        Set<String> matches = new HashSet<>();
        for (ResolveInfo app : getContext().getPackageManager().queryIntentActivities(launcher, 0)) {
            String pkg = app.activityInfo.packageName;
            if (query.equals(pkg)) return pkg;
            if (query.equalsIgnoreCase(app.loadLabel(getContext().getPackageManager()).toString())) matches.add(pkg);
        }
        return matches.size() == 1 ? matches.iterator().next() : null;
    }

    @PluginMethod public void release(PluginCall call) {
        SharedPreferences limits = YisleScreenService.limits(getContext());
        String query = call.getString("app", "").trim();
        String pkg = limits.contains(query) ? query : findApp(query);
        if (pkg == null) {
            call.resolve(YisleScreenService.result(false, "请指定准确应用名称或包名"));
            return;
        }
        limits.edit().remove(pkg).apply();
        refreshLimits();
        call.resolve(YisleScreenService.result(true, "已解除应用限制"));
    }

    @PluginMethod public void limit(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null || !YisleScreenService.control(getContext()).getBoolean("enabled", false)) {
            call.resolve(YisleScreenService.result(false, "请开启应用管控和安卓无障碍"));
            return;
        }
        Double minutes = call.getDouble("minutes");
        Double deadline = call.getDouble("untilEpochMs");
        long now = System.currentTimeMillis();
        if ((minutes != null && deadline != null)
                || (call.getData().has("minutes") && minutes == null)
                || (call.getData().has("untilEpochMs") && deadline == null)
                || (minutes != null && (!Double.isFinite(minutes) || minutes <= 0 || minutes * 60_000d >= Long.MAX_VALUE - now))
                || (deadline != null && (!Double.isFinite(deadline) || deadline <= now || deadline >= Long.MAX_VALUE))) {
            call.resolve(YisleScreenService.result(false, "请输入有效的限制时长或未来的解除时间"));
            return;
        }
        String pkg = findApp(call.getString("app", "").trim());
        if (pkg == null) {
            call.resolve(YisleScreenService.result(false, "请指定一个已安装应用的准确名称或包名"));
            return;
        }
        if (service.protectedPackage(pkg)) {
            call.resolve(YisleScreenService.result(false, "该应用不在管控范围内"));
            return;
        }
        long until = deadline != null ? deadline.longValue()
            : minutes != null ? now + Math.max(1, Math.round(minutes * 60_000d)) : Long.MAX_VALUE;
        YisleScreenService.limits(getContext()).edit().putLong(pkg, until).apply();
        service.onMain(service::refreshLimitOverlay);
        call.resolve(YisleScreenService.result(true, until == Long.MAX_VALUE ? "已锁定，等待手动解除"
            : "已锁定，解除时间为 " + service.limitTime(until)));
    }

    @PluginMethod public void returnHome(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null || !YisleScreenService.control(getContext()).getBoolean("enabled", false)) {
            call.resolve(YisleScreenService.result(false, "请开启应用管控和安卓无障碍"));
            return;
        }
        service.onMain(() -> call.resolve(service.returnIfAllowed()));
    }

    @PluginMethod public void readPage(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null) call.resolve(YisleScreenService.result(false, "请开启安卓无障碍"));
        else service.onMain(() -> call.resolve(service.readPage(call.getString("targetPackage", ""))));
    }

    @PluginMethod public void waitForApp(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null) call.resolve(YisleScreenService.result(false, "请开启安卓无障碍"));
        else service.onMain(() -> service.waitForApp(call.getString("targetPackage", ""), call::resolve));
    }

    @PluginMethod public void operate(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null) call.resolve(YisleScreenService.result(false, "请开启安卓无障碍"));
        else service.onMain(() -> call.resolve(service.operate(call.getString("app", ""),
            call.getString("operation", ""), call.getString("target", ""), call.getString("text", ""))));
    }

    @PluginMethod public void lockPhone(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null) call.resolve(YisleScreenService.result(false, "请开启安卓无障碍"));
        else service.onMain(() -> call.resolve(service.lockPhone()));
    }

    @PluginMethod public void requestActionApproval(PluginCall call) {
        String id = call.getString("requestId", "");
        String title = call.getString("title", "操作");
        String details = call.getString("details", "");
        if (!id.matches("[a-zA-Z0-9_-]{1,96}")) {
            call.resolve(YisleScreenService.result(false, "无效的操作请求"));
            return;
        }
        trace(id, "安卓收到请求");
        YisleScreenService service = YisleScreenService.active;
        if (service == null) {
            trace(id, "无障碍服务未连接");
            call.resolve(YisleScreenService.result(false, "请开启安卓无障碍").put("unavailable", true));
            return;
        }
        boolean readPage = Boolean.TRUE.equals(call.getBoolean("readPage", false));
        String targetPackage = call.getString("targetPackage", "");
        JSObject operation = call.getObject("operation");
        Supplier<JSObject> execute = null;
        if (readPage) {
            execute = () -> service.readPage(targetPackage);
        } else if (operation != null) {
            execute = () -> service.operate(
                operation.getString("app", ""), operation.getString("operation", ""),
                operation.getString("target", ""), operation.getString("text", "")
            ).put("performed", true);
        }
        Supplier<JSObject> action = execute;
        service.onMain(() -> service.approveAction(id, title.substring(0, Math.min(title.length(), 240)),
            details.substring(0, Math.min(details.length(), 20000)), readPage,
            Boolean.TRUE.equals(call.getBoolean("allowRemember", false)), action, call::resolve));
    }

    @PluginMethod public void cancelActionApproval(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service != null) service.onMain(() -> service.cancelActionApproval(call.getString("requestId", "")));
        call.resolve();
    }

    @PluginMethod public void armCapture(PluginCall call) {
        YisleScreenService service = YisleScreenService.active;
        if (service == null) call.resolve(YisleScreenService.result(false, "请开启安卓无障碍"));
        else service.onMain(() -> {
            JSObject started = service.armCapture(null, call::resolve);
            if (!started.optBoolean("ok")) call.resolve(started);
        });
    }

    @PluginMethod public void requestCapture(PluginCall call) {
        String requestId = call.getString("requestId", "");
        if (!requestId.matches("[a-zA-Z0-9-]{1,64}")) {
            call.resolve(YisleScreenService.result(false, "无效的截图请求"));
            return;
        }
        trace(requestId, "安卓收到请求");
        YisleScreenService service = YisleScreenService.active;
        if (service == null) {
            trace(requestId, "无障碍服务未连接");
            call.resolve(YisleScreenService.result(false, "请开启安卓无障碍"));
            return;
        }
        service.onMain(() -> call.resolve(service.armCapture(requestId, reply ->
            notifyListeners("captureFinished", reply.put("requestId", requestId)))));
    }
}
