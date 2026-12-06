package com.mergen.mehmedoglu;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final String DEFAULT_CHANNEL_ID = "default";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        createDefaultNotificationChannel();
    }

    private void createDefaultNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) {
                return;
            }
            NotificationChannel channel = new NotificationChannel(
                DEFAULT_CHANNEL_ID,
                "Genel Bildirimler",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Sipariş, başvuru ve sistem bildirimleri");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
    }
}
