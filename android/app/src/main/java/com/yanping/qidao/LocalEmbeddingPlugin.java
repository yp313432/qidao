package com.yanping.qidao;

import android.content.Context;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.net.*;
import java.security.MessageDigest;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;

@CapacitorPlugin(name="LocalEmbedding")
public class LocalEmbeddingPlugin extends Plugin {
  private static final String BASE="https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/75c43b069aac4d136ba6bc1122f995fedcfd2781/";
  private static final String MODEL="model_quantized.onnx";
  private final ScheduledExecutorService worker=Executors.newSingleThreadScheduledExecutor();
  private ScheduledFuture<?> idle;
  private BgeEncoder encoder;
  private volatile boolean cancelled;

  private static File modelDirectory(Context context) {
    return new File(context.getFilesDir(), "bge-zh-v15-75c43b0");
  }
  static long modelBytes(Context context) {
    File model = modelDirectory(context);
    return new File(model, MODEL).length() + new File(model, "vocab.txt").length();
  }

  private File dir(){return modelDirectory(getContext());}
  private boolean ready(){
    return new File(dir(),MODEL).length()==24010842 && new File(dir(),"vocab.txt").length()==109540;
  }
  private void release(){
    if(encoder!=null)try{encoder.close();}catch(Exception ignored){}
    encoder=null;
  }

  // Only the explicit install action can access the network. Verify before publishing either file.
  private void download(String path,String hash,int size) throws Exception {
    File target=new File(dir(),new File(path).getName());
    File tmp=new File(dir(),target.getName()+".part");
    MessageDigest digest=MessageDigest.getInstance("SHA-256");
    HttpsURLConnection conn=(HttpsURLConnection)new URL(BASE+path).openConnection();
    conn.setConnectTimeout(15000);
    conn.setReadTimeout(30000);
    try{
      try(InputStream in=conn.getInputStream();FileOutputStream out=new FileOutputStream(tmp)){
        byte[] buf=new byte[32768];
        int n,total=0;
        while((n=in.read(buf))!=-1){
          if(cancelled || Thread.currentThread().isInterrupted() || (total+=n)>size)throw new IOException();
          digest.update(buf,0,n);
          out.write(buf,0,n);
        }
      }
      StringBuilder hex=new StringBuilder();
      for(byte b:digest.digest())hex.append(String.format("%02x",b&255));
      if(cancelled||tmp.length()!=size||!hash.contentEquals(hex)||!tmp.renameTo(target))throw new IOException();
    }finally{conn.disconnect();tmp.delete();}
  }

  @PluginMethod public void status(PluginCall call){
    call.resolve(new JSObject().put("ready",ready()));
  }
  @PluginMethod public void cancel(PluginCall call){cancelled=true;call.resolve();}
  @PluginMethod public void install(PluginCall call){
    cancelled=false;
    worker.execute(()->{
      try{
        release();
        if(!dir().isDirectory()&&!dir().mkdirs())throw new IOException();
        download("vocab.txt","45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c",109540);
        download("onnx/"+MODEL,"15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc",24010842);
        status(call);
      }catch(Exception e){call.reject(cancelled?"下载已停止":"下载或校验失败，请检查 Hugging Face 连接及存储空间");}
    });
  }
  @PluginMethod public void encode(PluginCall call){
    JSArray texts=call.getArray("input");
    boolean query=Boolean.TRUE.equals(call.getBoolean("query"));
    if(texts==null || texts.length()<1 || texts.length()>6 || !ready()){
      call.reject("请先下载本地模型");return;
    }
    worker.execute(()->{
      try{
        if(idle!=null)idle.cancel(false);
        if(encoder==null)encoder=new BgeEncoder(dir());
        JSArray vectors=new JSArray();
        for(int i=0;i<texts.length();i++){
          String text=texts.getString(i);
          if(text.length()>800)throw new IllegalArgumentException();
          JSArray row=new JSArray();
          for(float value:encoder.encode(text,query))row.put((double)value);
          vectors.put(row);
        }
        call.resolve(new JSObject().put("vectors",vectors));
      }catch(Exception|LinkageError e){release();call.reject("本地编码失败，请检查模型文件");}
      finally{if(!worker.isShutdown())idle=worker.schedule(this::release,60,TimeUnit.SECONDS);}
    });
  }
  @Override protected void handleOnDestroy(){
    cancelled=true;
    if(idle!=null)idle.cancel(false);
    worker.execute(this::release);
    worker.shutdown();
  }
}
