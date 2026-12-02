package com.yanping.qidao;

import android.app.AlarmManager;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/** Removes the retired background AI state on upgrade, even before the UI opens. */
public final class WakeReceiver extends BroadcastReceiver {
  private static final String LEGACY_PREFS = "com.yanping.qidao.wake";
  private static final String LEGACY_ACTION = "com.yanping.qidao.WAKE_TICK";
  private static final int LEGACY_ALARM_ID = 7301;

  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent != null && Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) {
      clearLegacyWake(context);
    }
  }

  static void clearLegacyWake(Context context) {
    Intent intent = new Intent(context, WakeReceiver.class).setAction(LEGACY_ACTION);
    PendingIntent alarm = PendingIntent.getBroadcast(
        context, LEGACY_ALARM_ID, intent, PendingIntent.FLAG_NO_CREATE | PendingIntent.FLAG_IMMUTABLE);
    if (alarm != null) {
      AlarmManager manager = context.getSystemService(AlarmManager.class);
      if (manager != null) manager.cancel(alarm);
      alarm.cancel();
    }
    context.deleteSharedPreferences(LEGACY_PREFS);
    NotificationManager notifications = context.getSystemService(NotificationManager.class);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notifications != null) {
      notifications.deleteNotificationChannel("qidao_wake_busy");
      notifications.deleteNotificationChannel("qidao_wake");
    }
  }
}
