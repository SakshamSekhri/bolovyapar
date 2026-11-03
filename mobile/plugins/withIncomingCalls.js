const { withAndroidManifest, withAppBuildGradle, withDangerousMod } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

module.exports = function withIncomingCalls(config) {
  config = withAndroidManifest(config, (entry) => {
    const manifest = entry.modResults.manifest;
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    manifest['uses-permission'] ??= [];
    if (!manifest['uses-permission'].some((item) => item.$['android:name'] === 'android.permission.USE_FULL_SCREEN_INTENT')) {
      manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.USE_FULL_SCREEN_INTENT' } });
    }
    const application = manifest.application[0];
    application.service ??= [];
    application.service.push({ $: {
      'android:name': 'expo.modules.notifications.service.ExpoFirebaseMessagingService',
      'tools:node': 'remove'
    } });
    application.service.push({
      $: { 'android:name': '.IncomingCallMessagingService', 'android:exported': 'false' },
      'intent-filter': [{ action: [{ $: { 'android:name': 'com.google.firebase.MESSAGING_EVENT' } }] }]
    });
    application.activity ??= [];
    application.activity.push({ $: {
      'android:name': '.IncomingCallActivity', 'android:exported': 'false',
      'android:showWhenLocked': 'true', 'android:turnScreenOn': 'true'
    } });
    return entry;
  });
  config = withAppBuildGradle(config, (entry) => {
    const dependency = "implementation 'com.google.firebase:firebase-messaging:25.0.1'";
    if (!entry.modResults.contents.includes(dependency)) {
      entry.modResults.contents = entry.modResults.contents.replace(
        'dependencies {', `dependencies {\n    ${dependency}`
      );
    }
    return entry;
  });
  return withDangerousMod(config, ['android', async (entry) => {
    const destination = path.join(entry.modRequest.platformProjectRoot,
      'app', 'src', 'main', 'java', 'com', 'bolovyapar', 'app');
    fs.mkdirSync(destination, { recursive: true });
    for (const file of ['IncomingCallMessagingService.kt', 'IncomingCallActivity.kt']) {
      fs.copyFileSync(path.join(entry.modRequest.projectRoot, 'native-android', file), path.join(destination, file));
    }
    const mainActivity = path.join(destination, 'MainActivity.kt');
    let source = fs.readFileSync(mainActivity, 'utf8');
    if (!source.includes('override fun onNewIntent(intent: Intent)')) {
      source = source.replace('import android.os.Bundle', 'import android.os.Bundle\nimport android.content.Intent');
      source = source.replace('class MainActivity : ReactActivity() {',
        'class MainActivity : ReactActivity() {\n  override fun onNewIntent(intent: Intent) {\n    super.onNewIntent(intent)\n    setIntent(intent)\n  }\n');
      fs.writeFileSync(mainActivity, source);
    }
    return entry;
  }]);
};
