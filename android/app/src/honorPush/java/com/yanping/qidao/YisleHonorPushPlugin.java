package com.yanping.qidao;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.hihonor.push.sdk.HonorPushCallback;
import com.hihonor.push.sdk.HonorPushClient;
import java.util.concurrent.atomic.AtomicBoolean;

@CapacitorPlugin(name = "YisleHonorPush")
public class YisleHonorPushPlugin extends Plugin {
  @PluginMethod
  public void getToken(PluginCall call) {
    HonorPushClient client = HonorPushClient.getInstance();
    if (!client.checkSupportHonorPush(getContext())) {
      call.reject("This device does not support HONOR Push");
      return;
    }
    client.init(getContext().getApplicationContext(), false);
    AtomicBoolean finished = new AtomicBoolean();
    Handler main = new Handler(Looper.getMainLooper());
    Runnable timeout = () -> {
      if (finished.compareAndSet(false, true)) call.reject("HONOR Push registration timed out");
    };
    main.postDelayed(timeout, 8_000);
    client.getPushToken(new HonorPushCallback<String>() {
      @Override public void onSuccess(String token) {
        main.removeCallbacks(timeout);
        if (!finished.compareAndSet(false, true)) return;
        if (token == null || token.isEmpty()) call.reject("HONOR Push returned no device token");
        else call.resolve(new JSObject().put("token", token));
      }

      @Override public void onFailure(int code, String message) {
        main.removeCallbacks(timeout);
        if (finished.compareAndSet(false, true)) call.reject("HONOR Push registration failed: " + code);
      }
    });
  }
}
