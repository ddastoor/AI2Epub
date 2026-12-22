package com.ddastoor.ai2epub;

import android.content.Intent;
import android.os.Bundle;
import com.ddastoor.ai2epub.plugins.EpubDeliveryPlugin;
import com.ddastoor.ai2epub.plugins.GoogleAuthPlugin;
import com.ddastoor.ai2epub.plugins.NativeDatabasePlugin;
import com.ddastoor.ai2epub.plugins.SecureCredentialsPlugin;
import com.ddastoor.ai2epub.plugins.SharedIntentPlugin;
import com.ddastoor.ai2epub.plugins.TextToSpeechPlugin;
import com.ddastoor.ai2epub.plugins.VoiceDictationPlugin;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureCredentialsPlugin.class);
        registerPlugin(NativeDatabasePlugin.class);
        registerPlugin(EpubDeliveryPlugin.class);
        registerPlugin(VoiceDictationPlugin.class);
        registerPlugin(TextToSpeechPlugin.class);
        registerPlugin(SharedIntentPlugin.class);
        registerPlugin(GoogleAuthPlugin.class);
        super.onCreate(savedInstanceState);
        SharedIntentPlugin.handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (!GoogleAuthPlugin.handleOAuthRedirect(intent)) {
            SharedIntentPlugin.handleIncomingIntent(intent);
        }
    }
}
