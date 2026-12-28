package com.cleanroom.inspection;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HistoryRetentionPlugin.class);
        registerPlugin(InspectionOrientationPlugin.class);
        registerPlugin(CameraAccessPlugin.class);
        registerPlugin(InspectionArchivePlugin.class);
        if (android.os.Build.VERSION.SDK_INT >= 24) registerPlugin(InspectionOrtPlugin.class);
        registerPlugin(NativeInspectionCameraPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
