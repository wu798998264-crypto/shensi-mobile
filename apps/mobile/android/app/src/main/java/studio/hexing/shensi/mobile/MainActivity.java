package studio.hexing.shensi.mobile;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ShensiStoragePlugin.class);
        registerPlugin(ShensiSecureVaultPlugin.class);
        registerPlugin(ShensiMetadataPlugin.class);
        registerPlugin(ShensiCloudTransportPlugin.class);
        registerPlugin(ShensiMediaPlugin.class);
        registerPlugin(ShensiCustomApiPlugin.class);
        super.onCreate(savedInstanceState);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            private boolean pending;
            @Override public void handleOnBackPressed() {
                if (pending) return;
                if (getBridge() == null || getBridge().getWebView() == null) {
                    moveTaskToBack(true);
                    return;
                }
                pending = true;
                getBridge().getWebView().evaluateJavascript(
                    "Boolean(document.querySelector('#app')?.navigateBack?.())", result -> {
                        pending = false;
                        if ("false".equals(result)) moveTaskToBack(true);
                    });
            }
        });
    }
}
