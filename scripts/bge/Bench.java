package com.yanping.qidao;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

class Bench {
  public static void main(String[] args) throws Exception {
    try (BgeEncoder encoder = new BgeEncoder(new File("."));
         BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8))) {
      String line;
      while ((line = in.readLine()) != null) {
        System.out.println(Arrays.toString(encoder.encode(line.substring(1), line.startsWith("?"))));
      }
    }
  }
}
