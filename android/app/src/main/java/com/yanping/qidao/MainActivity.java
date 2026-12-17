package com.yanping.qidao;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;

public class MainActivity extends BridgeActivity {
  private static MainActivity stoppedActivity;

  static WebView backgroundWebView() {
    MainActivity activity = stoppedActivity;
    return activity == null || activity.isFinishing() || activity.isDestroyed() || activity.getBridge() == null
        ? null : activity.getBridge().getWebView();
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    WakeReceiver.clearLegacyWake(this);
    registerPlugin(QidaoMcpNetworkPlugin.class);
    registerPlugin(ChatGptPlanPlugin.class);
    registerPlugin(LocalEmbeddingPlugin.class);
    registerPlugin(BackgroundAutonomyPlugin.class);
    registerPlugin(MessageCapsulePlugin.class);
    registerPlugin(YisleWorkspacePlugin.class);
    try {
      registerPlugin(Class.forName("com.yanping.qidao.YisleHonorPushPlugin").asSubclass(Plugin.class));
    } catch (ClassNotFoundException ignored) {
      // The push SDK is included only in builds configured with mcs-services.json.
    }
    try {
      registerPlugin(Class.forName("com.yanping.qidao.YisleFcmPlugin").asSubclass(Plugin.class));
    } catch (ClassNotFoundException ignored) {
      // Builds without the Android Firebase client configuration do not include FCM.
    }
    // 注册自定义插件：把闹钟交给系统时钟（见 SystemAlarmPlugin）
    registerPlugin(SystemAlarmPlugin.class);
    // 注册自定义插件：**主动感知的原生入口**（见 SenseBridgePlugin）
    // 电量/网络/屏幕/最近通知/前台 App —— AI 调 sense.* 时是它去读一次
    registerPlugin(SenseBridgePlugin.class);
    // 注册自定义插件：**系统栏那一层**（见 ShellBridgePlugin）
    // 背景铺到状态栏/导航栏下面 + 把安全区高度交给网页 + 图标颜色跟着背景明暗走。
    // ⚠️ 必须跟插件里的 edgeToEdge() 一起用：只开窗口、不交安全区，顶栏会被状态栏压住
    registerPlugin(ShellBridgePlugin.class);
    // 注册自定义插件：**用户闹钟**（见 QidaoAlarmPlugin）
    // 用 AlarmManager.setAlarmClock 排真正的系统闹钟 —— App 关着也会响、会亮屏、会震；
    // 原来只排了一条"定时通知"，App 不在前台就什么都不会发生（用户 m05769 报的 bug）。
    registerPlugin(QidaoAlarmPlugin.class);
    // 注册自定义插件：**零权限的"动手"层**（见 QidaoDevicePlugin）
    // 开 App / 系统分享 / 剪贴板 / 地图导航 / 写日历 —— 全靠 Intent 交给系统做，
    // 不需要无障碍、不需要 Shizuku、不需要任何特殊权限。
    registerPlugin(QidaoDevicePlugin.class);
    registerPlugin(YisleScreenPlugin.class);
    super.onCreate(savedInstanceState);

    /**
     * **WebView 自己的底色**（用户 m01199 实机："每次一进去都要先闪一下原来的……那个图"）。
     *
     * 启动那一帧的主题已经换成纸色了（res/values/styles.xml + drawable/launch_bg.xml），
     * 但 WebView 在 HTML/CSS 画出来之前是**白底** —— 冷启动时那一瞬的白，
     * 就是"先闪一下"的另一半。这里把 WebView 底色直接设成同一个纸色
     * （--aster-bg #f6f3ee），主题 → WebView → 页面三层就无缝了。
     *
     * 深色主题下页面自己会盖住，所以这行只管启动那一瞬，不影响换肤。
     */
    if (getBridge() != null && getBridge().getWebView() != null) {
      getBridge().getWebView().setBackgroundColor(0xFFF6F3EE);
      getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
    }

    /**
     * **通知权限必须真的问一次**（用户 m10397：后台醒了但通知不弹）。
     *
     * targetSdk 36 → Android 13+ 要求运行时授权 `POST_NOTIFICATIONS`；
     * 没授权时 `NotificationManager.notify()` **不抛异常、什么都不做**，
     * 所以我们以前"发通知"的那段代码一直静默失败，日志里也看不出来。
     *
     * 只在第一次（没授权过）问；用户拒过一次后再打开 App 不再纠缠（系统要求
     * 二次询问要用户主动触发，硬问会被系统忽略）。想再开：系统设置 → 栖岛 → 通知。
     */
    if (Build.VERSION.SDK_INT >= 33
        && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1001);
    }
  }

  @Override
  public void onStart() {
    YisleScreenPlugin.trace("", "回到 Yisle");
    stoppedActivity = null;
    BackgroundAutonomyJob.stopRunning();
    super.onStart();
    BackgroundAutonomyJob.restore(this);
  }

  @Override
  public void onStop() {
    YisleScreenPlugin.trace("", "离开 Yisle");
    super.onStop();
    if (!isFinishing()) stoppedActivity = this;
  }

  @Override
  public void onDestroy() {
    YisleScreenService screenService = YisleScreenService.active;
    if (screenService != null && !isChangingConfigurations()) screenService.cancelInteractiveRequests();
    if (stoppedActivity == this) {
      stoppedActivity = null;
      BackgroundAutonomyJob.stopRunning();
    }
    super.onDestroy();
  }
}
