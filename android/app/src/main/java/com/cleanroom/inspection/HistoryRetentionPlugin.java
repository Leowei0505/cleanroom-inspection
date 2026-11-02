package com.cleanroom.inspection;

import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "HistoryRetention")
public class HistoryRetentionPlugin extends Plugin {
    private static final String WORK_NAME = "cleanroom-history-retention-cleanup";
    private static final String PREFS_NAME = "cleanroom-inspection-settings";
    private static final String RETENTION_KEY = "retentionDays";

    @Override
    public void load() {
        schedule(getContext().getSharedPreferences(PREFS_NAME, 0).getInt(RETENTION_KEY, 0));
    }

    @PluginMethod
    public void configure(PluginCall call) {
        Integer days = call.getInt("retentionDays");
        if (days == null || !(days == 0 || days == 30 || days == 90 || days == 180)) {
            call.reject("請選擇有效的照片保留期限。");
            return;
        }
        getContext().getSharedPreferences(PREFS_NAME, 0).edit().putInt(RETENTION_KEY, days).apply();
        schedule(days);
        call.resolve(new JSObject());
    }

    private void schedule(int days) {
        WorkManager manager = WorkManager.getInstance(getContext());
        if (days == 0) {
            manager.cancelUniqueWork(WORK_NAME);
            return;
        }
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(HistoryRetentionWorker.class, 24, TimeUnit.HOURS).build();
        manager.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request);
    }
}
