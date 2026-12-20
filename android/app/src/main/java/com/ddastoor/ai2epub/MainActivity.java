package com.ddastoor.ai2epub;

import android.os.Bundle;
import com.ddastoor.ai2epub.plugins.EpubDeliveryPlugin;
import com.ddastoor.ai2epub.plugins.NativeDatabasePlugin;
import com.ddastoor.ai2epub.plugins.SecureCredentialsPlugin;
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
        super.onCreate(savedInstanceState);
    }
}
