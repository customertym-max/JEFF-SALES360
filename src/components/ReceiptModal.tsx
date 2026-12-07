import React, { useEffect, useState } from 'react';
import { Download, Printer, X } from 'lucide-react';
import { Branch, Business, formatKES, PaperSize, Sale } from '../types';
import { exportReceiptPDF } from '../utils/pdfExport';

export const ReceiptModal: React.FC<{
  sale: Sale | null;
  business: Business;
  branch?: Branch;
  onClose: () => void;
}> = ({ sale, business, branch, onClose }) => {
  const [paperSize, setPaperSize] = useState<PaperSize>(business.settings.paperSize || '80mm');

  useEffect(() => {
    setPaperSize(business.settings.paperSize || '80mm');
  }, [sale?.id, business.settings.paperSize]);

  if (!sale) return null;

  const widthClass =
    paperSize === '58mm'
      ? 'max-w-[240px] text-[11px]'
      : paperSize === '80mm'
      ? 'max-w-[320px] text-xs'
      : 'max-w-[680px] text-sm';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto">
        <div className="flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">Receipt Preview</h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(['58mm', '80mm', 'A4'] as PaperSize[]).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setPaperSize(sz)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors ${
                    paperSize === sz
                      ? 'bg-white dark:bg-slate-950 text-blue-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportReceiptPDF(sale, business, branch, paperSize)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <Download className="w-4 h-4" />
              Download PDF
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Printer className="w-4 h-4" />
              Print Receipt
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center"
              aria-label="Close receipt"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Printable Receipt Container */}
        <div className="bg-slate-100 dark:bg-slate-950 rounded-xl p-4 flex justify-center overflow-x-auto">
          <div
            id="receipt-print-area"
            className={`paper-${paperSize} ${widthClass} w-full bg-white text-slate-900 p-5 rounded-lg border border-slate-200 font-mono tabular-nums`}
          >
            <div className="text-center space-y-1 border-b border-dashed border-slate-300 pb-3 mb-3">
              {business.logoUrl && (
                <img
                  src={business.logoUrl}
                  alt={business.name}
                  className="h-12 w-12 object-contain mx-auto mb-1"
                  referrerPolicy="no-referrer"
                />
              )}
              <div className="font-bold text-sm uppercase">{business.name}</div>
              {branch && (
                <div className="text-[11px] text-slate-600">
                  {branch.name} · {branch.location || business.location}
                </div>
              )}
              <div className="text-[11px] text-slate-600">Tel: {branch?.phone || business.phone}</div>
              {business.kraPin && <div className="text-[11px] text-slate-600">KRA PIN: {business.kraPin}</div>}
              {sale.status === 'voided' && (
                <div className="mt-1 font-bold text-xs text-red-600 uppercase">*** VOIDED RECEIPT ***</div>
              )}
            </div>

            <div className="space-y-0.5 text-[11px] border-b border-dashed border-slate-300 pb-2.5 mb-2.5">
              <div className="flex justify-between">
                <span>Receipt:</span>
                <span className="font-bold">{sale.receiptNumber}</span>
              </div>
              <div className="flex justify-between">
                <span>Date:</span>
                <span>{new Date(sale.clientTimestamp).toLocaleString('en-KE')}</span>
              </div>
              <div className="flex justify-between">
                <span>Cashier:</span>
                <span>{sale.cashierName}</span>
              </div>
              {sale.customerName && (
                <div className="flex justify-between">
                  <span>Customer:</span>
                  <span>{sale.customerName}</span>
                </div>
              )}
            </div>

            <table className="w-full text-left border-b border-dashed border-slate-300 mb-2.5">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] uppercase text-slate-500">
                  <th className="py-1">Item</th>
                  <th className="py-1 text-right">Qty</th>
                  <th className="py-1 text-right">Price</th>
                  <th className="py-1 text-right">Total</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item, idx) => (
                  <tr key={idx} className="border-b border-slate-100 last:border-0">
                    <td className="py-1 pr-2">
                      <div>{item.name}</div>
                      {item.discount > 0 && (
                        <div className="text-[9px] text-green-700">Disc: -{formatKES(item.discount)}</div>
                      )}
                    </td>
                    <td className="py-1 text-right whitespace-nowrap">
                      {item.qty}
                      {item.unit && item.unit !== 'pcs' ? ` ${item.unit}` : ''}
                    </td>
                    <td className="py-1 text-right">{item.unitPrice.toLocaleString('en-KE')}</td>
                    <td className="py-1 text-right font-semibold">{item.total.toLocaleString('en-KE')}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="space-y-1 text-[11px] border-b border-dashed border-slate-300 pb-2.5 mb-2.5">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatKES(sale.subtotal)}</span>
              </div>
              {sale.discountTotal > 0 && (
                <div className="flex justify-between text-green-700">
                  <span>Discount</span>
                  <span>-{formatKES(sale.discountTotal)}</span>
                </div>
              )}
              {sale.vatAmount > 0 && (
                <div className="flex justify-between">
                  <span>VAT ({business.settings.vatRate}%)</span>
                  <span>{formatKES(sale.vatAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold pt-1 border-t border-slate-200">
                <span>TOTAL</span>
                <span>{formatKES(sale.totalAmount)}</span>
              </div>
              <div className="flex justify-between">
                <span>Payment ({sale.paymentMethod.toUpperCase()})</span>
                <span>{formatKES(sale.amountPaid)}</span>
              </div>
              {sale.paymentMethod === 'split' && sale.paymentSplit && (
                <div className="text-[10px] text-slate-600 pl-2 space-y-0.5">
                  {sale.paymentSplit.cash > 0 && <div>Cash: {formatKES(sale.paymentSplit.cash)}</div>}
                  {sale.paymentSplit.mpesa > 0 && <div>M-Pesa: {formatKES(sale.paymentSplit.mpesa)}</div>}
                  {sale.paymentSplit.card > 0 && <div>Card: {formatKES(sale.paymentSplit.card)}</div>}
                  {sale.paymentSplit.credit > 0 && <div>Credit: {formatKES(sale.paymentSplit.credit)}</div>}
                </div>
              )}
              {sale.mpesaRef && (
                <div className="flex justify-between">
                  <span>M-Pesa Ref</span>
                  <span>{sale.mpesaRef}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Change</span>
                <span>{formatKES(sale.changeGiven)}</span>
              </div>
            </div>

            {(() => {
              const isCyberSale = sale.items.some((i) => i.isCyber);
              const footerText =
                (isCyberSale && business.settings.cyberReceiptFooter) ||
                business.settings.receiptFooter;
              return footerText ? (
                <div className="text-center text-[10px] text-slate-600 pt-1">{footerText}</div>
              ) : null;
            })()}
          </div>
        </div>
      </div>
    </div>
  );
};
