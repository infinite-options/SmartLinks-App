import { renderConnectQrWidget } from "./ConnectQrWidget";
import { CONNECT_QR_WIDGET_NAME, readConnectQrWidgetSnapshot } from "../utils/connectQrWidget";

/**
 * Headless task handler for react-native-android-widget.
 * @param {import('react-native-android-widget').WidgetTaskHandlerProps} props
 */
export async function widgetTaskHandler(props) {
  const { widgetInfo, widgetAction, renderWidget } = props;

  if (widgetInfo.widgetName !== CONNECT_QR_WIDGET_NAME) {
    return;
  }

  if (widgetAction === "WIDGET_DELETED") {
    return;
  }

  // OPEN_URI on the widget root opens Connect; custom click actions fall through here.
  if (widgetAction === "WIDGET_CLICK") {
    return;
  }

  const snapshot = await readConnectQrWidgetSnapshot();
  renderWidget(renderConnectQrWidget(widgetInfo, snapshot));
}
