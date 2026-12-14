package com.tcw.hrsoftware;

import android.app.Activity;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import android.app.AlertDialog;
import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.location.LocationManager;
import android.provider.Settings;
import android.os.Build;
import android.os.Bundle;
import android.graphics.Insets;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.window.OnBackInvokedDispatcher;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

public class MainActivity extends Activity {
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int NOTIFICATION_PERMISSION_REQUEST = 1002;
    private static final int CAMERA_PERMISSION_REQUEST = 1003;
    private static final int LOCATION_PERMISSION_REQUEST = 1004;
    private GeolocationPermissions.Callback pendingLocationCallback;
    private String pendingLocationOrigin;
    private static final String NOTIFICATION_CHANNEL = "tcw_hr_updates";
    private WebView webView;
    private PhoneBiometric phoneBiometric;
    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingCameraPermission;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        webView = new WebView(this);
        FrameLayout content = new FrameLayout(this);
        content.addView(webView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        if (Build.VERSION.SDK_INT >= 35) {
            content.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }
        setContentView(content);
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::onBackPressed);
        }
        createNotificationChannel();
        requestNotificationPermission();
        webView.addJavascriptInterface(new NativeBridge(), "TCWNative");
        phoneBiometric=new PhoneBiometric(this);
        if("EMPLOYEE".equals(BuildConfig.TCW_APP_MODE)&&WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(webView,"TCWBiometric",Collections.singleton(BuildConfig.TCW_APP_URL),
                (view,message,origin,mainFrame,reply)->{
                    if(mainFrame&&isAppOrigin(origin)&&"https".equalsIgnoreCase(origin.getScheme())&&message.getData()!=null)
                        phoneBiometric.receive(message.getData(),reply);
                });
        }

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false);

        webView.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params){
                if(filePathCallback != null) filePathCallback.onReceiveValue(null);
                filePathCallback = callback;
                Intent intent;
                try { intent = params.createIntent(); }
                catch(Exception error){ filePathCallback = null; return false; }
                try { startActivityForResult(intent, FILE_CHOOSER_REQUEST); return true; }
                catch(ActivityNotFoundException error){ filePathCallback = null; return false; }
            }

            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback){
                runOnUiThread(() -> requestFieldLocation(origin,callback));
            }
            @Override public void onGeolocationPermissionsHidePrompt(){
                if(pendingLocationCallback != null) pendingLocationCallback.invoke(pendingLocationOrigin,false,false);
                pendingLocationCallback=null; pendingLocationOrigin=null;
            }
            @Override public void onPermissionRequest(PermissionRequest request){
                runOnUiThread(() -> {
                    if(!isAppOrigin(request.getOrigin())){ request.deny(); return; }
                    boolean wantsCamera = false;
                    for(String resource : request.getResources()){
                        if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)){ wantsCamera = true; break; }
                    }
                    if(!wantsCamera){ request.deny(); return; }
                    if(Build.VERSION.SDK_INT < 23 || checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED){
                        request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                        return;
                    }
                    if(pendingCameraPermission != null) pendingCameraPermission.deny();
                    pendingCameraPermission = request;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST);
                });
            }
        });

        webView.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request){
                Uri uri = request.getUrl();
                if(isAppOrigin(uri)) return false;
                openExternal(uri);
                return true;
            }
        });

        if(state == null || webView.restoreState(state) == null) webView.loadUrl(BuildConfig.TCW_APP_URL);
    }

    private boolean locationEnabled(){
        LocationManager manager=(LocationManager)getSystemService(LOCATION_SERVICE);
        if(manager==null)return false;
        if(Build.VERSION.SDK_INT>=28)return manager.isLocationEnabled();
        return manager.isProviderEnabled(LocationManager.GPS_PROVIDER)||manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
    }

    private void openAppPermissionSettings(){
        try { startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+getPackageName()))); }
        catch(ActivityNotFoundException ignored) { }
    }

    private void showLocationSettings(boolean deviceOff){
        if(isFinishing()||isDestroyed())return;
        new AlertDialog.Builder(this)
            .setTitle(deviceOff?"Turn on phone location":"Allow precise location")
            .setMessage(deviceOff?"Turn Location on in your phone settings, then return to TCW and retry Check IN.":"Field Check IN needs precise location. Open Permissions → Location, select Allow only while using the app, and turn Use precise location on. Return to TCW and retry Check IN.")
            .setNegativeButton("Cancel",null)
            .setPositiveButton("Open settings",(dialog,which)->{
                if(deviceOff){
                    try { startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); }
                    catch(ActivityNotFoundException ignored) { }
                }else openAppPermissionSettings();
            }).show();
    }

    private void requestFieldLocation(String origin,GeolocationPermissions.Callback callback){
        Uri uri=Uri.parse(origin);
        if(!isAppOrigin(uri)||!"https".equalsIgnoreCase(uri.getScheme())||isFinishing()||isDestroyed()){
            callback.invoke(origin,false,false);return;
        }
        if(!locationEnabled()){
            callback.invoke(origin,false,false);showLocationSettings(true);return;
        }
        // Approximate-only access must not silently satisfy a precise field check-in.
        if(checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED){
            callback.invoke(origin,true,false);return;
        }
        if(pendingLocationCallback!=null){callback.invoke(origin,false,false);return;}
        boolean asked=getPreferences(MODE_PRIVATE).getBoolean("field_location_asked",false);
        boolean approximate=checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)==PackageManager.PERMISSION_GRANTED;
        if(asked&&!approximate&&!shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)){
            callback.invoke(origin,false,false);showLocationSettings(false);return;
        }
        pendingLocationCallback=callback;pendingLocationOrigin=origin;
        getPreferences(MODE_PRIVATE).edit().putBoolean("field_location_asked",true).apply();
        // Android 12+ requires both permissions in the same runtime request.
        requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION,Manifest.permission.ACCESS_COARSE_LOCATION},LOCATION_PERMISSION_REQUEST);
    }

    private void createNotificationChannel(){
        NotificationManager manager=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
        if(manager==null)return;
        NotificationChannel channel=new NotificationChannel(NOTIFICATION_CHANNEL,"TCW HR notifications",NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("HR alerts, approvals and software updates");
        manager.createNotificationChannel(channel);
    }

    private void requestNotificationPermission(){
        if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED){
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},NOTIFICATION_PERMISSION_REQUEST);
        }
    }

    private void showNativeNotification(String title,String body,String url,String tag){
        runOnUiThread(()->{
            if(Build.VERSION.SDK_INT>=33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED)return;
            Intent intent=new Intent(this,MainActivity.class);
            intent.setData(Uri.parse(isAppOrigin(Uri.parse(url))?url:BuildConfig.TCW_APP_URL+"/notifications"));
            intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pending=PendingIntent.getActivity(this,Math.abs((tag+url).hashCode()),intent,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
            Notification notification=new Notification.Builder(this,NOTIFICATION_CHANNEL)
                .setSmallIcon(com.tcw.hrsoftware.R.drawable.tcw_notification)
                .setContentTitle(title==null||title.isEmpty()?"TCW HR Software":title)
                .setContentText(body==null?"":body)
                .setStyle(new Notification.BigTextStyle().bigText(body==null?"":body))
                .setAutoCancel(true)
                .setContentIntent(pending)
                .build();
            NotificationManager manager=(NotificationManager)getSystemService(NOTIFICATION_SERVICE);
            if(manager!=null)manager.notify(Math.abs(tag.hashCode()),notification);
        });
    }

    private class NativeBridge {
        @JavascriptInterface public void showNotification(String title,String body,String url,String tag){
            String target=url==null||url.isEmpty()?BuildConfig.TCW_APP_URL+"/notifications":url;
            if(target.startsWith("/"))target=BuildConfig.TCW_APP_URL.replaceAll("/$","")+target;
            showNativeNotification(title,body,target,tag==null?"tcw":tag);
        }

        @JavascriptInterface public String getAppMode(){
            return BuildConfig.TCW_APP_MODE;
        }

        @JavascriptInterface public boolean isEmployeeApp(){
            return "EMPLOYEE".equals(BuildConfig.TCW_APP_MODE);
        }

        @JavascriptInterface public String getAppVersion(){return BuildConfig.VERSION_NAME;}

        @JavascriptInterface public void openLocationSettings(){
            runOnUiThread(()->{
                if(webView!=null&&webView.getUrl()!=null&&isAppOrigin(Uri.parse(webView.getUrl()))) {
                    if(locationEnabled())openAppPermissionSettings();else showLocationSettings(true);
                }
            });
        }
    }

    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);
        Uri target=intent.getData();
        if(target!=null&&webView!=null&&isAppOrigin(target))webView.loadUrl(target.toString());
    }

    private boolean isAppOrigin(Uri uri){
        Uri home = Uri.parse(BuildConfig.TCW_APP_URL);
        String homeScheme = home.getScheme(), uriScheme = uri.getScheme();
        String homeHost = home.getHost(), uriHost = uri.getHost();
        if(homeScheme == null || homeHost == null || uriScheme == null || uriHost == null) return false;
        return homeScheme.equalsIgnoreCase(uriScheme)
            && homeHost.equalsIgnoreCase(uriHost)
            && normalizedPort(home) == normalizedPort(uri);
    }

    private int normalizedPort(Uri uri){
        if(uri.getPort() != -1) return uri.getPort();
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : "http".equalsIgnoreCase(uri.getScheme()) ? 80 : -1;
    }

    private void openExternal(Uri uri){
        String scheme = uri.getScheme();
        if(scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https") || scheme.equalsIgnoreCase("mailto") || scheme.equalsIgnoreCase("tel"))) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); }
        catch(ActivityNotFoundException ignored) { }
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults){
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if(requestCode == LOCATION_PERMISSION_REQUEST && pendingLocationCallback != null){
            boolean granted=checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION)==PackageManager.PERMISSION_GRANTED;
            GeolocationPermissions.Callback callback=pendingLocationCallback;String origin=pendingLocationOrigin;
            pendingLocationCallback=null;pendingLocationOrigin=null;
            callback.invoke(origin,granted&&locationEnabled(),false);
            if(!granted)showLocationSettings(false);
        }
        if(requestCode == CAMERA_PERMISSION_REQUEST && pendingCameraPermission != null){
            PermissionRequest request = pendingCameraPermission;
            pendingCameraPermission = null;
            if(grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED){
                request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                request.deny();
            }
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data){
        if(requestCode == FILE_CHOOSER_REQUEST){
            if(filePathCallback != null){
                filePathCallback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(resultCode, data));
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override protected void onSaveInstanceState(Bundle outState){
        if(webView != null) webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override public void onBackPressed(){
        if(webView != null && webView.canGoBack()) webView.goBack(); else super.onBackPressed();
    }

    @Override protected void onStop(){
        if(phoneBiometric!=null)phoneBiometric.cancel();
        super.onStop();
    }

    @Override protected void onDestroy(){
        if(phoneBiometric!=null)phoneBiometric.cancel();
        if(pendingLocationCallback != null){ pendingLocationCallback.invoke(pendingLocationOrigin,false,false); pendingLocationCallback=null; pendingLocationOrigin=null; }
        if(filePathCallback != null){ filePathCallback.onReceiveValue(null); filePathCallback = null; }
        if(pendingCameraPermission != null){ pendingCameraPermission.deny(); pendingCameraPermission = null; }
        if(webView != null){ webView.stopLoading(); webView.destroy(); webView = null; }
        super.onDestroy();
    }
}
