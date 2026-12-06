package com.yanping.qidao;

import com.hihonor.push.sdk.HonorMessageService;
import com.hihonor.push.sdk.HonorPushDataMsg;

public class YisleHonorPushService extends HonorMessageService {
  @Override public void onNewToken(String token) {
    // The SDK retains the token; the WebView refreshes it before the next foreground sync.
  }

  @Override public void onMessageReceived(HonorPushDataMsg message) {
    // Cloud autonomy uses system-displayed notifications, not pass-through messages.
  }
}
