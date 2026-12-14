package kr.jeonseguard.incheon;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 다른 앱(네이버부동산·직방·다방 등)의 '공유'로 받은 글을 웹 화면에 넘긴다.
 * 앱이 공유로 처음 열리면 getPending()으로, 이미 열려 있으면 'shared' 이벤트로 전달한다.
 */
@CapacitorPlugin(name = "ShareReceiver")
public class ShareReceiverPlugin extends Plugin {
    private String pending;

    @Override
    public void load() {
        pending = take(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String text = take(intent);
        if (text != null) {
            JSObject data = new JSObject();
            data.put("text", text);
            notifyListeners("shared", data, true);
        }
    }

    @PluginMethod
    public void getPending(PluginCall call) {
        JSObject data = new JSObject();
        if (pending != null) data.put("text", pending);
        pending = null;
        call.resolve(data);
    }

    /** 공유 인텐트에서 제목과 본문을 꺼내고, 화면 회전 등으로 다시 처리되지 않게 지운다. */
    private static String take(Intent intent) {
        if (intent == null || !Intent.ACTION_SEND.equals(intent.getAction())) return null;
        String type = intent.getType();
        if (type == null || !type.startsWith("text/")) return null;
        String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_SUBJECT);
        if (text == null && subject == null) return null;
        if (subject == null || (text != null && text.contains(subject))) return text;
        return text == null ? subject : subject + "\n" + text;
    }
}
