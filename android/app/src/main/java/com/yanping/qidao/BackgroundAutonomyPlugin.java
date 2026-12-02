package com.yanping.qidao;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "BackgroundAutonomy")
public final class BackgroundAutonomyPlugin extends Plugin {
  @PluginMethod
  public void status(PluginCall call) {
    call.resolve(new JSObject().put("enabled", BackgroundAutonomyJob.enabled(getContext())));
  }

  @PluginMethod
  public void setEnabled(PluginCall call) {
    Boolean value = call.getBoolean("enabled");
    if (value == null) {
      call.reject("缺少开关状态");
      return;
    }
    getActivity().runOnUiThread(() -> {
      if (BackgroundAutonomyJob.setEnabled(getContext(), value)) call.resolve();
      else call.reject("安卓未能更新后台自主活动设置");
    });
  }

  @PluginMethod
  public void check(PluginCall call) {
    getActivity().runOnUiThread(() -> call.resolve(
        new JSObject().put("current", BackgroundAutonomyJob.isCurrent(call.getString("token", "")))));
  }

  @PluginMethod
  public void complete(PluginCall call) {
    getActivity().runOnUiThread(() -> {
      BackgroundAutonomyJob.complete(call.getString("token", ""), call.getString("outcome", "failed"));
      call.resolve();
    });
  }
}
