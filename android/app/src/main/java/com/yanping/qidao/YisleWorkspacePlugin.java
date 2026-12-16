package com.yanping.qidao;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Proxy;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

@CapacitorPlugin(name = "YisleWorkspace")
public final class YisleWorkspacePlugin extends Plugin {
  private static final String KEY_ALIAS = "yisle_workspace_v1";
  private static final int MAX_RESPONSE = 512 * 1024;
  private final ExecutorService executor = Executors.newSingleThreadExecutor();

  @Override protected void handleOnDestroy() {
    executor.shutdownNow();
    super.handleOnDestroy();
  }
  private SharedPreferences prefs() {
    return getContext().getSharedPreferences(KEY_ALIAS, Context.MODE_PRIVATE);
  }
  private static String validateHost(String host) {
    if (host == null || !host.matches("(0|[1-9][0-9]{0,2})(\\.(0|[1-9][0-9]{0,2})){3}")) throw new IllegalArgumentException();
    String[] p = host.split("\\.");
    for (String part : p) if (Integer.parseInt(part) > 255) throw new IllegalArgumentException();
    int a=Integer.parseInt(p[0]), b=Integer.parseInt(p[1]);
    if (!(a==10 || (a==172 && b>=16 && b<=31) || (a==192 && b==168))) throw new IllegalArgumentException();
    return host;
  }
  private static byte[] pinBytes(String pin) {
    if(pin==null) throw new IllegalArgumentException();
    String clean=pin.replace(":","").toLowerCase(Locale.ROOT);
    if(!clean.matches("[0-9a-f]{64}")) throw new IllegalArgumentException();
    byte[] out=new byte[32];
    for(int i=0;i<32;i++) out[i]=(byte)Integer.parseInt(clean.substring(i*2,i*2+2),16);
    return out;
  }
  private SecretKey key() throws Exception {
    KeyStore ks=KeyStore.getInstance("AndroidKeyStore");
    ks.load(null);
    if (ks.containsAlias(KEY_ALIAS)) return (SecretKey)ks.getKey(KEY_ALIAS,null);
    KeyGenerator gen=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
    gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
    return gen.generateKey();
  }
  private static byte[] binding(String host,int port,String pin){
    return (host+":"+port+":"+pin).getBytes(StandardCharsets.UTF_8);
  }
  private String encrypt(String token,byte[] binding) throws Exception {
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.ENCRYPT_MODE,key()); c.updateAAD(binding);
    byte[] iv=c.getIV(), data=c.doFinal(token.getBytes(StandardCharsets.UTF_8));
    if(iv.length!=12)throw new IllegalStateException();
    byte[] out=Arrays.copyOf(iv,iv.length+data.length);
    System.arraycopy(data,0,out,iv.length,data.length);
    return Base64.encodeToString(out,Base64.NO_WRAP);
  }
  private String decrypt(String encrypted,byte[] binding) throws Exception {
    byte[] data=Base64.decode(encrypted,Base64.NO_WRAP);
    Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
    c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,data,0,12));
    c.updateAAD(binding);
    return new String(c.doFinal(data,12,data.length-12),StandardCharsets.UTF_8);
  }
  private JSObject request(String host,int port,String pin,String method,String path,JSObject body,String token) throws Exception {
    validateHost(host); if(port<1024||port>65535)throw new IllegalArgumentException();
    final byte[] expected=pinBytes(pin);
    X509TrustManager trust=new X509TrustManager(){
      public X509Certificate[] getAcceptedIssuers(){return new X509Certificate[0];}
      public void checkClientTrusted(X509Certificate[] chain,String auth) throws CertificateException {throw new CertificateException("not client");}
      public void checkServerTrusted(X509Certificate[] chain,String auth) throws CertificateException {
        try{
          if(chain==null||chain.length==0)throw new CertificateException("no cert");
          chain[0].checkValidity();
          if(!MessageDigest.isEqual(expected,MessageDigest.getInstance("SHA-256").digest(chain[0].getEncoded())))throw new CertificateException("fingerprint mismatch");
        } catch(Exception e){throw new CertificateException("workspace TLS pin mismatch",e);}
      }
    };
    SSLContext tls=SSLContext.getInstance("TLS");
    tls.init(null,new TrustManager[]{trust},null);
    HttpsURLConnection conn=(HttpsURLConnection)new URL("https",host,port,path).openConnection(Proxy.NO_PROXY);
    try {
      conn.setSSLSocketFactory(tls.getSocketFactory()); // Keep Android's default hostname/SAN verifier.
      conn.setInstanceFollowRedirects(false); conn.setUseCaches(false);
      conn.setConnectTimeout(5000); conn.setReadTimeout(8000); conn.setRequestMethod(method);
      if(token!=null)conn.setRequestProperty("Authorization","Bearer "+token);
      if(body!=null){
        byte[] data=body.toString().getBytes(StandardCharsets.UTF_8);
        if(data.length>4096)throw new IllegalArgumentException();
        conn.setRequestProperty("Content-Type","application/json");conn.setDoOutput(true);
        try(OutputStream out=conn.getOutputStream()){out.write(data);}
      }
      int status=conn.getResponseCode();
      if(status<200||status>=300)throw new java.io.IOException("HTTP "+status);
      try(InputStream stream=conn.getInputStream();ByteArrayOutputStream out=new ByteArrayOutputStream()){
        byte[] b=new byte[4096];int n;
        while((n=stream.read(b))!=-1){if(out.size()+n>MAX_RESPONSE)throw new java.io.IOException("response too large");out.write(b,0,n);}
        return new JSObject(new String(out.toByteArray(),StandardCharsets.UTF_8));
      }
    } finally {conn.disconnect();}
  }
  @PluginMethod public void status(PluginCall call) {
    executor.execute(()->{
      JSObject out=new JSObject();
      out.put("paired",prefs().contains("sealed"));out.put("host",prefs().getString("host",""));
      out.put("deviceId",prefs().getString("deviceId",""));call.resolve(out);
    });
  }
  @PluginMethod public void forget(PluginCall call) {
    executor.execute(()->{
      if(prefs().edit().clear().commit())call.resolve();else call.reject("不能清除本机配对");
    });
  }
  @PluginMethod public void pair(PluginCall call) {
    executor.execute(()->{
      try {
        if(prefs().contains("sealed"))throw new IllegalArgumentException();
        String host=validateHost(call.getString("host")), pin=call.getString("fingerprint"), code=call.getString("code");
        Integer port=call.getInt("port");
        if(port==null||code==null||!code.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException();
        JSObject body=new JSObject();body.put("code",code);
        JSObject reply=request(host,port,pin,"POST","/v1/pair",body,null);
        String token=reply.getString("token"),id=reply.getString("deviceId");
        if(token==null||!token.matches("[A-Za-z0-9_-]{43}")||id==null||!id.matches("[a-f0-9-]{36}"))throw new IllegalStateException();
        if(!prefs().edit().putString("host",host).putInt("port",port).putString("pin",pin)
            .putString("deviceId",id).putString("sealed",encrypt(token,binding(host,port,pin))).commit())throw new IllegalStateException();
        JSObject out=new JSObject();out.put("deviceId",id);call.resolve(out);
      } catch(Exception e){call.reject("配对失败：检查同一 Wi-Fi、地址、证书指纹和配对码");}
    });
  }
  @PluginMethod public void command(PluginCall call) {
    executor.execute(()->{
      try {
        String action=call.getString("operation"), path, method="GET";
        JSObject body=null;
        if("projects".equals(action))path="/v1/projects";
        else if("tasks".equals(action))path="/v1/tasks";
        else if("submit".equals(action)){
          String kind=call.getString("kind"), project=call.getString("project"), id=call.getString("requestId");
          if(!("demo.ping".equals(kind)||"git.currentBranch".equals(kind))||project==null||!project.matches("[A-Za-z0-9_-]{1,80}")
            ||id==null||!id.matches("[A-Za-z0-9_-]{1,80}"))throw new IllegalArgumentException();
          path="/v1/tasks";method="POST";body=new JSObject();body.put("action",kind);body.put("project",project);body.put("requestId",id);
        } else if("stop".equals(action)){
          String id=call.getString("id");if(id==null||!id.matches("[a-f0-9-]{36}"))throw new IllegalArgumentException();
          path="/v1/tasks/"+id+"/stop";method="POST";
        } else throw new IllegalArgumentException();
        SharedPreferences p=prefs();
        String host=p.getString("host",""),pin=p.getString("pin","");int port=p.getInt("port",0);
        String sealed=p.getString("sealed",null);
        if(sealed==null){call.reject("还没有配对");return;}
        String token=decrypt(sealed,binding(host,port,pin));
        call.resolve(request(host,port,pin,method,path,body,token));
      }catch(Exception e){call.reject("工作区请求失败：请检查电脑连接或重新配对");}
    });
  }
}
