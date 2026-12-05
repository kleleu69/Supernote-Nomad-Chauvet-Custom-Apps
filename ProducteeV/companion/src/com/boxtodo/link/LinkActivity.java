package com.boxtodo.link;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.widget.Toast;

import java.util.List;

/** Opens the native To-Do app for intent://boxtodo.local/t/<taskId> links in notes. */
public class LinkActivity extends Activity {
    private static final Uri TASKS = Uri.parse("content://com.ratta.supernote.task.provider/tasks_table");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String taskId = null;
        Uri data = getIntent() == null ? null : getIntent().getData();
        if (data != null) {
            List<String> seg = data.getPathSegments();
            if (seg.size() >= 2 && "t".equals(seg.get(0))) taskId = seg.get(1);
        }
        String title = taskTitle(taskId);
        if (title != null) Toast.makeText(this, "To-Do: " + title, Toast.LENGTH_LONG).show();

        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setComponent(new ComponentName("com.ratta.supernote.task", "com.ratta.supernote.task.TaskActivity"));
            if (taskId != null) i.putExtra("taskId", taskId);
            i.putExtra("name", "note");
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            Log.e("BoxTodoLink", "open To-Do failed", e);
            Toast.makeText(this, "Cannot open To-Do", Toast.LENGTH_SHORT).show();
        }
        finish();
    }

    private String taskTitle(String taskId) {
        if (taskId == null) return null;
        try (Cursor c = getContentResolver().query(TASKS, new String[]{"title", "status", "deleted"},
                "taskId=?", new String[]{taskId}, null)) {
            if (c != null && c.moveToFirst()) {
                String t = c.getString(0);
                if (c.getInt(2) != 0) return t + " (deleted)";
                if ("completed".equals(c.getString(1))) return t + " (done)";
                return t;
            }
        } catch (Exception e) {
            Log.w("BoxTodoLink", "query failed", e);
        }
        return null;
    }
}
