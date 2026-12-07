import type { jsPDF as JsPDFType } from 'jspdf';
import {
  Branch,
  Business,
  Customer,
  CyberVoucher,
  DailyClosingReport,
  DebtPayment,
  formatKES,
  PaperSize,
  Purchase,
  Sale,
  Supplier,
  SupplierPayment,
} from '../types';

async function loadPdfTools(options: {
  orientation?: 'portrait' | 'landscape';
  unit?: 'mm' | 'pt';
  format?: string | number[];
}) {
  const [{ jsPDF }, autoTableModule] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const autoTable = autoTableModule.default;
  const doc = new jsPDF(options as never);
  return { doc, autoTable };
}

export async function exportReceiptPDF(
  sale: Sale,
  business: Business,
  branch: Branch | undefined,
  paperSize: PaperSize
): Promise<void> {
  const isThermal = paperSize === '58mm' || paperSize === '80mm';
  const widthMm = paperSize === '58mm' ? 58 : paperSize === '80mm' ? 80 : 210;
  const estimatedHeight = isThermal ? Math.max(130, 85 + sale.items.length * 10) : 297;

  const { doc, autoTable } = await loadPdfTools({
    orientation: 'portrait',
    unit: 'mm',
    format: isThermal ? [widthMm, estimatedHeight] : 'a4',
  });

  const margin = isThermal ? 4 : 14;
  let y = isThermal ? 8 : 18;

  if (business.logoUrl && business.logoUrl.startsWith('data:image')) {
    try {
      const logoSize = isThermal ? 12 : 18;
      doc.addImage(business.logoUrl, 'JPEG', widthMm / 2 - logoSize / 2, y, logoSize, logoSize);
      y += logoSize + 3;
    } catch {
      // ignore invalid image
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 10 : 16);
  doc.text(business.name, widthMm / 2, y, { align: 'center' });
  y += isThermal ? 4.5 : 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 7.5 : 10);
  if (branch) {
    doc.text(`${branch.name} · ${branch.location || business.location}`, widthMm / 2, y, { align: 'center' });
    y += isThermal ? 3.8 : 5;
  }
  doc.text(`Tel: ${branch?.phone || business.phone}`, widthMm / 2, y, { align: 'center' });
  y += isThermal ? 3.8 : 5;
  if (business.kraPin) {
    doc.text(`KRA PIN: ${business.kraPin}`, widthMm / 2, y, { align: 'center' });
    y += isThermal ? 3.8 : 5;
  }

  y += 2;
  doc.setDrawColor(180);
  doc.line(margin, y, widthMm - margin, y);
  y += isThermal ? 4 : 6;

  doc.setFontSize(isThermal ? 7.5 : 10);
  doc.text(`Receipt: ${sale.receiptNumber}`, margin, y);
  if (!isThermal) {
    doc.text(`Date: ${new Date(sale.clientTimestamp).toLocaleString('en-KE')}`, widthMm - margin, y, { align: 'right' });
  }
  y += isThermal ? 3.8 : 5;
  if (isThermal) {
    doc.text(`Date: ${new Date(sale.clientTimestamp).toLocaleString('en-KE')}`, margin, y);
    y += 3.8;
  }
  doc.text(`Cashier: ${sale.cashierName}`, margin, y);
  if (sale.customerName && sale.customerName !== 'Walk-in Customer') {
    if (isThermal) {
      y += 3.8;
      doc.text(`Customer: ${sale.customerName}`, margin, y);
    } else {
      doc.text(`Customer: ${sale.customerName}`, widthMm - margin, y, { align: 'right' });
    }
  }
  y += isThermal ? 4 : 6;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: isThermal ? 'plain' : 'striped',
    styles: {
      fontSize: isThermal ? 7 : 9,
      cellPadding: isThermal ? 1 : 2.5,
    },
    headStyles: {
      fillColor: [30, 58, 138],
      textColor: isThermal ? 0 : 255,
      fontStyle: 'bold',
    },
    head: [['Item', 'Qty', 'Price', 'Total']],
    body: sale.items.map((item) => [
      item.name,
      String(item.qty),
      item.unitPrice.toLocaleString('en-KE'),
      item.total.toLocaleString('en-KE'),
    ]),
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 20;
  y = finalY + (isThermal ? 4 : 6);

  doc.setFontSize(isThermal ? 8 : 10);
  doc.text(`Subtotal: ${formatKES(sale.subtotal)}`, widthMm - margin, y, { align: 'right' });
  y += isThermal ? 4 : 5;
  if (sale.discountTotal > 0) {
    doc.text(`Discount: -${formatKES(sale.discountTotal)}`, widthMm - margin, y, { align: 'right' });
    y += isThermal ? 4 : 5;
  }
  if (sale.vatAmount > 0) {
    doc.text(`VAT: ${formatKES(sale.vatAmount)}`, widthMm - margin, y, { align: 'right' });
    y += isThermal ? 4 : 5;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 9.5 : 12);
  doc.text(`TOTAL: ${formatKES(sale.totalAmount)}`, widthMm - margin, y, { align: 'right' });
  y += isThermal ? 4.5 : 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 7.5 : 9.5);
  doc.text(`Payment: ${sale.paymentMethod.toUpperCase()}${sale.mpesaRef ? ` (${sale.mpesaRef})` : ''}`, margin, y);
  y += isThermal ? 3.8 : 5;
  doc.text(`Paid: ${formatKES(sale.amountPaid)} · Change: ${formatKES(sale.changeGiven)}`, margin, y);
  y += isThermal ? 5 : 8;

  const isCyberSale = sale.items.some((i) => i.isCyber);
  const footerText = (isCyberSale && business.settings.cyberReceiptFooter) || business.settings.receiptFooter;
  if (footerText) {
    doc.setFontSize(isThermal ? 7 : 8.5);
    const lines = doc.splitTextToSize(footerText, widthMm - margin * 2);
    doc.text(lines, widthMm / 2, y, { align: 'center' });
  }

  doc.save(`${sale.receiptNumber}.pdf`);
}

export async function exportDebtPaymentReceiptPDF(params: {
  payment: DebtPayment;
  previousBalance: number;
  newBalance: number;
  business: Business;
  branch?: Branch;
  paperSize?: PaperSize;
}): Promise<void> {
  const paperSize = params.paperSize || params.business.settings.paperSize || '80mm';
  const isThermal = paperSize === '58mm' || paperSize === '80mm';
  const widthMm = paperSize === '58mm' ? 58 : paperSize === '80mm' ? 80 : 210;
  const { doc } = await loadPdfTools({
    orientation: 'portrait',
    unit: 'mm',
    format: isThermal ? [widthMm, 145] : 'a4',
  });

  const margin = isThermal ? 4 : 16;
  let y = isThermal ? 8 : 20;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 10 : 16);
  doc.text(params.business.name, widthMm / 2, y, { align: 'center' });
  y += isThermal ? 4.5 : 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 7.5 : 10);
  if (params.branch) {
    doc.text(`${params.branch.name} · Tel: ${params.branch.phone || params.business.phone}`, widthMm / 2, y, { align: 'center' });
    y += isThermal ? 4 : 5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(isThermal ? 8.5 : 12);
  doc.text('DEBT PAYMENT RECEIPT', widthMm / 2, y, { align: 'center' });
  y += isThermal ? 4 : 6;

  doc.setDrawColor(180);
  doc.line(margin, y, widthMm - margin, y);
  y += isThermal ? 4 : 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(isThermal ? 7.5 : 10);
  const rcpt = params.payment.receiptNumber || params.payment.id.toUpperCase();
  const dateText = params.payment.createdAt?.toDate?.().toLocaleString('en-KE') || new Date().toLocaleString('en-KE');
  const rows: Array<[string, string]> = [
    ['Receipt #:', rcpt],
    ['Date:', dateText],
    ['Customer:', params.payment.customerName],
    ['Method:', `${params.payment.method.toUpperCase()}${params.payment.mpesaRef ? ` (${params.payment.mpesaRef})` : ''}`],
    ['Prev Balance:', formatKES(params.previousBalance)],
    ['Amount Paid:', formatKES(params.payment.amount)],
    ['Balance Remaining:', formatKES(params.newBalance)],
    ['Received By:', params.payment.recordedByName || 'Staff'],
  ];

  for (const [label, value] of rows) {
    doc.text(label, margin, y);
    doc.setFont('helvetica', label === 'Amount Paid:' || label === 'Balance Remaining:' ? 'bold' : 'normal');
    doc.text(value, widthMm - margin, y, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    y += isThermal ? 4.5 : 6;
  }

  if (params.payment.notes) {
    y += 2;
    const noteLines = doc.splitTextToSize(`Note: ${params.payment.notes}`, widthMm - margin * 2);
    doc.text(noteLines, margin, y);
    y += noteLines.length * (isThermal ? 3.8 : 5);
  }

  y += isThermal ? 4 : 6;
  if (params.business.settings.receiptFooter) {
    doc.setFontSize(isThermal ? 6.8 : 8.5);
    const lines = doc.splitTextToSize(params.business.settings.receiptFooter, widthMm - margin * 2);
    doc.text(lines, widthMm / 2, y, { align: 'center' });
  }

  doc.save(`${rcpt}.pdf`);
}

export async function exportCustomerStatementPDF(params: {
  customer: Customer;
  business: Business;
  sales: Sale[];
  payments: DebtPayment[];
}): Promise<void> {
  const { doc, autoTable } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 58, 138);
  doc.text(params.business.name, 14, 18);

  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(`Customer Account Statement · ${params.customer.name}`, 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Phone: ${params.customer.phone}${params.customer.address ? ` · ${params.customer.address}` : ''} · Generated ${new Date().toLocaleString('en-KE')}`,
    14,
    32
  );

  type LedgerEntry = {
    ts: number;
    dateStr: string;
    ref: string;
    type: string;
    debit: number;
    credit: number;
  };

  const entries: LedgerEntry[] = [];
  for (const s of params.sales) {
    if (s.customerId !== params.customer.id || s.status !== 'completed') continue;
    const creditPortion =
      s.paymentMethod === 'credit'
        ? Number(s.totalAmount || 0)
        : Number(s.paymentSplit?.credit || 0);
    if (creditPortion <= 0) continue;
    const d = new Date(s.clientTimestamp);
    entries.push({
      ts: d.getTime() || 0,
      dateStr: d.toLocaleDateString('en-KE'),
      ref: s.receiptNumber,
      type: `Credit Sale (${s.items.length} item${s.items.length === 1 ? '' : 's'})`,
      debit: creditPortion,
      credit: 0,
    });
  }
  for (const p of params.payments) {
    if (p.customerId !== params.customer.id) continue;
    const d = p.createdAt?.toDate?.() || new Date();
    entries.push({
      ts: d.getTime(),
      dateStr: d.toLocaleDateString('en-KE'),
      ref: p.receiptNumber || p.id.slice(-6).toUpperCase(),
      type: `Payment (${p.method.toUpperCase()}${p.mpesaRef ? ` · ${p.mpesaRef}` : ''})`,
      debit: 0,
      credit: Number(p.amount || 0),
    });
  }
  entries.sort((a, b) => a.ts - b.ts);

  const totalDebits = entries.reduce((s, e) => s + e.debit, 0);
  const totalCredits = entries.reduce((s, e) => s + e.credit, 0);
  const closingBalance = Number(params.customer.creditBalance || 0);
  const openingBalance = Math.max(0, closingBalance - (totalDebits - totalCredits));

  let running = openingBalance;
  const bodyRows: (string | number)[][] = [
    ['-', '-', 'Opening Balance', '-', '-', formatKES(openingBalance)],
  ];
  for (const e of entries) {
    running = Math.max(0, running + e.debit - e.credit);
    bodyRows.push([
      e.dateStr,
      e.ref,
      e.type,
      e.debit > 0 ? formatKES(e.debit) : '-',
      e.credit > 0 ? formatKES(e.credit) : '-',
      formatKES(running),
    ]);
  }

  autoTable(doc, {
    startY: 38,
    head: [['Date', 'Reference', 'Description', 'Credit Sale (+)', 'Payment (-)', 'Balance']],
    body: bodyRows,
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 70) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Opening Balance: ${formatKES(openingBalance)}`, 14, finalY);
  doc.text(`Total Credit Sales: ${formatKES(totalDebits)}`, 14, finalY + 6);
  doc.text(`Total Repayments: ${formatKES(totalCredits)}`, 14, finalY + 12);
  doc.text(`Closing Balance Due: ${formatKES(closingBalance)}`, 14, finalY + 18);

  doc.save(`${params.customer.name.replace(/\s+/g, '_')}_Statement.pdf`);
}

export async function exportPurchaseOrderPDF(params: {
  purchase: Purchase;
  supplier?: Supplier;
  business: Business;
  branch?: Branch;
}): Promise<void> {
  const { doc, autoTable } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 58, 138);
  doc.text(params.business.name, 14, 18);

  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(`PURCHASE ORDER · ${params.purchase.poNumber}`, 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Supplier: ${params.purchase.supplierName}`, 14, 34);
  if (params.supplier?.phone) {
    doc.text(`Supplier Phone: ${params.supplier.phone} · ${params.supplier.location || ''}`, 14, 39);
  }
  doc.text(`Branch: ${params.branch?.name || 'Main'} · Status: ${params.purchase.status.toUpperCase()}`, 14, 44);
  if (params.purchase.expectedDate) {
    doc.text(`Expected Delivery: ${params.purchase.expectedDate}`, 14, 49);
  }

  autoTable(doc, {
    startY: 56,
    head: [['Product', 'Ordered Qty', 'Received Qty', 'Unit Cost', 'Line Total']],
    body: params.purchase.items.map((item) => [
      item.productName,
      String(item.qty),
      String(item.receivedQty ?? (params.purchase.status === 'received' || params.purchase.status === 'paid' ? item.qty : 0)),
      formatKES(item.unitCost),
      formatKES(item.total),
    ]),
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 9, cellPadding: 2.5 },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 90) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total Order Amount: ${formatKES(params.purchase.totalAmount)}`, 14, finalY);
  doc.text(`Amount Paid: ${formatKES(params.purchase.amountPaid)}`, 14, finalY + 6);
  if (params.purchase.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(`Notes: ${params.purchase.notes}`, 14, finalY + 13);
  }

  doc.save(`${params.purchase.poNumber}.pdf`);
}

export async function exportSupplierVoucherPDF(params: {
  payment: SupplierPayment;
  previousBalance: number;
  newBalance: number;
  business: Business;
}): Promise<void> {
  const { doc, autoTable } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 58, 138);
  doc.text(params.business.name, 14, 18);

  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(`SUPPLIER PAYMENT VOUCHER · ${params.payment.voucherNumber}`, 14, 27);

  autoTable(doc, {
    startY: 36,
    theme: 'grid',
    head: [['Field', 'Details']],
    body: [
      ['Voucher Number', params.payment.voucherNumber],
      ['Date', params.payment.createdAt?.toDate?.().toLocaleString('en-KE') || new Date().toLocaleString('en-KE')],
      ['Supplier', params.payment.supplierName],
      ['Payment Method', params.payment.method.toUpperCase()],
      ['Reference / M-Pesa Code', params.payment.reference || '-'],
      ['Previous Balance Owed', formatKES(params.previousBalance)],
      ['Amount Paid', formatKES(params.payment.amount)],
      ['Remaining Balance Owed', formatKES(params.newBalance)],
      ['Recorded By', params.payment.recordedByName],
      ['Notes', params.payment.notes || '-'],
    ],
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 9.5, cellPadding: 3 },
  });

  doc.save(`${params.payment.voucherNumber}.pdf`);
}

export async function exportSupplierStatementPDF(params: {
  supplier: Supplier;
  business: Business;
  purchases: Purchase[];
  payments: SupplierPayment[];
}): Promise<void> {
  const { doc, autoTable } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 58, 138);
  doc.text(params.business.name, 14, 18);

  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(`Supplier Statement · ${params.supplier.name}`, 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`Phone: ${params.supplier.phone} · Terms: ${params.supplier.paymentTerms || 'Standard'}`, 14, 32);

  const rows: (string | number)[][] = [];
  for (const po of params.purchases) {
    if (po.supplierId !== params.supplier.id || po.status === 'cancelled' || po.status === 'draft') continue;
    rows.push([
      po.receivedDate || po.createdAt?.toDate?.().toLocaleDateString('en-KE') || '-',
      po.poNumber,
      `Purchase (${po.status})`,
      formatKES(po.totalAmount),
      formatKES(po.amountPaid),
    ]);
  }
  for (const pay of params.payments) {
    if (pay.supplierId !== params.supplier.id) continue;
    rows.push([
      pay.createdAt?.toDate?.().toLocaleDateString('en-KE') || '-',
      pay.voucherNumber,
      `Payment (${pay.method.toUpperCase()}${pay.reference ? ` · ${pay.reference}` : ''})`,
      '-',
      formatKES(pay.amount),
    ]);
  }

  autoTable(doc, {
    startY: 38,
    head: [['Date', 'Reference', 'Description', 'Billed', 'Paid']],
    body: rows.length > 0 ? rows : [['-', '-', 'No bills or payments recorded', '-', '-']],
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
  });

  const finalY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 70) + 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(`Current Balance Owed: ${formatKES(params.supplier.balanceOwed)}`, 14, finalY);

  doc.save(`${params.supplier.name.replace(/\s+/g, '_')}_Statement.pdf`);
}

export async function exportTableReportPDF(params: {
  title: string;
  subtitle: string;
  businessName: string;
  columns: string[];
  rows: (string | number)[][];
  summaryLines?: string[];
  filename: string;
}): Promise<void> {
  const { doc, autoTable } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 58, 138);
  doc.text(params.businessName, 14, 18);

  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(params.title, 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`${params.subtitle} · Generated ${new Date().toLocaleString('en-KE')}`, 14, 32);

  autoTable(doc, {
    startY: 38,
    head: [params.columns],
    body: params.rows,
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold' },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  if (params.summaryLines && params.summaryLines.length > 0) {
    let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    for (const line of params.summaryLines) {
      doc.text(line, 14, y);
      y += 5.5;
    }
  }

  doc.save(params.filename);
}

export function exportCSV(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escape = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = '\uFEFF' + [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export async function exportBrandedReportPDF(params: {
  title: string;
  subtitle?: string;
  business: Business;
  branchLabel: string;
  dateRangeLabel: string;
  generatedByName: string;
  columns: string[];
  rows: (string | number)[][];
  summaryCards?: Array<{ label: string; value: string }>;
  orientation?: 'portrait' | 'landscape';
  filename: string;
}): Promise<void> {
  const orient = params.orientation || (params.columns.length >= 6 ? 'landscape' : 'portrait');
  const { doc, autoTable } = await loadPdfTools({ orientation: orient, unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  let y = 14;

  // Brand top bar
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 0, pageW, 3.5, 'F');

  let textStartX = margin;
  if (params.business.logoUrl && params.business.logoUrl.startsWith('data:image')) {
    try {
      doc.addImage(params.business.logoUrl, 'JPEG', margin, y, 14, 14);
      textStartX = margin + 18;
    } catch {
      // ignore invalid logo
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(30, 58, 138);
  doc.text(params.business.name, textStartX, y + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  const metaParts = [
    `Branch: ${params.branchLabel}`,
    params.business.phone ? `Tel: ${params.business.phone}` : '',
    params.business.kraPin ? `KRA PIN: ${params.business.kraPin}` : '',
  ].filter(Boolean);
  doc.text(metaParts.join(' · '), textStartX, y + 10.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(params.title, pageW - margin, y + 5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Period: ${params.dateRangeLabel}`, pageW - margin, y + 10.5, { align: 'right' });

  y += 18;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageW - margin, y);
  y += 5;

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const generatedStamp = new Date().toLocaleString('en-KE');
  doc.text(
    `${params.subtitle ? `${params.subtitle} · ` : ''}Generated by ${params.generatedByName} on ${generatedStamp}`,
    margin,
    y
  );
  y += 5;

  if (params.summaryCards && params.summaryCards.length > 0) {
    const cards = params.summaryCards.slice(0, 4);
    const gap = 3;
    const cardW = (pageW - margin * 2 - gap * (cards.length - 1)) / cards.length;
    const cardH = 14;
    cards.forEach((c, idx) => {
      const cx = margin + idx * (cardW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(cx, y, cardW, cardH, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(c.label.slice(0, 28), cx + 3, y + 4.8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(c.value.slice(0, 26), cx + 3, y + 10.8);
    });
    y += cardH + 5;
  }

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 16 },
    head: [params.columns],
    body: params.rows.length > 0 ? params.rows : [['No records found for this period', ...params.columns.slice(1).map(() => '-')]],
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold', fontSize: 8 },
    styles: { fontSize: 8, cellPadding: 2.2, overflow: 'linebreak' },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageH - 11, pageW - margin, pageH - 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${params.business.name} · Powered by JEFF SALES360`, margin, pageH - 6.5);
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 6.5, { align: 'right' });
  }

  doc.save(params.filename);
}

export async function generateDailyClosingPDFFile(
  report: DailyClosingReport,
  business: Business
): Promise<{ doc: JsPDFType; file: File | null; filename: string }> {
  const { doc, autoTable } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  let y = 14;

  doc.setFillColor(30, 58, 138);
  doc.rect(0, 0, pageW, 4, 'F');

  let textStartX = margin;
  if (business.logoUrl && business.logoUrl.startsWith('data:image')) {
    try {
      doc.addImage(business.logoUrl, 'JPEG', margin, y, 15, 15);
      textStartX = margin + 19;
    } catch {
      // ignore invalid logo
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(30, 58, 138);
  doc.text(business.name, textStartX, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Branch: ${report.branchName} · Tel: ${business.phone}${business.kraPin ? ` · KRA: ${business.kraPin}` : ''}`,
    textStartX,
    y + 11.5
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('DAILY CLOSING REPORT', pageW - margin, y + 5.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Business Day: ${report.date}`, pageW - margin, y + 11.5, { align: 'right' });

  y += 20;
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageW - margin, y);
  y += 6;

  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Closed by: ${report.closedByName} · Timestamp: ${new Date(report.closedAt || Date.now()).toLocaleString('en-KE')}`,
    margin,
    y
  );
  y += 6;

  // Sales by payment method & cash drawer reconciliation side by side
  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    head: [['Sales & Payment Summary', 'Amount (KES)', 'Cash Drawer Reconciliation', 'Amount (KES)']],
    body: [
      ['Total Sales (' + report.transactionCount + ' receipts)', formatKES(report.salesTotal), 'Cash Sales Collected', formatKES(report.cashSales)],
      ['Cash Sales', formatKES(report.cashSales), 'Cash Debt Payments (+)', formatKES(report.debtPaymentsCash)],
      ['M-Pesa Sales', formatKES(report.mpesaSales), 'Cash Expenses Paid Out (-)', formatKES(report.cashExpenses)],
      ['Card Sales', formatKES(report.cardSales), 'Expected Cash in Drawer', formatKES(report.expectedCash)],
      ['Credit / Debt Sales', formatKES(report.creditSales), 'Actual Counted Cash', formatKES(report.countedCash)],
      [
        'Prepaid Wallet Sales',
        formatKES(report.walletSales),
        report.variance === 0 ? 'Cash Variance (Balanced)' : report.variance > 0 ? 'Cash Variance (Overage)' : 'Cash Variance (Shortage)',
        `${report.variance >= 0 ? '+' : ''}${formatKES(report.variance)}`,
      ],
    ],
    headStyles: { fillColor: [30, 58, 138], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.5 },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 50) + 7;

  // Top Selling Items
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Top Selling Items / Services', margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [['#', 'Product / Service', 'Qty Sold', 'Revenue']],
    body:
      report.topItems.length > 0
        ? report.topItems.slice(0, 10).map((it, idx) => [
            idx + 1,
            it.name,
            Number(it.qty).toLocaleString('en-KE'),
            formatKES(it.revenue),
          ])
        : [['-', 'No items sold on this date', '-', '-']],
    headStyles: { fillColor: [22, 163, 74], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
    styles: { fontSize: 8.5, cellPadding: 2.2 },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 40) + 7;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Total Operating Expenses (All Methods): ${formatKES(report.expensesTotal)}`, margin, y);
  y += 5.5;
  doc.text(`Low / Out-of-Stock Alerts: ${report.lowStockCount} item(s)`, margin, y);
  y += 6.5;

  if (report.notes) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    const noteLines = doc.splitTextToSize(`Closing Notes: ${report.notes}`, pageW - margin * 2);
    doc.text(noteLines, margin, y);
  }

  const pageH = doc.internal.pageSize.getHeight();
  doc.setDrawColor(226, 232, 240);
  doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`${business.name} · Daily Closing Report · Page 1 of 1`, margin, pageH - 7);

  const safeBranch = report.branchName.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const filename = `Daily_Closing_${safeBranch}_${report.date}.pdf`;
  let file: File | null = null;
  try {
    const blob = doc.output('blob');
    file = new File([blob], filename, { type: 'application/pdf' });
  } catch {
    file = null;
  }

  return { doc, file, filename };
}

export async function exportDailyClosingReportPDF(report: DailyClosingReport, business: Business): Promise<void> {
  const { doc, filename } = await generateDailyClosingPDFFile(report, business);
  doc.save(filename);
}

export async function exportCyberVouchersPDF(
  vouchers: CyberVoucher[],
  business: Business,
  paperSize: PaperSize = 'A4'
): Promise<void> {
  if (vouchers.length === 0) return;

  if (paperSize === '58mm' || paperSize === '80mm') {
    const widthMm = paperSize === '58mm' ? 58 : 80;
    const margin = 4;
    const cardHeight = 46;
    const totalHeight = Math.max(80, vouchers.length * cardHeight + 14);
    const { doc } = await loadPdfTools({
      orientation: 'portrait',
      unit: 'mm',
      format: [widthMm, totalHeight],
    });

    let y = 8;
    vouchers.forEach((v, idx) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(paperSize === '58mm' ? 8.5 : 10);
      doc.text(business.name, widthMm / 2, y, { align: 'center' });
      y += 4;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text('CYBER / WI-FI PREPAID VOUCHER', widthMm / 2, y, { align: 'center' });
      y += 5;

      doc.setDrawColor(30, 58, 138);
      doc.rect(margin, y, widthMm - margin * 2, 11);
      doc.setFont('courier', 'bold');
      doc.setFontSize(paperSize === '58mm' ? 11 : 13);
      doc.text(v.code, widthMm / 2, y + 7.2, { align: 'center' });
      y += 15;

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(`${v.packageName} · ${v.minutes} mins`, widthMm / 2, y, { align: 'center' });
      y += 3.8;
      doc.text(`Value: ${formatKES(v.price)} · Valid ${v.validityDays}d`, widthMm / 2, y, { align: 'center' });
      y += 5;

      if (idx < vouchers.length - 1) {
        doc.setDrawColor(180);
        doc.line(margin, y, widthMm - margin, y);
        y += 6;
      }
    });

    doc.save(`Cyber_Vouchers_${paperSize}.pdf`);
    return;
  }

  // A4 3-column printable voucher cards
  const { doc } = await loadPdfTools({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cols = 3;
  const rowsPerPage = 6;
  const marginX = 12;
  const marginY = 18;
  const gapX = 6;
  const gapY = 6;
  const cardW = (210 - marginX * 2 - gapX * (cols - 1)) / cols;
  const cardH = (297 - marginY - 12 - gapY * (rowsPerPage - 1)) / rowsPerPage;

  const drawHeader = () => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(30, 58, 138);
    doc.text(`${business.name} — Printable Cyber / Wi-Fi Vouchers`, marginX, 11);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generated ${new Date().toLocaleDateString('en-KE')}`, 210 - marginX, 11, { align: 'right' });
  };

  drawHeader();

  vouchers.forEach((v, idx) => {
    const perPage = cols * rowsPerPage;
    if (idx > 0 && idx % perPage === 0) {
      doc.addPage();
      drawHeader();
    }
    const pageIdx = idx % perPage;
    const col = pageIdx % cols;
    const row = Math.floor(pageIdx / cols);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);

    doc.setDrawColor(203, 213, 225);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 58, 138);
    doc.text(business.name.slice(0, 24), x + cardW / 2, y + 6.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text(v.packageName.slice(0, 28), x + cardW / 2, y + 11.5, { align: 'center' });

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(30, 58, 138);
    doc.roundedRect(x + 4, y + 14, cardW - 8, 10, 1.5, 1.5, 'FD');
    doc.setFont('courier', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(v.code, x + cardW / 2, y + 20.5, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(22, 163, 74);
    doc.text(`${v.minutes} Mins · ${formatKES(v.price)}`, x + cardW / 2, y + 29, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`Valid ${v.validityDays} day(s) · Status: ${v.status.toUpperCase()}`, x + cardW / 2, y + 34, {
      align: 'center',
    });
  });

  doc.save('Cyber_Vouchers_A4.pdf');
}

