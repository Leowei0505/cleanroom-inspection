package com.cleanroom.inspection;

import ai.onnxruntime.*;
import android.util.Base64;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.nio.*;
import java.security.MessageDigest;
import java.util.*;
import java.util.concurrent.*;

@CapacitorPlugin(name="InspectionOrt")
public class InspectionOrtPlugin extends Plugin {
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private final Map<String, OrtSession> sessions = new HashMap<>();

    // The serial executor owns this scratch buffer for both input sizes.
    private FloatBuffer scratch;

    @PluginMethod
    public void run(PluginCall call) {
        queue.execute(() -> {
            try {
                String name = call.getString("name");
                int size = "person.onnx".equals(name) ? 320 :
                    "roi7-yolo11n-personcrop-v3.onnx".equals(name) ? 640 : 0;
                if (size == 0) throw new IOException("Unexpected model");
                OrtEnvironment env = OrtEnvironment.getEnvironment();
                OrtSession session = sessions.get(name);
                if (session == null) {
                    try (InputStream in = getContext().getAssets().open("public/models/" + name);
                         OrtSession.SessionOptions options = new OrtSession.SessionOptions()) {
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        byte[] buffer = new byte[65536];
                        int count;
                        while ((count = in.read(buffer)) > 0) out.write(buffer, 0, count);
                        byte[] model = out.toByteArray();
                        StringBuilder hash = new StringBuilder();
                        for (byte b : MessageDigest.getInstance("SHA-256").digest(model))
                            hash.append(String.format("%02x", b & 255));
                        if (!hash.toString().equals(call.getString("hash"))) throw new IOException("Invalid model");
                        options.setIntraOpNumThreads(3);
                        options.addConfigEntry("session.intra_op.allow_spinning","0");
                        session = env.createSession(model, options);
                        sessions.put(name, session);
                    }
                }
                JSObject reply = new JSObject();
                String data = call.getString("pixels");
                if (data != null) {
                    byte[] rgba = Base64.decode(data, Base64.NO_WRAP);
                    int n = size * size;
                    if (rgba.length != 4*n) throw new IOException("Invalid input");
                    if (scratch == null || scratch.capacity() < 3*n)
                        scratch = ByteBuffer.allocateDirect(12*n).order(ByteOrder.nativeOrder()).asFloatBuffer();
                    FloatBuffer input = scratch.duplicate();
                    input.limit(3*n);
                    for (int c=0; c<3; c++)
                        for (int i=c; i<rgba.length; i+=4) input.put((rgba[i]&255)/255f);
                    input.rewind();
                    try (OnnxTensor tensor = OnnxTensor.createTensor(env,input,new long[]{1,3,size,size});
                         OrtSession.Result results = session.run(Collections.singletonMap(session.getInputNames().iterator().next(),tensor))) {
                        OnnxTensor output = (OnnxTensor) results.get(0);
                        FloatBuffer floats = output.getFloatBuffer();
                        ByteBuffer bytes = ByteBuffer.allocate(4*floats.remaining()).order(ByteOrder.LITTLE_ENDIAN);
                        bytes.asFloatBuffer().put(floats);
                        reply.put("data",Base64.encodeToString(bytes.array(), Base64.NO_WRAP));
                        reply.put("dims",new JSArray(output.getInfo().getShape()));
                    }
                }
                call.resolve(reply);
            } catch (Exception ex) { call.reject("Native inference failed", ex); }
        });
    }

    @Override protected void handleOnDestroy() {
        queue.execute(() -> {
            for (OrtSession s : sessions.values()) try { s.close(); } catch (OrtException ignored) {}
        });
        queue.shutdown();
    }
}
