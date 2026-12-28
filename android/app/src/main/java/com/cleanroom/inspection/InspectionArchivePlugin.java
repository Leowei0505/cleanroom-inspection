package com.cleanroom.inspection;

import android.net.Uri;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

// Photos stay on disk while the ZIP is written. Only one record crosses the
// JavaScript bridge at a time, and all archive operations use the same queue.
@CapacitorPlugin(name = "InspectionArchive")
public class InspectionArchivePlugin extends Plugin {
    private final ExecutorService queue = Executors.newSingleThreadExecutor();
    private ZipOutputStream zip;
    private File archive;
    private String session;
    private String root;

    @PluginMethod
    public void begin(PluginCall call) {
        queue.execute(() -> {
            try {
                if (zip != null) throw new IOException("已有匯出正在執行。");
                String filename = call.getString("filename", "");
                if (!filename.matches("cleanroom-inspections_[a-zA-Z0-9_-]{1,80}\\.zip"))
                    throw new IOException("無效的匯出檔名。");
                session = UUID.randomUUID().toString();
                File dir = new File(new File(getContext().getCacheDir(), "inspection-exports"), session);
                if (!dir.mkdirs()) throw new IOException("無法建立匯出資料夾。");
                archive = new File(dir, filename);
                zip = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(archive)));
                zip.setLevel(1);
                root = filename.substring(0, filename.length() - 4);
                JSObject result = new JSObject();
                result.put("session", session);
                call.resolve(result);
            } catch (Exception error) {
                if (zip == null && archive != null) discard();
                call.reject("無法建立匯出檔案。", error);
            }
        });
    }

    @PluginMethod
    public void append(PluginCall call) {
        queue.execute(() -> {
            try {
                requireSession(call);
                String basename = call.getString("basename", "");
                if (!basename.matches("[a-zA-Z0-9_-]{1,240}")) throw new IOException("無效的紀錄檔名。");
                JSONObject analysis = new JSONObject(call.getString("analysis", "{}"));
                String timing = call.getString("timing", "{}");
                String photoName = call.getString("photoName");
                String photoPath = call.getString("photoPath");
                String photoData = call.getString("photoData");
                InputStream photo = null;
                if (photoName != null && photoName.matches(java.util.regex.Pattern.quote(basename) + "\\.(jpg|png|webp)")) {
                    if (photoPath != null && photoPath.startsWith("inspection-photos/")) {
                        File directory = new File(getContext().getFilesDir(), "inspection-photos").getCanonicalFile();
                        File candidate = new File(getContext().getFilesDir(), photoPath).getCanonicalFile();
                        if (directory.equals(candidate.getParentFile()) && candidate.isFile() && candidate.length() > 0) {
                            try { photo = new FileInputStream(candidate); } catch (FileNotFoundException ignored) {}
                        }
                    } else if (photoData != null) {
                        byte[] bytes = Base64.decode(photoData, Base64.DEFAULT);
                        if (bytes.length > 0) photo = new ByteArrayInputStream(bytes);
                    }
                }
                boolean included = photo != null;
                if (included) {
                    zip.putNextEntry(new ZipEntry(root + "/" + photoName));
                    try (InputStream input = new BufferedInputStream(photo)) {
                        byte[] buffer = new byte[65536];
                        int length;
                        while ((length = input.read(buffer)) != -1) zip.write(buffer, 0, length);
                    }
                    zip.closeEntry();
                } else {
                    analysis.put("photo", JSONObject.NULL);
                    analysis.put("photoAvailable", false);
                }
                writeText(basename + ".json", analysis.toString(2) + "\n");
                writeText(basename + ".timing.json", timing);
                JSObject result = new JSObject();
                result.put("photoIncluded", included);
                call.resolve(result);
            } catch (Exception error) {
                call.reject("寫入匯出紀錄失敗。", error);
            }
        });
    }

    @PluginMethod
    public void finish(PluginCall call) {
        queue.execute(() -> {
            try {
                requireSession(call);
                writeText("README.txt", call.getString("readme", ""));
                zip.close();
                zip = null;
                JSObject result = new JSObject();
                result.put("uri", Uri.fromFile(archive).toString());
                archive = null;
                session = null;
                call.resolve(result);
            } catch (Exception error) {
                if (session != null && session.equals(call.getString("session"))) discard();
                call.reject("完成匯出檔案失敗，請確認可用儲存空間。", error);
            }
        });
    }

    @PluginMethod
    public void abort(PluginCall call) {
        queue.execute(() -> {
            if (session != null && session.equals(call.getString("session"))) discard();
            call.resolve();
        });
    }

    private void requireSession(PluginCall call) throws IOException {
        if (zip == null || session == null || !session.equals(call.getString("session")))
            throw new IOException("匯出工作階段已結束。");
    }

    private void writeText(String name, String content) throws IOException {
        zip.putNextEntry(new ZipEntry(root + "/" + name));
        zip.write(content.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    private void discard() {
        if (zip != null) try { zip.close(); } catch (IOException ignored) {}
        zip = null;
        if (archive != null) {
            File parent = archive.getParentFile();
            archive.delete();
            if (parent != null) parent.delete();
        }
        archive = null;
        session = null;
    }

    @Override
    protected void handleOnDestroy() {
        queue.execute(this::discard);
        queue.shutdown();
    }
}
