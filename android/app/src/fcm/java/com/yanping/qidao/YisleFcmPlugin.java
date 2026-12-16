package com.yanping.qidao;

import android.content.Context;
import android.content.SharedPreferences;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.messaging.FirebaseMessaging;

@CapacitorPlugin(name = "YisleFcm")
public final class YisleFcmPlugin extends Plugin {
  static final String ENABLED = "enabled";
  static final String FID = "fid";
  private final SharedPreferences.OnSharedPreferenceChangeListener listener = (state, key) -> {
    if (FID.equals(key) || ENABLED.equals(key)) {
      notifyListeners("registrationChanged", statusValue());
    }
  };

  static SharedPreferences state(Context context) {
    return context.getSharedPreferences("yisle_fcm", Context.MODE_PRIVATE);
  }

  @Override
  public void load() {
    state(getContext()).registerOnSharedPreferenceChangeListener(listener);
    if (state(getContext()).getBoolean(ENABLED, false)) {
      try { FirebaseMessaging.getInstance().register(); } catch (RuntimeException ignored) {}
    }
  }

  @Override
  protected void handleOnDestroy() {
    state(getContext()).unregisterOnSharedPreferenceChangeListener(listener);
    super.handleOnDestroy();
  }

  private JSObject statusValue() {
    SharedPreferences prefs = state(getContext());
    boolean enabled = prefs.getBoolean(ENABLED, false);
    JSObject out = new JSObject();
    out.put("enabled", enabled);
    out.put("notificationAllowed", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
    if (enabled && prefs.contains(FID)) out.put("fid", prefs.getString(FID, null));
    return out;
  }

  @PluginMethod
  public void status(PluginCall call) {
    call.resolve(statusValue());
  }

  @PluginMethod
  public void setEnabled(PluginCall call) {
    Boolean enabled = call.getBoolean("enabled");
    if (enabled == null) {
      call.reject("Invalid push setting", "INVALID_SETTING");
      return;
    }
    SharedPreferences prefs = state(getContext());
    if (enabled == false) {
      // Stop displaying notifications immediately, even while offline.
      prefs.edit().putBoolean(ENABLED, false).remove(FID).apply();
      NotificationManagerCompat.from(getContext()).cancel("yisle-fcm-test", 1);
      try {
        FirebaseMessaging messaging = FirebaseMessaging.getInstance();
        messaging.setAutoInitEnabled(false);
        messaging.unregister();
      } catch (RuntimeException ignored) {}
      call.resolve(statusValue());
      return;
    }
    if (!NotificationManagerCompat.from(getContext()).areNotificationsEnabled()) {
      call.reject("Allow Yisle notifications in Android Settings first", "NOTIFICATIONS_DISABLED");
      return;
    }
    try {
      FirebaseMessaging messaging = FirebaseMessaging.getInstance();
      prefs.edit().putBoolean(ENABLED, true).apply();
      messaging.setAutoInitEnabled(true);
      messaging.register();
      call.resolve(statusValue());
    } catch (RuntimeException e) {
      prefs.edit().putBoolean(ENABLED, false).remove(FID).apply();
      try { FirebaseMessaging.getInstance().setAutoInitEnabled(false); } catch (RuntimeException ignored) {}
      call.reject("FCM could not start", "FCM_UNAVAILABLE");
    }
  }
}
