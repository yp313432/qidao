package com.yanping.qidao;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.webkit.WebView;

import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** Hands one round to the App's existing WebView. The job never reads chat data or credentials. */
public final class BackgroundAutonomyJob extends JobService {
  private static final int JOB_ID = 7312;
  private static final long PERIOD = TimeUnit.HOURS.toMillis(2);
  private static final long FLEX = TimeUnit.MINUTES.toMillis(5);
  private static final long TIMEOUT = TimeUnit.SECONDS.toMillis(90);
  private static BackgroundAutonomyJob running;

  private final Handler main = new Handler(Looper.getMainLooper());
  private final Runnable timeout = () -> end(true, true);
  private JobParameters parameters;
  private WebView view;
  private String token;

  private static SharedPreferences preferences(Context context) {
    return context.getSharedPreferences("qidao.background_autonomy", Context.MODE_PRIVATE);
  }

  static boolean enabled(Context context) {
    return preferences(context).getBoolean("enabled", false);
  }

  static boolean setEnabled(Context context, boolean value) {
    boolean saved = preferences(context).edit().putBoolean("enabled", value).commit();
    if (!value) {
      JobScheduler scheduler = context.getSystemService(JobScheduler.class);
      if (scheduler != null) scheduler.cancel(JOB_ID);
      stopRunning();
      return saved;
    }
    if (saved && restore(context)) return true;
    preferences(context).edit().putBoolean("enabled", false).commit();
    return false;
  }

  static boolean restore(Context context) {
    if (!enabled(context)) return false;
    JobScheduler scheduler = context.getSystemService(JobScheduler.class);
    if (scheduler == null) return false;
    if (scheduler.getPendingJob(JOB_ID) != null) return true;
    JobInfo job = new JobInfo.Builder(JOB_ID, new ComponentName(context, BackgroundAutonomyJob.class))
        .setPeriodic(PERIOD, FLEX)
        .setPersisted(true)
        .build();
    try {
      return scheduler.schedule(job) == JobScheduler.RESULT_SUCCESS;
    } catch (IllegalArgumentException | IllegalStateException | SecurityException e) {
      return false;
    }
  }

  @Override
  public boolean onStartJob(JobParameters params) {
    if (!enabled(this) || running != null) return false;
    WebView webView = MainActivity.backgroundWebView();
    if (webView == null) return false;
    parameters = params;
    view = webView;
    token = UUID.randomUUID().toString();
    running = this;
    boolean force = preferences(this).getBoolean("force_next", false);
    main.postDelayed(timeout, TIMEOUT);
    view.evaluateJavascript("window.qidaoBackgroundAutonomy?.start('" + token + "'," + force + ") === true", result -> {
      if (running == this && parameters == params && !"true".equals(result)) end(true, true);
    });
    return true;
  }

  static boolean isCurrent(String candidate) {
    return running != null && running.token.equals(candidate) && enabled(running)
        && MainActivity.backgroundWebView() == running.view;
  }

  static void complete(String candidate, String outcome) {
    if (!isCurrent(candidate)) return;
    BackgroundAutonomyJob job = running;
    if ("idle".equals(outcome) || "done".equals(outcome)) {
      preferences(job).edit().putBoolean("force_next", "idle".equals(outcome)).commit();
    }
    job.end(true, false);
  }

  static void stopRunning() {
    if (running != null) running.end(true, true);
  }

  @Override
  public boolean onStopJob(JobParameters params) {
    if (parameters == params) end(false, true);
    return false;
  }

  @Override
  public void onDestroy() {
    end(false, true);
    super.onDestroy();
  }

  private void end(boolean finish, boolean abort) {
    if (parameters == null) return;
    JobParameters finished = parameters;
    if (running == this) running = null;
    main.removeCallbacks(timeout);
    if (abort) view.evaluateJavascript("window.qidaoBackgroundAutonomy?.stop('" + token + "')", null);
    parameters = null;
    view = null;
    token = null;
    if (finish) jobFinished(finished, false);
  }
}
