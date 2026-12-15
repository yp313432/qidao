package com.yanping.qidao;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public final class YisleFcmService extends FirebaseMessagingService {
  static final String CHANNEL = "yisle_google_push";
  static final String TEST_TAG = "yisle-fcm-test";

  @Override
  public void onRegistered(@NonNull String fid) {
    SharedPreferences state = YisleFcmPlugin.state(this);
    if (state.getBoolean(YisleFcmPlugin.ENABLED, false)) {
      state.edit().putString(YisleFcmPlugin.FID, fid).apply();
    }
  }

  @Override
  public void onUnregistered(@NonNull String fid) {
    SharedPreferences state = YisleFcmPlugin.state(this);
    if (fid.equals(state.getString(YisleFcmPlugin.FID, null))) {
      state.edit().remove(YisleFcmPlugin.FID).apply();
    }
  }

  @Override
  @SuppressLint("MissingPermission")
  public void onMessageReceived(@NonNull RemoteMessage message) {
    if (!YisleFcmPlugin.state(this).getBoolean(YisleFcmPlugin.ENABLED, false)) return;
    if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this,
        Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
    NotificationManagerCompat manager = NotificationManagerCompat.from(this);
    if (!manager.areNotificationsEnabled()) return;
    Map<String, String> data = message.getData();
    String type = data.get("type");
    String id = data.get("id");
    boolean test = "test".equals(type);
    if (!test && (!"message".equals(type) || id == null || !id.matches("[A-Za-z0-9_-]{1,128}"))) return;
    if (Build.VERSION.SDK_INT >= 26) {
      manager.createNotificationChannel(new NotificationChannel(
          CHANNEL, "Yisle 云端通知", NotificationManager.IMPORTANCE_HIGH));
    }
    Intent open = new Intent(this, MainActivity.class)
        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    if (!test) {
      open.setAction(Intent.ACTION_VIEW).setData(Uri.parse("qidao://cloud-message/" + id));
    }
    PendingIntent tap = PendingIntent.getActivity(this, 0, open,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    NotificationCompat.Builder notice = new NotificationCompat.Builder(this, CHANNEL)
        .setSmallIcon(android.R.drawable.ic_dialog_info)
        .setContentTitle("Yisle")
        .setContentText(test ? "测试推送已收到" : "你有一条新消息")
        .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setOnlyAlertOnce(!test)
        .setContentIntent(tap)
        .setAutoCancel(true);
    manager.notify(test ? TEST_TAG : "yisle-fcm-" + id, 1, notice.build());
  }
}
