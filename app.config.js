const path = require("path");
const { config } = require("dotenv");

// Local .env supplies these for Metro, web, and Netlify. EAS store builds
// receive the same keys from the EAS production environment.
const fileEnv = config({ path: path.resolve(__dirname, ".env") }).parsed || {};

/** Store-facing version + native build number — single source of truth in version.json. */
const appVersionInfo = require("./version.json");
const storeVersion = String(appVersionInfo.version || "1.0.0");
const storeBuildNumber = String(appVersionInfo.build_number || "1");
const storeVersionCode = parseInt(storeBuildNumber, 10) || 1;

function firstNonEmpty(...values) {
  for (const value of values) {
    const trimmed = String(value ?? "").trim();
    if (trimmed) return trimmed;
  }
  return "";
}

/** Native Android Maps SDK key (must match EXPO_PUBLIC_GOOGLE_API_KEY_ANDROID). */
function androidGoogleMapsApiKey() {
  return firstNonEmpty(
    fileEnv.EXPO_PUBLIC_GOOGLE_API_KEY_ANDROID,
    fileEnv.EXPO_PUBLIC_GOOGLE_API_KEY,
    fileEnv.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY,
    fileEnv.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY,
    process.env.EXPO_PUBLIC_GOOGLE_API_KEY_ANDROID,
    process.env.EXPO_PUBLIC_GOOGLE_API_KEY,
    process.env.EXPO_PUBLIC_GOOGLE_PLACES_API_KEY,
    process.env.EXPO_PUBLIC_GOOGLE_MAPS_API_KEY,
  );
}

module.exports = ({ config: expoConfig }) => ({
  expo: {
    owner: "pmarathay",
    name: process.env.EXPO_PUBLIC_APP_NAME,
    slug: process.env.EXPO_PUBLIC_APP_SLUG,
    version: storeVersion,
    orientation: "portrait",
    icon: "./assets/smartlinks360_app_icon.png",
    userInterfaceStyle: "light",
    newArchEnabled: true,

    splash: {
      image: "./assets/smartlinks360_app_icon.png",
      resizeMode: "contain",
      backgroundColor: "#ffffff",
    },

    assetBundlePatterns: ["**/*"],

    ios: {
      supportsTablet: true,
      bundleIdentifier: process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER,

      infoPlist: {
        CFBundleDisplayName: process.env.EXPO_PUBLIC_APP_NAME || "SmartLinks360",
        ITSAppUsesNonExemptEncryption: false,
        CFBundleURLTypes: [
          {
            CFBundleURLSchemes: [process.env.EXPO_PUBLIC_GOOGLE_URL_SCHEME],
            CFBundleURLName: "google",
          },
        ],
        NSLocationWhenInUseUsageDescription: "This app needs access to location to show it on the map.",
        NSLocationAlwaysUsageDescription: "This app needs access to location to show it on the map.",
        NSPhotoLibraryUsageDescription:
          "SmartLinks360 uses your photo library so you can add pictures to your profile and listings. For example, you can choose a headshot from your camera roll as your profile photo, or add product photos to a business offering.",
      },

      config: {
        usesNonExemptEncryption: false,
        googleServicesFile: "./GoogleService-Info.plist",
      },

      usesAppleSignIn: true,
      buildNumber: storeBuildNumber,
      deploymentTarget: "13.0",

      // App Group shared with the Connect QR widget extension (expo-widgets plugin also merges this).
      entitlements: {
        "com.apple.security.application-groups": [
          `group.${process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER}`,
        ],
      },

      // Universal Links — lets an https://everycircle.com/ link open this app directly
      // when it's installed (falls back to Safari/the website otherwise). Only takes
      // effect once everycircle.com hosts /.well-known/apple-app-site-association
      // (Team ID 8V66NC2T37) AND a new native build/store submission goes out —
      // this entitlement can't be delivered via a JS/OTA update.
      associatedDomains: ["applinks:everycircle.com"],
    },

    android: {
      package: process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER,
      versionCode: storeVersionCode,
      googleServicesFile: "./google-services.json",

      adaptiveIcon: {
        foregroundImage: "./assets/smartlinks360_app_icon.png",
        backgroundColor: "#ffffff",
      },

      permissions: ["android.permission.ACCESS_COARSE_LOCATION", "android.permission.ACCESS_FINE_LOCATION", "android.permission.CAMERA"],

      config: {
        googleMaps: {
          apiKey: androidGoogleMapsApiKey(),
        },
      },

      // App Links — Android counterpart to iOS associatedDomains above. autoVerify
      // makes the OS check /.well-known/assetlinks.json on everycircle.com before
      // trusting this app to own the link; without a verified match it silently falls
      // back to opening the URL in the browser instead, so nothing looks "broken",
      // it just behaves like it does today until that file is live and matches.
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [
            {
              scheme: "https",
              host: "everycircle.com",
              path: "/",
            },
            // Chat SMS deep links — must match the "paths" entry added for the
            // same route in the apple-app-site-association file on everycircle.com.
            {
              scheme: "https",
              host: "everycircle.com",
              path: "/chat",
            },
            {
              scheme: "https",
              host: "everycircle.com",
              pathPrefix: "/ec",
            },
            // Connect tab deep link (used by the Android home-screen QR widget).
            {
              scheme: "https",
              host: "everycircle.com",
              path: "/network",
            },
          ],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },

    web: {
      favicon: "./assets/smartlinks360_app_icon.png",
      // bundler: "metro", // Let Expo choose the bundler
    },

    // Google OAuth scheme + everycircle:// for in-app deep links (widget → Connect).
    scheme: [process.env.EXPO_PUBLIC_GOOGLE_URL_SCHEME, "everycircle"].filter(Boolean),

    plugins: [
      [
        "@react-native-google-signin/google-signin",
        {
          iosUrlScheme: process.env.EXPO_PUBLIC_GOOGLE_URL_SCHEME,
        },
      ],

      [
        "expo-build-properties",
        {
          ios: {
            // OPTIONAL:
            // useFrameworks: "static",
          },

          android: {
            compileSdkVersion: 36,
            targetSdkVersion: 36,
            buildToolsVersion: "35.0.0",
            minSdkVersion: 24,
            ndkVersion: "25.1.8937393",
            enableMinifyInReleaseBuilds: true,
            enableShrinkResourcesInReleaseBuilds: true,
            extraProguardRules: `
              -keep class com.facebook.react.** { *; }
              -keep class com.swmansion.reanimated.** { *; }
              -keep class com.swmansion.gesturehandler.** { *; }
              -keep class com.stripe.** { *; }
              -keep class com.google.android.gms.** { *; }
              -keep class com.horcrux.svg.** { *; }
              -dontwarn com.stripe.android.pushProvisioning.**
              -keep class com.stripe.android.pushProvisioning.** { *; }
            `,
          },

          gradleProperties: {
            MAPS_API_KEY: androidGoogleMapsApiKey(),
            "android.builder.sdkDownload": "true",
            // Avoid :app:packageDebug OOM when packaging multi-ABI native libs.
            "org.gradle.jvmargs": "-Xmx4096m -XX:MaxMetaspaceSize=1024m -XX:+HeapDumpOnOutOfMemoryError",
          },
        },
      ],

      [
        "expo-location",
        {
          locationAlwaysAndWhenInUsePermission: "Allow $(PRODUCT_NAME) to use your location.",
        },
      ],

      "expo-dev-client",
      "expo-font",
      "expo-notifications",
      "expo-web-browser",
      "expo-apple-authentication",
      [
        "expo-camera",
        {
          cameraPermission: "Allow $(PRODUCT_NAME) to use the camera to scan QR codes.",
        },
      ],
      [
        "expo-image-picker",
        {
          photosPermission:
            "SmartLinks360 uses your photo library so you can add pictures to your profile and listings. For example, you can choose a headshot from your camera roll as your profile photo, or add product photos to a business offering.",
        },
      ],

      // Android home-screen Connect QR widget (not available in Expo Go — needs a native rebuild).
      [
        "react-native-android-widget",
        {
          widgets: [
            {
              name: "ConnectQr",
              label: "Connect with Me",
              description: "Your Connect QR code for others to scan",
              minWidth: "110dp",
              minHeight: "110dp",
              targetCellWidth: 2,
              targetCellHeight: 2,
              maxResizeWidth: "500dp",
              maxResizeHeight: "400dp",
              resizeMode: "horizontal|vertical",
              previewImage: "./assets/widget-preview/connect-qr.png",
              // OS minimum is 30 minutes; snapshot also refreshes when the app syncs profile.
              updatePeriodMillis: 1800000,
            },
          ],
        },
      ],

      // iOS home-screen Connect QR widget (WidgetKit / expo-widgets — not Expo Go; needs EAS/native rebuild).
      [
        "expo-widgets",
        {
          bundleIdentifier: `${process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER}.widgets`,
          groupIdentifier: `group.${process.env.EXPO_PUBLIC_BUNDLE_IDENTIFIER}`,
          widgets: [
            {
              name: "ConnectQr",
              displayName: "Connect with Me",
              description: "Your Connect QR code for others to scan",
              supportedFamilies: ["systemSmall", "systemMedium", "systemLarge"],
            },
          ],
        },
      ],
    ],

    extra: {
      eas: {
        projectId: process.env.EXPO_PUBLIC_PROJECT_ID,
      },

      androidClientId: process.env.EXPO_PUBLIC_ANDROID_CLIENT_ID_DEBUG || process.env.EXPO_PUBLIC_ANDROID_CLIENT_ID_RELEASE,

      iosClientId: process.env.EXPO_PUBLIC_IOS_CLIENT_ID,

      webClientId: process.env.EXPO_PUBLIC_WEB_CLIENT_ID,

      appleServicesId: process.env.EXPO_PUBLIC_APPLE_SERVICES_ID,

      // ablyApiKey: process.env.EXPO_PUBLIC_ABLY_API_KEY,
    },
  },
});
