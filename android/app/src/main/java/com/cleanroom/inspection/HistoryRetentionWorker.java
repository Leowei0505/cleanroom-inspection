package com.cleanroom.inspection;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;

import androidx.annotation.NonNull;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

public class HistoryRetentionWorker extends Worker {
    private static final String PREFS_NAME = "cleanroom-inspection-settings";
    private static final String RETENTION_KEY = "retentionDays";
    private static final String PHOTO_DIRECTORY = "inspection-photos";

    public HistoryRetentionWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        int days = getApplicationContext().getSharedPreferences(PREFS_NAME, 0).getInt(RETENTION_KEY, 0);
        if (days <= 0) return Result.success();

        File databaseFile = getApplicationContext().getDatabasePath("cleanroom_inspectionSQLite.db");
        if (!databaseFile.isFile()) return Result.success();
        ArrayList<String> expiredPhotos = new ArrayList<>();
        SQLiteDatabase database = null;
        try {
            Calendar cutoff = Calendar.getInstance();
            cutoff.add(Calendar.DAY_OF_YEAR, -days);
            String cutoffText = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(new Date(cutoff.getTimeInMillis()));
            database = SQLiteDatabase.openDatabase(databaseFile.getPath(), null, SQLiteDatabase.OPEN_READWRITE);
            Cursor cursor = database.rawQuery("SELECT image_path FROM inspections WHERE inspect_time < ?", new String[]{cutoffText});
            try {
                while (cursor.moveToNext()) expiredPhotos.add(cursor.isNull(0) ? null : cursor.getString(0));
            } finally {
                cursor.close();
            }
            database.beginTransaction();
            database.execSQL("DELETE FROM inspections WHERE inspect_time < ?", new Object[]{cutoffText});
            database.setTransactionSuccessful();
            database.endTransaction();

            File photosDirectory = new File(getApplicationContext().getFilesDir(), PHOTO_DIRECTORY);
            for (String photo : expiredPhotos) deleteManagedPhoto(photosDirectory, photo);
            try { database.execSQL("VACUUM"); } catch (Exception ignored) { }
            return Result.success();
        } catch (Exception error) {
            if (database != null && database.inTransaction()) database.endTransaction();
            return Result.retry();
        } finally {
            if (database != null) database.close();
        }
    }

    private void deleteManagedPhoto(File directory, String path) {
        if (path == null || !path.startsWith(PHOTO_DIRECTORY + "/")) return;
        String name = path.substring((PHOTO_DIRECTORY + "/").length());
        if (name.isEmpty() || name.contains("/") || name.contains("\\") || name.equals(".") || name.equals("..")) return;
        File target = new File(directory, name);
        try {
            if (target.getCanonicalFile().getParentFile().equals(directory.getCanonicalFile())) target.delete();
        } catch (Exception ignored) { }
    }
}
