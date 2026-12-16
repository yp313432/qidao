package com.yanping.qidao;

import ai.onnxruntime.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.Pattern;

/** Xenova/bge-small-zh-v1.5, cased BertTokenizer and normalized CLS. */
final class BgeEncoder implements AutoCloseable {
  private static final Pattern SPLIT = Pattern.compile("([\\p{IsHan}\\p{Punct}\\p{P}])");
  private final Map<String,Integer> vocab = new HashMap<>();
  private final OrtEnvironment env = OrtEnvironment.getEnvironment();
  private final OrtSession session;

  BgeEncoder(File dir) throws Exception {
    try (BufferedReader r = new BufferedReader(new InputStreamReader(
        new FileInputStream(new File(dir,"vocab.txt")), StandardCharsets.UTF_8))) {
      String word;
      int i=0;
      while ((word=r.readLine())!=null) vocab.put(word,i++);
    }
    try (OrtSession.SessionOptions opts = new OrtSession.SessionOptions()) {
      opts.setIntraOpNumThreads(2);
      opts.setInterOpNumThreads(1);
      opts.addConfigEntry("session.intra_op.allow_spinning","0");
      session=env.createSession(new File(dir,"model_quantized.onnx").getAbsolutePath(),opts);
    }
  }

  private long[][] tokens(String text) {
    List<Integer> ids=new ArrayList<>();
    ids.add(vocab.get("[CLS]"));
    String clean=text.replaceAll("[\\p{Z}\\s]"," ").replaceAll("[\\p{C}\\uFFFD]","");
    for(String word:SPLIT.matcher(clean).replaceAll(" $1 ").split(" +")) {
      if(word.isEmpty()) continue;
      List<Integer> pieces=new ArrayList<>();
      int i=0;
      while(i<word.length() && word.length()<=100) {
        int end=word.length();
        while(end>i) {
          Integer id=vocab.get((i==0?"":"##")+word.substring(i,end));
          if(id!=null){pieces.add(id);break;}
          end--;
        }
        if(end==i) break;
        i=end;
      }
      if(i==word.length()) ids.addAll(pieces);
      else ids.add(vocab.get("[UNK]"));
      if(ids.size()>=511) break;
    }
    int size=Math.min(ids.size(),511);
    long[] result=new long[size+1];
    for(int i=0;i<size;i++) result[i]=ids.get(i);
    result[size]=vocab.get("[SEP]");
    return new long[][]{result};
  }

  float[] encode(String text,boolean query) throws Exception {
    long[][] ids=tokens((query?"为这个句子生成表示以用于检索相关文章：":"")+text);
    long[][] mask=new long[1][ids[0].length];
    Arrays.fill(mask[0],1);
    try(OnnxTensor input=OnnxTensor.createTensor(env,ids);
        OnnxTensor attention=OnnxTensor.createTensor(env,mask);
        OnnxTensor types=OnnxTensor.createTensor(env,new long[1][ids[0].length])) {
      Map<String,OnnxTensor> feeds=new HashMap<>();
      feeds.put("input_ids",input);
      feeds.put("attention_mask",attention);
      if(session.getInputNames().contains("token_type_ids")) feeds.put("token_type_ids",types);
      try(OrtSession.Result out=session.run(feeds)){
        OnnxTensor hidden=(OnnxTensor)out.get("last_hidden_state").orElse(out.get(0));
        float[] cls=new float[512];
        hidden.getFloatBuffer().get(cls);
        double sum=0;
        for(float f:cls) sum+=f*f;
        if(!(sum>0)||Double.isInfinite(sum)) throw new IOException("无效向量");
        double norm=Math.sqrt(sum);
        for(int i=0;i<cls.length;i++) cls[i]/=norm;
        return cls;
      }
    }
  }

  public void close() throws OrtException { session.close(); }
}
