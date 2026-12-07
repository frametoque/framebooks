"use client";

/**
 * Prints HTML content silently in the current tab via a hidden iframe.
 * Zero heavy PDF/canvas dependencies so barcode/receipt components stay lightweight.
 */
export function printHtmlViaHiddenIframe(htmlContent: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const oldFrame = document.getElementById("__pos_silent_print_frame");
  if (oldFrame) {
    oldFrame.remove();
  }

  const iframe = document.createElement("iframe");
  iframe.id = "__pos_silent_print_frame";
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("tabindex", "-1");
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "300px";
  iframe.style.height = "300px";
  iframe.style.border = "0";
  iframe.style.opacity = "0";
  iframe.style.pointerEvents = "none";
  iframe.style.zIndex = "-9999";

  let printed = false;
  const triggerPrint = () => {
    if (printed) return;
    printed = true;
    try {
      const win = iframe.contentWindow;
      if (win) {
        win.onafterprint = () => {
          try {
            if (iframe.parentNode) iframe.remove();
          } catch {}
        };
        win.print();
        setTimeout(() => {
          try {
            if (iframe.parentNode) iframe.remove();
          } catch {}
        }, 30000);
      }
    } catch (e) {
      console.error("POS print error:", e);
    }
  };

  iframe.onload = () => {
    setTimeout(triggerPrint, 150);
  };

  iframe.srcdoc = htmlContent;
  document.body.appendChild(iframe);

  setTimeout(triggerPrint, 500);
}
