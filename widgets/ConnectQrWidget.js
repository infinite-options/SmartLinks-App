"use no memo";

import React from "react";
import { FlexWidget, ImageWidget, SvgWidget, TextWidget } from "react-native-android-widget";

const BRAND = "#1a1a1a";
const MUTED = "#666666";
const SURFACE = "#ffffff";
const ACCENT = "#2a9d8f";

/** Matches App.js linking: Connect → "network" with everycircle:// prefix. */
const OPEN_CONNECT_URI = "everycircle://network";

function openConnectProps() {
  return {
    clickAction: "OPEN_URI",
    clickActionData: { uri: OPEN_CONNECT_URI },
    accessibilityLabel: "Open SmartLinks360 Connect",
  };
}

function Avatar({ photoUrl, firstName, size }) {
  const radius = Math.round(size / 2);
  if (photoUrl) {
    return (
      <ImageWidget
        image={photoUrl}
        imageWidth={size}
        imageHeight={size}
        radius={radius}
        resizeMode='cover'
        style={{ width: size, height: size, marginRight: 6 }}
      />
    );
  }
  return (
    <FlexWidget
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: ACCENT,
        marginRight: 6,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <TextWidget
        text={(firstName || "?").slice(0, 1).toUpperCase()}
        style={{ fontSize: Math.max(11, Math.round(size * 0.42)), color: "#ffffff", fontWeight: "700" }}
      />
    </FlexWidget>
  );
}

function PlaceholderWidget({ width, height }) {
  const pad = Math.max(8, Math.round(Math.min(width, height) * 0.06));
  return (
    <FlexWidget
      {...openConnectProps()}
      style={{
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        width,
        height,
        backgroundColor: SURFACE,
        padding: pad,
        borderRadius: 16,
      }}
    >
      <TextWidget text='Connect with Me' style={{ fontSize: 14, color: BRAND, fontWeight: "700", marginBottom: 8 }} />
      <TextWidget
        text='Open the app to show your Connect QR'
        maxLines={3}
        style={{ fontSize: 12, color: MUTED, textAlign: "center", marginBottom: 8 }}
      />
      <TextWidget text='SmartLinks360' style={{ fontSize: 11, color: MUTED, fontWeight: "600" }} />
    </FlexWidget>
  );
}

/**
 * Vertical layout:
 * 1. Connect with Me
 * 2. QR code
 * 3. Photo + first name (one line)
 * 4. SmartLinks360
 */
function ConnectQrLayout({ width, height, snapshot }) {
  const pad = Math.max(8, Math.round(Math.min(width, height) * 0.04));
  const titleH = 22;
  const identityH = 34;
  const brandH = 18;
  const gap = 4;
  const chrome = pad * 2 + titleH + identityH + brandH + gap * 3;
  const qrSide = Math.max(64, Math.min(width - pad * 2, height - chrome));
  const avatarSize = Math.min(30, Math.max(24, Math.round(identityH * 0.85)));
  const firstName = snapshot.firstName || "";

  return (
    <FlexWidget
      {...openConnectProps()}
      style={{
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "space-between",
        width,
        height,
        backgroundColor: SURFACE,
        padding: pad,
        borderRadius: 16,
      }}
    >
      <TextWidget
        text='Connect with Me'
        maxLines={1}
        truncate='END'
        style={{
          fontSize: width >= 200 ? 14 : 12,
          color: BRAND,
          fontWeight: "700",
          height: titleH,
          textAlign: "center",
        }}
      />

      <SvgWidget svg={snapshot.qrSvg} style={{ width: qrSide, height: qrSide }} />

      <FlexWidget
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          height: identityH,
          width: width - pad * 2,
        }}
      >
        <Avatar photoUrl={snapshot.photoUrl} firstName={firstName} size={avatarSize} />
        <TextWidget
          text={firstName || " "}
          maxLines={1}
          truncate='END'
          style={{ fontSize: 13, color: BRAND, fontWeight: "600" }}
        />
      </FlexWidget>

      <TextWidget
        text='SmartLinks360'
        maxLines={1}
        style={{
          fontSize: 11,
          color: MUTED,
          fontWeight: "600",
          height: brandH,
          textAlign: "center",
        }}
      />
    </FlexWidget>
  );
}

/**
 * @param {{ width: number, height: number }} widgetInfo
 * @param {import('../utils/connectQrWidget').ConnectQrWidgetSnapshot|null} snapshot
 */
export function renderConnectQrWidget(widgetInfo, snapshot) {
  const width = Math.max(1, Number(widgetInfo?.width) || 160);
  const height = Math.max(1, Number(widgetInfo?.height) || 160);

  if (!snapshot?.qrSvg) {
    return <PlaceholderWidget width={width} height={height} />;
  }

  return <ConnectQrLayout width={width} height={height} snapshot={snapshot} />;
}
