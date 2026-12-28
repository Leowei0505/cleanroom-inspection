package com.cleanroom.inspection;

import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.net.Uri;
import android.view.OrientationEventListener;
import android.view.Surface;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageView;

import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageCapture;
import androidx.camera.core.ImageCaptureException;
import androidx.camera.view.CameraController;
import androidx.camera.view.LifecycleCameraController;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.LifecycleOwner;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;

@CapacitorPlugin(name = "NativeInspectionCamera")
public class NativeInspectionCameraPlugin extends Plugin {
    private PreviewView preview;
    private ImageView frozenPreview;
    private LifecycleCameraController camera;
    private FrameLayout parent;
    private boolean front;
    private OrientationEventListener deviceOrientationListener;
    private volatile boolean deviceHeldLandscape;
    @PluginMethod
    public void startPreview(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                ViewGroup container = (ViewGroup) getBridge().getWebView().getParent();
                if (preview != null) releasePreview();
                if (container instanceof FrameLayout) parent = (FrameLayout) container;
                else {
                    int index = container.indexOfChild(getBridge().getWebView());
                    ViewGroup.LayoutParams outerParams = getBridge().getWebView().getLayoutParams();
                    container.removeView(getBridge().getWebView());
                    parent = new FrameLayout(getContext());
                    container.addView(parent, index, outerParams);
                    parent.addView(getBridge().getWebView(), new FrameLayout.LayoutParams(-1, -1));
                }
                preview = new PreviewView(getContext());
                preview.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
                preview.setScaleType(PreviewView.ScaleType.FIT_CENTER);
                camera = new LifecycleCameraController(getContext());
                camera.setImageCaptureMode(ImageCapture.CAPTURE_MODE_MINIMIZE_LATENCY);
                camera.setEnabledUseCases(CameraController.IMAGE_CAPTURE);
                front = "user".equals(call.getString("facingMode"));
                camera.setCameraSelector(front ? CameraSelector.DEFAULT_FRONT_CAMERA : CameraSelector.DEFAULT_BACK_CAMERA);
                parent.addView(preview, 0, frameParams(call));
                preview.setController(camera);
                camera.bindToLifecycle((LifecycleOwner) getActivity());
                startDeviceOrientationMonitoring();
                getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
                JSObject result = new JSObject();
                result.put("facingMode", front ? "user" : "environment");
                call.resolve(result);
            } catch (Exception error) {
                releasePreview();
                call.reject("無法啟動 CameraX 預覽", error);
            }
        });
    }

    @PluginMethod
    public void setFrame(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (preview == null) { call.reject("相機尚未啟動"); return; }
            FrameLayout.LayoutParams params = frameParams(call);
            preview.setLayoutParams(params);
            if (frozenPreview != null) frozenPreview.setLayoutParams(frameParams(call));
            call.resolve();
        });
    }

    @PluginMethod
    public void freezePreview(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (preview == null || parent == null) { call.reject("相機尚未啟動"); return; }
            try {
                android.graphics.Bitmap frame = preview.getBitmap();
                if (frame == null) { call.reject("尚未取得相機預覽畫面"); return; }
                if (frozenPreview != null && frozenPreview.getParent() instanceof ViewGroup) {
                    ((ViewGroup) frozenPreview.getParent()).removeView(frozenPreview);
                }
                frozenPreview = new ImageView(getContext());
                frozenPreview.setScaleType(ImageView.ScaleType.FIT_CENTER);
                frozenPreview.setBackgroundColor(Color.BLACK);
                frozenPreview.setImageBitmap(frame);
                int webIndex = parent.indexOfChild(getBridge().getWebView());
                parent.addView(frozenPreview, Math.max(0, webIndex), new FrameLayout.LayoutParams((FrameLayout.LayoutParams) preview.getLayoutParams()));
                preview.setVisibility(android.view.View.INVISIBLE);
                if (call.getBoolean("capture", false)) takePicture(call);
                else call.resolve();
            } catch (Exception error) {
                call.reject("無法暫停相機預覽畫面", error);
            }
        });
    }

    @PluginMethod
    public void unfreezePreview(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            removeFrozenPreview();
            call.resolve();
        });
    }

    @PluginMethod
    public void switchCamera(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (camera == null) { call.reject("相機尚未啟動"); return; }
            front = !front;
            camera.setCameraSelector(front ? CameraSelector.DEFAULT_FRONT_CAMERA : CameraSelector.DEFAULT_BACK_CAMERA);
            JSObject result = new JSObject();
            result.put("facingMode", front ? "user" : "environment");
            call.resolve(result);
        });
    }

    @PluginMethod
    public void setZoom(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (camera == null) { call.reject("相機尚未啟動"); return; }
            double zoom = call.getDouble("zoom", 1.0);
            camera.setZoomRatio((float) Math.max(1.0, Math.min(5.0, zoom)));
            call.resolve();
        });
    }

    @PluginMethod
    public void takePicture(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (camera == null) { call.reject("相機尚未啟動"); return; }
            File output = new File(getContext().getCacheDir(), "inspection-native-" + System.currentTimeMillis() + ".jpg");
            // The preview-bitmap fast path has no EXIF rotation metadata. Use CameraX still capture
            // in landscape so its image orientation is preserved for the WebView and Pose pipeline.
            boolean landscapeDisplay = isLandscapeDisplay();
            // Use the actual shutter frame when the rear preview has enough pixels in portrait.
            // Preserve native still capture for landscape, selfie orientation or a missing frame.
            if (!landscapeDisplay && !front && frozenPreview != null &&
                    frozenPreview.getDrawable() instanceof android.graphics.drawable.BitmapDrawable) {
                android.graphics.Bitmap frame = ((android.graphics.drawable.BitmapDrawable)
                        frozenPreview.getDrawable()).getBitmap();
                var transform = preview == null ? null : preview.getOutputTransform();
                if (frame != null && transform != null) {
                    // Remove FIT_CENTER padding via the CameraX normalized viewport.
                    android.graphics.RectF area = new android.graphics.RectF(-1, -1, 1, 1);
                    transform.getMatrix().mapRect(area);
                    android.graphics.Rect crop = new android.graphics.Rect();
                    area.round(crop);
                    if (crop.intersect(0, 0, frame.getWidth(), frame.getHeight()) &&
                            Math.min(crop.width(), crop.height()) >= 720 &&
                            Math.max(crop.width(), crop.height()) >= 960) {
                        getBridge().execute(() -> {
                            try (java.io.FileOutputStream stream = new java.io.FileOutputStream(output)) {
                                android.graphics.Bitmap shot = android.graphics.Bitmap.createBitmap(frame,
                                        crop.left, crop.top, crop.width(), crop.height());
                                if (!shot.compress(android.graphics.Bitmap.CompressFormat.JPEG, 95, stream)) {
                                    throw new java.io.IOException("JPEG encoding failed");
                                }
                            } catch (Exception error) {
                                output.delete();
                                call.reject("無法儲存快門畫面", error);
                                return;
                            }
                            JSObject result = new JSObject();
                            result.put("uri", Uri.fromFile(output).toString());
                            result.put("width", crop.width());
                            result.put("height", crop.height());
                            result.put("bytes", output.length());
                            call.resolve(result);
                        });
                        return;
                    }
                }
            }
            ImageCapture.OutputFileOptions options = new ImageCapture.OutputFileOptions.Builder(output).build();
            camera.takePicture(options, ContextCompat.getMainExecutor(getContext()), new ImageCapture.OnImageSavedCallback() {
                @Override public void onImageSaved(ImageCapture.OutputFileResults saved) {
                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    BitmapFactory.decodeFile(output.getAbsolutePath(), bounds);
                    JSObject result = new JSObject();
                    result.put("uri", Uri.fromFile(output).toString());
                    result.put("width", bounds.outWidth);
                    result.put("height", bounds.outHeight);
                    result.put("bytes", output.length());
                    call.resolve(result);
                }
                @Override public void onError(ImageCaptureException error) {
                    output.delete();
                    call.reject("CameraX 拍照失敗", error);
                }
            });
        });
    }

    private boolean isLandscapeDisplay() {
        int rotation = preview != null && preview.getDisplay() != null
                ? preview.getDisplay().getRotation()
                : getActivity().getWindowManager().getDefaultDisplay().getRotation();
        return deviceHeldLandscape || rotation == Surface.ROTATION_90 || rotation == Surface.ROTATION_270;
    }

    private void startDeviceOrientationMonitoring() {
        stopDeviceOrientationMonitoring();
        deviceOrientationListener = new OrientationEventListener(getContext()) {
            @Override public void onOrientationChanged(int orientation) {
                if (orientation == ORIENTATION_UNKNOWN) return;
                deviceHeldLandscape = (orientation >= 45 && orientation < 135) ||
                        (orientation >= 225 && orientation < 315);
            }
        };
        if (deviceOrientationListener.canDetectOrientation()) deviceOrientationListener.enable();
    }

    private void stopDeviceOrientationMonitoring() {
        if (deviceOrientationListener != null) {
            deviceOrientationListener.disable();
            deviceOrientationListener = null;
        }
        deviceHeldLandscape = false;
    }

    @PluginMethod
    public void releasePicture(PluginCall call) {
        String uri = call.getString("uri", "");
        File file = new File(Uri.parse(uri).getPath() == null ? "" : Uri.parse(uri).getPath());
        if (file.getParentFile() != null && file.getParentFile().equals(getContext().getCacheDir())
                && file.getName().startsWith("inspection-native-")) file.delete();
        call.resolve();
    }

    @PluginMethod
    public void stopPreview(PluginCall call) {
        getActivity().runOnUiThread(() -> { releasePreview(); call.resolve(); });
    }

    private FrameLayout.LayoutParams frameParams(PluginCall call) {
        float density = getContext().getResources().getDisplayMetrics().density;
        int[] web = new int[2], root = new int[2];
        getBridge().getWebView().getLocationOnScreen(web);
        parent.getLocationOnScreen(root);
        int width = Math.max(1, Math.round((float) call.getDouble("width", 1.0).doubleValue() * density));
        int height = Math.max(1, Math.round((float) call.getDouble("height", 1.0).doubleValue() * density));
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(width, height);
        params.leftMargin = web[0] - root[0] + Math.round((float) call.getDouble("x", 0.0).doubleValue() * density);
        params.topMargin = web[1] - root[1] + Math.round((float) call.getDouble("y", 0.0).doubleValue() * density);
        return params;
    }

    private void releasePreview() {
        stopDeviceOrientationMonitoring();
        removeFrozenPreview();
        if (camera != null) camera.unbind();
        if (preview != null && preview.getParent() instanceof ViewGroup) ((ViewGroup) preview.getParent()).removeView(preview);
        preview = null;
        camera = null;
        parent = null;
    }

    private void removeFrozenPreview() {
        if (preview != null) preview.setVisibility(android.view.View.VISIBLE);
        if (frozenPreview != null && frozenPreview.getParent() instanceof ViewGroup) {
            ((ViewGroup) frozenPreview.getParent()).removeView(frozenPreview);
        }
        frozenPreview = null;
    }

    @Override protected void handleOnDestroy() {
        releasePreview();
        super.handleOnDestroy();
    }
}
