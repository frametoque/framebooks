"use client";

import React, { useEffect, useRef, useState, useCallback } from "react";
import { X, RefreshCw, AlertCircle, CheckCircle2, Zap, ZapOff, SwitchCamera } from "lucide-react";
import {
  MultiFormatReader,
  BarcodeFormat,
  DecodeHintType,
  RGBLuminanceSource,
  BinaryBitmap,
  GlobalHistogramBinarizer,
  HybridBinarizer,
} from "@zxing/library";

interface CameraScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
  title?: string;
  continuous?: boolean;
  overlayMode?: "fixed" | "section";
  scanMode?: "barcode" | "qr";
}

const ONE_D_ZXING_FORMATS = [
  BarcodeFormat.CODE_128,
  BarcodeFormat.EAN_13,
  BarcodeFormat.EAN_8,
  BarcodeFormat.UPC_A,
  BarcodeFormat.UPC_E,
  BarcodeFormat.CODE_39,
  BarcodeFormat.CODE_93,
  BarcodeFormat.ITF,
  BarcodeFormat.CODABAR,
];

const ONE_D_NATIVE_FORMATS = [
  "code_128",
  "ean_13",
  "ean_8",
  "upc_a",
  "upc_e",
  "code_39",
  "code_93",
  "itf",
  "codabar",
];

/**
 * Convert RGBA pixel data into contrast-stretched 1-byte-per-pixel luminance for ZXing.
 * Stretching low-contrast webcam frames drastically improves 1D barcode recognition.
 */
function rgbaToStretchedLuminance(rgba: Uint8ClampedArray, pixelCount: number): Uint8ClampedArray {
  const lum = new Uint8ClampedArray(pixelCount);
  let min = 255;
  let max = 0;

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    // Fast integer approximation of Rec.601 luma
    const y = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    lum[i] = y;
    if (y < min) min = y;
    if (y > max) max = y;
  }

  const range = max - min;
  // Stretch contrast whenever frame dynamic range is narrow but not flat
  if (range > 18 && range < 210) {
    const scale = 255 / range;
    for (let i = 0; i < pixelCount; i++) {
      const val = (lum[i] - min) * scale;
      lum[i] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }

  return lum;
}

/**
 * Rotate a 1-byte-per-pixel luminance buffer 90 degrees clockwise for vertical barcode passes.
 */
function rotateLuminance90(lum: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const rotated = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) {
    const rowOffset = y * width;
    const dstX = height - 1 - y;
    for (let x = 0; x < width; x++) {
      rotated[x * height + dstX] = lum[rowOffset + x];
    }
  }
  return rotated;
}

function tryZxingDecode(
  reader: MultiFormatReader,
  luminances: Uint8ClampedArray,
  width: number,
  height: number
): string | null {
  const source = new RGBLuminanceSource(luminances, width, height);
  try {
    const res = reader.decodeWithState(new BinaryBitmap(new GlobalHistogramBinarizer(source)));
    const txt = res?.getText();
    if (txt) return txt;
  } catch {
    // Not found with GlobalHistogramBinarizer - try HybridBinarizer
  }

  try {
    const res = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(source)));
    const txt = res?.getText();
    if (txt) return txt;
  } catch {
    // Not found in this pass
  }

  return null;
}

export function CameraScannerModal({
  isOpen,
  onClose,
  onDetected,
  title = "Point Camera at Barcode",
  continuous = true,
  overlayMode = "fixed",
  scanMode = "barcode",
}: CameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zxingReaderRef = useRef<MultiFormatReader | null>(null);
  const nativeDetectorRef = useRef<any>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const lastScanRef = useRef<{ code: string; time: number } | null>(null);
  const isMountedRef = useRef(false);
  const tickCountRef = useRef(0);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const onDetectedRef = useRef(onDetected);
  onDetectedRef.current = onDetected;

  const [errorMsg, setErrorMsg] = useState("");
  const [torchOn, setTorchOn] = useState(false);
  const [hasTorch, setHasTorch] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [scannedCount, setScannedCount] = useState(0);
  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);
  const [isFlashing, setIsFlashing] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const activeDeviceIdRef = useRef<string | null>(null);
  const [requestedDeviceId, setRequestedDeviceId] = useState<string | null>(null);

  const handleDetection = useCallback(
    (code: string) => {
      const clean = code.trim();
      if (!clean || !isMountedRef.current) return;

      const now = Date.now();
      // Debounce: prevent duplicate scan of identical barcode within 1800ms, allow distinct items after 350ms
      if (lastScanRef.current) {
        const isSameCode = lastScanRef.current.code.toLowerCase() === clean.toLowerCase();
        const elapsed = now - lastScanRef.current.time;
        if (isSameCode && elapsed < 1800) {
          return;
        }
        if (elapsed < 350) {
          return;
        }
      }

      lastScanRef.current = { code: clean, time: now };
      setLastScannedCode(clean);
      setScannedCount((prev) => prev + 1);
      setIsFlashing(true);
      setTimeout(() => setIsFlashing(false), 400);

      onDetectedRef.current(clean);

      if (!continuous) {
        if (scanTimerRef.current) {
          window.clearTimeout(scanTimerRef.current);
          scanTimerRef.current = null;
        }
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
        }
        setTimeout(() => {
          onCloseRef.current();
        }, 350);
      }
    },
    [continuous]
  );

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (zxingReaderRef.current) {
      try {
        zxingReaderRef.current.reset();
      } catch {}
      zxingReaderRef.current = null;
    }
    nativeDetectorRef.current = null;

    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setTorchOn(false);
    setHasTorch(false);
  }, []);

  const startCamera = useCallback(
    async (preferredDeviceId?: string | null) => {
      stopCamera();
      setErrorMsg("");

      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw new Error("Camera API is not supported on this browser or connection.");
        }

        const videoConstraints: MediaTrackConstraints = preferredDeviceId
          ? {
              deviceId: { exact: preferredDeviceId },
              width: { ideal: 1280, min: 640 },
              height: { ideal: 720, min: 480 },
              frameRate: { ideal: 30, max: 30 },
            }
          : {
              facingMode: { ideal: "environment" },
              width: { ideal: 1280, min: 640 },
              height: { ideal: 720, min: 480 },
              frameRate: { ideal: 30, max: 30 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints });

        if (!isMountedRef.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;

        const activeTrackSettings = stream.getVideoTracks()[0]?.getSettings?.();
        if (activeTrackSettings?.deviceId) {
          activeDeviceIdRef.current = activeTrackSettings.deviceId;
        }

        // Populate available cameras after permission is granted (without triggering restart)
        navigator.mediaDevices
          .enumerateDevices()
          .then((allDevices) => {
            if (!isMountedRef.current) return;
            const cams = allDevices.filter((d) => d.kind === "videoinput");
            setVideoDevices(cams);
          })
          .catch(() => {});

        const videoEl = videoRef.current;
        if (!videoEl) return;

        videoEl.srcObject = stream;
        await videoEl.play();

        if (!isMountedRef.current) return;

        // Request continuous autofocus and detect torch capability
        const track = stream.getVideoTracks()[0];
        if (track) {
          const caps = (track.getCapabilities ? track.getCapabilities() : {}) as any;
          if (caps?.torch) {
            setHasTorch(true);
          }
          if (Array.isArray(caps?.focusMode) && caps.focusMode.includes("continuous")) {
            try {
              await track.applyConstraints({
                advanced: [{ focusMode: "continuous" } as any],
              });
            } catch {}
          }
        }

        // Initialize native BarcodeDetector once (if supported in browser)
        const BarcodeDetectorClass = (window as any).BarcodeDetector;
        if (BarcodeDetectorClass) {
          try {
            const targetFormats =
              scanMode === "qr" ? ["qr_code"] : ONE_D_NATIVE_FORMATS;
            let supported: string[] = targetFormats;
            if (typeof BarcodeDetectorClass.getSupportedFormats === "function") {
              const browserFormats: string[] = await BarcodeDetectorClass.getSupportedFormats();
              supported = targetFormats.filter((f) => browserFormats.includes(f));
            }
            if (supported.length > 0) {
              nativeDetectorRef.current = new BarcodeDetectorClass({ formats: supported });
            }
          } catch {
            nativeDetectorRef.current = null;
          }
        }

        // Initialize ZXing MultiFormatReader once with strict 1D/QR format hints (omit TRY_HARDER to avoid main-thread stalls)
        const hints = new Map();
        hints.set(
          DecodeHintType.POSSIBLE_FORMATS,
          scanMode === "qr" ? [BarcodeFormat.QR_CODE] : ONE_D_ZXING_FORMATS
        );
        const reader = new MultiFormatReader();
        reader.setHints(hints);
        zxingReaderRef.current = reader;

        if (!canvasRef.current) {
          canvasRef.current = document.createElement("canvas");
        }

        // Lightweight scan loop: hardware BarcodeDetector (~160ms) + single-pass cropped-ROI ZXing fallback
        const runScanTick = async () => {
          if (!isMountedRef.current) return;

          const v = videoRef.current;
          const hasNative = Boolean(nativeDetectorRef.current);
          let foundInTick = false;

          if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            tickCountRef.current += 1;
            const tick = tickCountRef.current;

            // 1. Hardware-accelerated native BarcodeDetector pass (off main thread)
            if (nativeDetectorRef.current) {
              try {
                const detected = await nativeDetectorRef.current.detect(v);
                if (isMountedRef.current && Array.isArray(detected) && detected.length > 0) {
                  const val = detected[0]?.rawValue;
                  if (val) {
                    foundInTick = true;
                    handleDetection(val);
                  }
                }
              } catch {}
            }

            // 2. ZXing cropped-ROI pass: runs every tick if no native detector, or every 3rd tick as fallback
            const shouldRunZxing = !foundInTick && (!hasNative || tick % 3 === 0);
            const zxing = zxingReaderRef.current;
            const canvas = canvasRef.current;
            if (shouldRunZxing && isMountedRef.current && zxing && canvas) {
              const vw = v.videoWidth;
              const vh = v.videoHeight;

              const roiW = scanMode === "qr" ? Math.round(vw * 0.65) : Math.round(vw * 0.84);
              const roiH = scanMode === "qr" ? Math.round(vh * 0.65) : Math.round(vh * 0.44);
              const roiX = Math.max(0, Math.floor((vw - roiW) / 2));
              const roiY = Math.max(0, Math.floor((vh - roiH) / 2));

              // Compact ~560px target width keeps canvas copy + luminance decode under ~2ms
              const targetW = Math.min(560, Math.max(360, roiW));
              const targetH = Math.max(96, Math.round((roiH / roiW) * targetW));

              canvas.width = targetW;
              canvas.height = targetH;
              const ctx = canvas.getContext("2d", { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(v, roiX, roiY, roiW, roiH, 0, 0, targetW, targetH);
                const imgData = ctx.getImageData(0, 0, targetW, targetH);
                const lum = rgbaToStretchedLuminance(imgData.data, targetW * targetH);

                // Single fast binarizer per tick (GlobalHistogramBinarizer for 1D, HybridBinarizer on alternating ticks)
                const source = new RGBLuminanceSource(lum, targetW, targetH);
                let decoded: string | null = null;
                try {
                  const binarizer =
                    scanMode === "qr" || tick % 4 === 0
                      ? new HybridBinarizer(source)
                      : new GlobalHistogramBinarizer(source);
                  const res = zxing.decodeWithState(new BinaryBitmap(binarizer));
                  decoded = res?.getText() || null;
                } catch {}

                // Occasional 90-degree pass for vertically held barcodes
                if (!decoded && tick % 6 === 0) {
                  const rotated = rotateLuminance90(lum, targetW, targetH);
                  decoded = tryZxingDecode(zxing, rotated, targetH, targetW);
                }

                if (decoded && isMountedRef.current) {
                  foundInTick = true;
                  handleDetection(decoded);
                }
              }
            }
          }

          if (isMountedRef.current) {
            const nextDelay = foundInTick ? 360 : hasNative ? 160 : 220;
            scanTimerRef.current = window.setTimeout(runScanTick, nextDelay);
          }
        };

        scanTimerRef.current = window.setTimeout(runScanTick, 120);
      } catch (err: any) {
        console.warn("Camera init failed:", err);
        setErrorMsg(err?.message || "Unable to access camera. Please grant camera permission.");
      }
    },
    [handleDetection, scanMode, stopCamera]
  );

  useEffect(() => {
    isMountedRef.current = isOpen;

    if (!isOpen) {
      stopCamera();
      setScannedCount(0);
      setLastScannedCode(null);
      return;
    }

    startCamera(requestedDeviceId);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCloseRef.current();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener("keydown", handleKeyDown);
      stopCamera();
    };
  }, [isOpen, startCamera, stopCamera, requestedDeviceId]);

  const toggleTorch = async () => {
    if (!streamRef.current) return;
    const track = streamRef.current.getVideoTracks()[0];
    if (track) {
      try {
        const nextState = !torchOn;
        await track.applyConstraints({
          advanced: [{ torch: nextState } as any],
        });
        setTorchOn(nextState);
      } catch {}
    }
  };

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) return;
    const currentId = requestedDeviceId || activeDeviceIdRef.current;
    const currentIdx = videoDevices.findIndex((d) => d.deviceId === currentId);
    const nextIdx = (currentIdx + 1) % videoDevices.length;
    setRequestedDeviceId(videoDevices[nextIdx].deviceId);
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    handleDetection(manualCode);
    setManualCode("");
  };

  if (!isOpen) return null;

  return (
    <div
      className={
        overlayMode === "section"
          ? "absolute inset-0 z-40 flex items-start justify-center p-2.5 sm:p-3.5 bg-black/80 overflow-y-auto animate-in fade-in duration-150"
          : "fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/85 animate-in fade-in duration-150"
      }
      onClick={onClose}
    >
      <div
        className={`bg-card border border-border rounded-3xl w-full max-w-md shadow-2xl overflow-hidden flex flex-col relative ring-1 ring-border/50 ${
          overlayMode === "section" ? "shrink-0" : "my-auto"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border bg-black/5 dark:bg-white/5">
          <div>
            <h3 className="text-base font-bold text-foreground">{title}</h3>
          </div>
          <div className="flex items-center gap-1.5">
            {videoDevices.length > 1 && (
              <button
                type="button"
                onClick={handleSwitchCamera}
                className="p-1.5 text-gray-400 hover:text-foreground rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
                title="Switch camera"
              >
                <SwitchCamera className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-gray-400 hover:text-foreground rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition-colors cursor-pointer"
              title="Close scanner (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Video Viewport */}
        <div
          className={`relative w-full aspect-4/3 bg-black flex items-center justify-center overflow-hidden transition-all duration-200 ${
            isFlashing ? "ring-4 ring-emerald-400" : ""
          }`}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            className="w-full h-full object-cover"
          />

          {/* Scanner Overlay / Aim Target */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none p-6">
            <div
              className={`relative ${
                scanMode === "qr" ? "w-56 h-56" : "w-[86%] max-w-[320px] h-36"
              } border-2 rounded-2xl overflow-hidden transition-colors ${
                isFlashing ? "border-emerald-400 bg-emerald-500/10" : "border-brand-500/60"
              }`}
            >
              {/* Corner brackets */}
              <div className="absolute top-0 left-0 w-5 h-5 border-t-3 border-l-3 border-brand-500 rounded-tl-lg" />
              <div className="absolute top-0 right-0 w-5 h-5 border-t-3 border-r-3 border-brand-500 rounded-tr-lg" />
              <div className="absolute bottom-0 left-0 w-5 h-5 border-b-3 border-l-3 border-brand-500 rounded-bl-lg" />
              <div className="absolute bottom-0 right-0 w-5 h-5 border-b-3 border-r-3 border-brand-500 rounded-br-lg" />

              {/* Animated Laser Scanning Line */}
              <div className="absolute top-0 left-0 right-0 h-0.5 bg-brand-500 shadow-[0_0_8px_#00E35B] animate-[scan_2s_ease-in-out_infinite]" />
            </div>
          </div>

          {/* Live Scanned Counter / Feedback */}
          {lastScannedCode && (
            <div className="absolute inset-x-5 top-4 bg-brand-500 text-brand-950 px-4 py-2 rounded-2xl font-bold text-xs flex items-center justify-between shadow-2xl animate-in zoom-in duration-150">
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span className="truncate">Added: {lastScannedCode}</span>
              </div>
              <span className="bg-brand-600/30 text-brand-950 px-2 py-0.5 rounded-full text-[10px] shrink-0">
                {scannedCount} scanned
              </span>
            </div>
          )}

          {/* Torch Control */}
          {hasTorch && (
            <button
              type="button"
              onClick={toggleTorch}
              className={`absolute top-4 right-4 p-3 rounded-2xl backdrop-blur-md transition-colors ${
                torchOn ? "bg-amber-400 text-black shadow-lg" : "bg-black/50 text-white hover:bg-black/70"
              }`}
              title={torchOn ? "Turn flashlight off" : "Turn flashlight on"}
            >
              {torchOn ? <Zap className="w-5 h-5" /> : <ZapOff className="w-5 h-5" />}
            </button>
          )}

          {/* Error / Fallback State */}
          {errorMsg && (
            <div className="absolute inset-0 bg-black/90 p-6 flex flex-col items-center justify-center text-center">
              <AlertCircle className="w-10 h-10 text-amber-500 mb-3" />
              <h4 className="text-white font-bold text-sm mb-1">Camera Stream Unavailable</h4>
              <p className="text-gray-400 text-xs max-w-xs mb-4">{errorMsg}</p>
              <button
                type="button"
                onClick={() => startCamera(requestedDeviceId)}
                className="flex items-center gap-2 px-4 py-2 bg-brand-500 text-brand-900 rounded-xl font-bold text-xs hover:bg-brand-400 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Camera
              </button>
            </div>
          )}
        </div>

        {/* Footer: End Product Scan Button & Manual Code Input */}
        <div className="p-5 bg-card border-t border-border flex flex-col gap-3">
          <button
            type="button"
            onClick={onClose}
            className="w-full py-3.5 px-4 bg-brand-500 hover:bg-brand-400 text-brand-950 font-bold rounded-2xl text-sm flex items-center justify-center gap-2 shadow-lg transition-all active:scale-[0.98] cursor-pointer"
          >
            <CheckCircle2 className="w-5 h-5" />
            <span>End Product Scan ({scannedCount} scanned)</span>
            <kbd className="text-[10px] bg-brand-600/30 text-brand-950 px-2 py-0.5 rounded-md font-sans font-bold">Esc</kbd>
          </button>

          <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
            <input
              type="text"
              placeholder="Or enter barcode / SKU manually..."
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              className="flex-1 bg-black/5 dark:bg-white/5 border border-border rounded-xl px-3.5 py-2 text-xs text-foreground outline-none focus:border-brand-500 transition-colors"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="px-4 py-2 bg-black/10 dark:bg-white/10 hover:bg-brand-500 hover:text-brand-950 disabled:opacity-40 text-foreground font-bold rounded-xl text-xs transition-all cursor-pointer whitespace-nowrap border border-border flex items-center gap-1.5"
            >
              <span>Add Code</span>
              <kbd className="text-[10px] bg-black/20 dark:bg-white/20 px-1 py-0.5 rounded font-bold">Enter</kbd>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
