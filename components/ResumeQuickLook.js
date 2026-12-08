/**
 * Resume previews for PDF and Word (.docx): a small thumbnail and a full-size quick look.
 * Nothing is downloaded. Files are shown inline, either from the user's own device (just
 * uploaded) or from a short-lived private link (saved resume).
 *
 * Web:     PDFs are drawn with pdf.js (Mozilla's PDF renderer, loaded from cdnjs on first use) so
 *          every page fits the space exactly, on laptops and phone browsers alike: the thumbnail
 *          is the whole first page, and the quick look shows all pages at the window's width.
 *          Phone browsers ignore "fit to width" in their built-in PDF viewer, which is why it isn't
 *          used anymore, except as a fallback if pdf.js can't load. Word files are drawn with
 *          docx-preview, scaled to fit like a printed page.
 *          (Saved files are read from S3, which needs CORS to allow the app's site.)
 * iOS:     the system web view shows both formats.
 * Android: its web view can't show either, so the screen opens the phone's viewer instead.
 */
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Platform, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";

const DOCX_PAGE_WIDTH = 816; // a US Letter page at 96 dpi
const THUMB = { width: 90, height: 116 };
const QUICK_LOOK_MAX_WIDTH = 680; // the preview window, a bit narrower than a full page
const PAGE_GAP = 24; // grey space around the page

const pdfViewerUrl = (url) => `${url}#toolbar=0&navpanes=0&view=FitH`; // fallback only

// ---------------------------------------------------------------- PDFs with pdf.js (web)
const PDFJS_BASE = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174";
let pdfjsPromise = null;

// Loads pdf.js once, from cdnjs (no npm package or bundler setup needed).
function loadPdfJs() {
  if (typeof window === "undefined") return Promise.reject(new Error("pdf.js needs a browser"));
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (!pdfjsPromise) {
    pdfjsPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = `${PDFJS_BASE}/pdf.min.js`;
      script.async = true;
      script.onload = () => {
        const lib = window.pdfjsLib;
        if (!lib) return reject(new Error("pdf.js didn't load"));
        lib.GlobalWorkerOptions.workerSrc = `${PDFJS_BASE}/pdf.worker.min.js`;
        resolve(lib);
      };
      script.onerror = () => {
        pdfjsPromise = null; // try again next time
        reject(new Error("Couldn't load pdf.js"));
      };
      document.head.appendChild(script);
    });
  }
  return pdfjsPromise;
}

async function openPdf(url) {
  const lib = await loadPdfJs();
  return lib.getDocument({ url }).promise;
}

// Draws one page into a canvas exactly `cssWidth` wide, sharp on high-resolution screens.
async function drawPage(pdf, pageNumber, canvas, cssWidth) {
  const page = await pdf.getPage(pageNumber);
  const scale = cssWidth / page.getViewport({ scale: 1 }).width;
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const viewport = page.getViewport({ scale: scale * ratio });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${Math.floor(viewport.height / ratio)}px`;
  await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
}

// The whole first page, scaled to the thumbnail's width.
function PdfThumb({ url, onError }) {
  const ref = useRef(null);
  useEffect(() => {
    let cancelled = false;
    let pdf = null;
    openPdf(url)
      .then(async (doc) => {
        pdf = doc;
        if (!cancelled && ref.current) await drawPage(doc, 1, ref.current, THUMB.width);
      })
      .catch(() => !cancelled && onError?.());
    return () => {
      cancelled = true;
      pdf?.destroy?.();
    };
  }, [url]);
  return <canvas ref={ref} style={{ display: "block", width: THUMB.width }} />;
}

// Every page, each fit to `width`, stacked with a little grey space between them.
function PdfPages({ url, width, onPages, onReady, onError }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!width) return undefined;
    let cancelled = false;
    let pdf = null;
    (async () => {
      try {
        pdf = await openPdf(url);
        if (cancelled || !ref.current) return;
        onPages?.(pdf.numPages);
        ref.current.innerHTML = "";
        for (let n = 1; n <= pdf.numPages; n += 1) {
          if (cancelled || !ref.current) return;
          const canvas = document.createElement("canvas");
          Object.assign(canvas.style, {
            display: "block",
            margin: n > 1 ? `${PAGE_GAP}px auto 0` : "0 auto",
            background: "#fff",
            boxShadow: "0 1px 4px rgba(0, 0, 0, 0.15)",
          });
          ref.current.appendChild(canvas);
          await drawPage(pdf, n, canvas, width);
          if (n === 1) onReady?.();
        }
      } catch (e) {
        if (!cancelled) onError?.();
      }
    })();
    return () => {
      cancelled = true;
      pdf?.destroy?.();
    };
  }, [url, width]);
  return <div ref={ref} />;
}

// Smoother, crisper text in the browser.
const SMOOTH_TEXT = { WebkitFontSmoothing: "antialiased", MozOsxFontSmoothing: "grayscale", textRendering: "optimizeLegibility" };

// Draws a .docx file into a <div> (web only).
async function renderDocxInto(container, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load the file (HTTP ${res.status})`);
  const buffer = await res.arrayBuffer();
  const { renderAsync } = await import("docx-preview");
  container.innerHTML = "";
  await renderAsync(buffer, container, undefined, { inWrapper: false, breakPages: true, renderHeaders: true, renderFooters: true });
}

// zoom shrinks the whole page (text, spacing, and layout) evenly, like viewing a printed page.
function DocxView({ url, zoom = 1, onReady, onError }) {
  const ref = useRef(null);
  useEffect(() => {
    let cancelled = false;
    if (ref.current && url) {
      renderDocxInto(ref.current, url)
        .then(() => !cancelled && onReady?.())
        .catch((e) => {
          if (cancelled) return;
          console.warn("Word preview failed:", e);
          onError?.(e);
        });
    }
    return () => {
      cancelled = true;
    };
  }, [url]);
  return (
    <div
      ref={ref}
      style={{ width: DOCX_PAGE_WIDTH, zoom, background: "#fff", pointerEvents: zoom < 0.5 ? "none" : "auto", ...SMOOTH_TEXT }}
    />
  );
}

/** First-page thumbnail. Falls back to a document icon when a preview isn't possible. */
export function ResumeThumbnail({ file, darkMode = false }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [file?.previewUrl]);

  if (Platform.OS === "web" && file?.previewUrl && !failed) {
    if (file.isPdf) {
      return (
        <div
          style={{
            ...THUMB,
            overflow: "hidden",
            background: "#fff",
            borderRadius: 4,
            border: "1px solid #ddd",
            boxSizing: "border-box",
            pointerEvents: "none",
          }}
        >
          <PdfThumb url={file.previewUrl} onError={() => setFailed(true)} />
        </div>
      );
    }
    return (
      <div style={{ ...THUMB, overflow: "hidden", background: "#fff", borderRadius: 4, border: "1px solid #ddd" }}>
        <DocxView url={file.previewUrl} zoom={THUMB.width / DOCX_PAGE_WIDTH} onError={() => setFailed(true)} />
      </div>
    );
  }
  return (
    <View style={{ ...THUMB, borderRadius: 4, alignItems: "center", justifyContent: "center", backgroundColor: darkMode ? "#333" : "#f2f2f2" }}>
      <Ionicons name='document-text-outline' size={36} color='#9C45F7' />
      <Text style={{ marginTop: 4, fontSize: 11, color: darkMode ? "#aaa" : "#666" }}>{file?.isPdf ? "PDF" : "DOCX"}</Text>
    </View>
  );
}

/** Full-size preview inside the app. Shown while `url` is set. */
export function ResumeQuickLook({ url, file, onClose, darkMode = false }) {
  const [status, setStatus] = useState("loading"); // loading | ready | failed
  const [bodyWidth, setBodyWidth] = useState(0);
  const [pages, setPages] = useState(0);
  const [pdfFallback, setPdfFallback] = useState(false); // pdf.js couldn't load: use the browser's viewer
  useEffect(() => {
    setStatus(Platform.OS === "web" ? "loading" : "ready");
    setPages(0);
    setPdfFallback(false);
  }, [url]);

  // Android WebView cannot render PDF/DOCX inline — hand off to the system viewer.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!url || Platform.OS !== "android") return undefined;
    let cancelled = false;
    (async () => {
      try {
        await Linking.openURL(url);
      } catch (e) {
        console.warn("ResumeQuickLook - Android open failed:", e?.message || e);
      } finally {
        if (!cancelled) onCloseRef.current?.();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);

  if (!url || Platform.OS === "android") return null;

  // Shrink the page to fit the window (never enlarge it).
  const pageZoom = bodyWidth ? Math.min(1, (bodyWidth - PAGE_GAP * 2) / DOCX_PAGE_WIDTH) : 1;
  const textColor = darkMode ? "#fff" : "#000";
  let body;
  if (Platform.OS === "web" && file?.isPdf && pdfFallback) {
    body = <iframe title='Resume' src={pdfViewerUrl(url)} style={{ flex: 1, width: "100%", border: "none", background: "#fff" }} />;
  } else if (Platform.OS === "web" && file?.isPdf) {
    // Every page fit to the window's width, like a document preview.
    const pageWidth = bodyWidth ? Math.min(DOCX_PAGE_WIDTH, bodyWidth - PAGE_GAP * 2) : 0;
    body = (
      <View style={{ flex: 1 }} onLayout={(e) => setBodyWidth(e.nativeEvent.layout.width)}>
        <div style={{ height: "100%", overflow: "auto", background: darkMode ? "#2a2a2a" : "#eceff1", padding: PAGE_GAP, boxSizing: "border-box" }}>
          <PdfPages
            url={url}
            width={pageWidth}
            onPages={setPages}
            onReady={() => setStatus("ready")}
            onError={() => {
              setPdfFallback(true);
              setStatus("ready");
            }}
          />
        </div>
      </View>
    );
  } else if (Platform.OS === "web") {
    body =
      status === "failed" ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
          <Text style={{ color: textColor, textAlign: "center" }}>This preview couldn't load. Please try again in a moment.</Text>
        </View>
      ) : (
        <View style={{ flex: 1 }} onLayout={(e) => setBodyWidth(e.nativeEvent.layout.width)}>
          <div style={{ height: "100%", overflow: "auto", background: darkMode ? "#2a2a2a" : "#eceff1", padding: PAGE_GAP, boxSizing: "border-box" }}>
            <div
              style={{
                width: DOCX_PAGE_WIDTH * pageZoom,
                margin: "0 auto",
                background: "#fff",
                boxShadow: "0 1px 4px rgba(0, 0, 0, 0.15)",
              }}
            >
              <DocxView url={url} zoom={pageZoom} onReady={() => setStatus("ready")} onError={() => setStatus("failed")} />
            </div>
          </div>
        </View>
      );
  } else {
    // iOS: the system web view shows PDFs and Word files.
    const { WebView } = require("react-native-webview");
    body = (
      <WebView
        source={{ uri: url }}
        style={{ flex: 1 }}
        originWhitelist={["*"]}
        allowFileAccess
        allowingReadAccessToURL={url.startsWith("file:") ? url : undefined}
      />
    );
  }

  return (
    <Modal visible transparent animationType='fade' onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: "center", alignItems: "center", padding: 16 }}>
        <View
          style={{
            width: "100%",
            maxWidth: QUICK_LOOK_MAX_WIDTH,
            height: "90%",
            borderRadius: 10,
            overflow: "hidden",
            backgroundColor: darkMode ? "#1e1e1e" : "#fff",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingVertical: 10,
              paddingHorizontal: 14,
              borderBottomWidth: 1,
              borderBottomColor: darkMode ? "#333" : "#e5e5e5",
            }}
          >
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: "600", color: textColor }}>
                {file?.name || "Resume"}
              </Text>
              {pages > 0 && (
                <Text style={{ fontSize: 12, color: darkMode ? "#aaa" : "#666" }}>
                  {pages} {pages === 1 ? "page" : "pages"}
                </Text>
              )}
            </View>
            <TouchableOpacity onPress={onClose} accessibilityLabel='Close preview' style={{ padding: 4 }}>
              <Ionicons name='close' size={22} color={textColor} />
            </TouchableOpacity>
          </View>
          {body}
          {status === "loading" && (
            <View style={{ position: "absolute", top: 70, left: 0, right: 0, alignItems: "center" }}>
              <ActivityIndicator size='large' color='#9C45F7' />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}