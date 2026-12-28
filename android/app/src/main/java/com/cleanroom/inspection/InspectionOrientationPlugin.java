package com.cleanroom.inspection;

import android.content.pm.ActivityInfo;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "InspectionOrientation")
public class InspectionOrientationPlugin extends Plugin {
    private int previousOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED;
    private boolean locked = false;

    @PluginMethod
    public void setInspectionMode(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        getActivity().runOnUiThread(() -> {
            if (enabled && !locked) {
                previousOrientation = getActivity().getRequestedOrientation();
                // Keep the app UI upright even when the phone is physically held sideways.
                getActivity().setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
                locked = true;
            } else if (!enabled && locked) {
                getActivity().setRequestedOrientation(previousOrientation);
                locked = false;
            }
            call.resolve();
        });
    }
}
