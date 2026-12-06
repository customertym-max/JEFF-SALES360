import React, { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, X } from 'lucide-react';

/**
 * Listens for rapid keyboard input from USB / Bluetooth barcode scanners.
 */
export function useUsbBarcodeScanner(enabled: boolean, onScan: (code: string) => void) {
  useEffect(() => {
    if (!enabled) return;
    let buffer = '';
    let lastTime = 0;

    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT';
      // Allow scanner input when not typing inside a form field (or if Enter completes rapid scan)
      if (isInput && (target as HTMLInputElement).dataset.barcodeInput !== 'true') {
        return;
      }

      const now = Date.now();
      if (now - lastTime > 90) {
        buffer = '';
      }
      lastTime = now;

      if (e.key === 'Enter') {
        if (buffer.length >= 4) {
          e.preventDefault();
          const code = buffer.trim();
          buffer = '';
          onScan(code);
        } else {
          buffer = '';
        }
      } else if (e.key.length === 1) {
        buffer += e.key;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [enabled, onScan]);
}

export const BarcodeScannerModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onDetected: (code: string) => void;
}> = ({ open, onClose, onDetected }) => {
  const [error, setError] = useState('');
  const [manualCode, setManualCode] = useState('');
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const regionId = 'sales360-qr-reader';

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const startScanner = async () => {
      setError('');
      try {
        const html5Qr = new Html5Qrcode(regionId);
        scannerRef.current = html5Qr;
        await html5Qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 250, height: 150 } },
          (decodedText) => {
            if (!cancelled) {
              onDetected(decodedText.trim());
              onClose();
            }
          },
          () => {}
        );
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? 'Camera permission denied or unavailable. Enter barcode manually below or use a USB scanner.'
              : 'Camera unavailable'
          );
        }
      }
    };

    const timer = setTimeout(() => void startScanner(), 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (scannerRef.current) {
        scannerRef.current
          .stop()
          .then(() => scannerRef.current?.clear())
          .catch(() => {});
        scannerRef.current = null;
      }
    };
  }, [open, onDetected, onClose]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Camera className="w-5 h-5 text-blue-900 dark:text-blue-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Scan Product Barcode</h3>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div id={regionId} className="w-full min-h-[220px] rounded-xl overflow-hidden bg-slate-950" />

        {error && (
          <p className="text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 rounded-lg p-2.5">
            {error}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (manualCode.trim()) {
              onDetected(manualCode.trim());
              onClose();
            }
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Or type barcode / SKU..."
            className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-white font-mono"
          />
          <button
            type="submit"
            className="rounded-xl bg-blue-900 text-white px-4 py-2 text-sm font-semibold hover:bg-blue-800"
          >
            Lookup
          </button>
        </form>
      </div>
    </div>
  );
};
