// Inject borderless input styles and min-width at app startup (web only)
// Ensures styles are in the document before any WebTextInput with borderless renders
if (typeof document !== "undefined" && document.head) {
  // Desktop/tablet only — forcing 360px on phones causes horizontal overflow / “page grows”
  // when the keyboard opens (visual viewport shrinks).
  const MIN_WIDTH_STYLE_ID = "app-min-width-style";
  if (!document.getElementById(MIN_WIDTH_STYLE_ID)) {
    const minWidthStyle = document.createElement("style");
    minWidthStyle.id = MIN_WIDTH_STYLE_ID;
    minWidthStyle.textContent = `
      @media (min-width: 768px) {
        html, body, #root {
          min-width: 360px !important;
        }
      }
    `;
    document.head.appendChild(minWidthStyle);
  }

  // iOS Safari zooms the page when focusing an input/textarea/select with computed
  // font-size < 16px. Keep form controls at least 16px on narrow viewports.
  const IOS_INPUT_ZOOM_STYLE_ID = "app-ios-input-zoom-fix";
  if (!document.getElementById(IOS_INPUT_ZOOM_STYLE_ID)) {
    const zoomStyle = document.createElement("style");
    zoomStyle.id = IOS_INPUT_ZOOM_STYLE_ID;
    zoomStyle.textContent = `
      @media screen and (max-width: 767px) {
        input, textarea, select {
          font-size: 16px !important;
        }
        /* Compact schedule control: keep overlay full-size for tap target; don't inflate layout. */
        input.ec-schedule-datetime-overlay {
          font-size: 16px !important;
          min-width: 0 !important;
          max-width: 100% !important;
        }
      }
    `;
    document.head.appendChild(zoomStyle);
  }

  const BORDERLESS_STYLE_ID = "webtextinput-borderless-style";
  if (!document.getElementById(BORDERLESS_STYLE_ID)) {
    const style = document.createElement("style");
    style.id = BORDERLESS_STYLE_ID;
    style.textContent = `
      input.webtextinput-borderless, textarea.webtextinput-borderless,
      input[data-borderless="true"], textarea[data-borderless="true"] {
        border: none !important;
        border-width: 0 !important;
        box-shadow: none !important;
        -webkit-box-shadow: none !important;
        outline: none !important;
        background: transparent !important;
        -webkit-appearance: none !important;
        -moz-appearance: none !important;
        appearance: none !important;
      }
      input.webtextinput-borderless:focus, textarea.webtextinput-borderless:focus,
      input.webtextinput-borderless:active, textarea.webtextinput-borderless:active,
      input[data-borderless="true"]:focus, input[data-borderless="true"]:active {
        border: none !important;
        box-shadow: none !important;
        outline: none !important;
      }
      input.webtextinput-borderless[type=number]::-webkit-outer-spin-button,
      input.webtextinput-borderless[type=number]::-webkit-inner-spin-button {
        -webkit-appearance: none !important;
        margin: 0 !important;
      }
      input.webtextinput-borderless[type=number] {
        -moz-appearance: textfield !important;
      }
    `;
    document.head.appendChild(style);
  }
}
