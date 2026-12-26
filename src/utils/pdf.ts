import jsPDF from "jspdf";
import "jspdf-autotable";
import { apiCall, formatCurrency, formatDate, numberToWords } from "./helpers";

function formatPdfCurrency(paise: number): string {
  return formatCurrency(paise || 0, 'Rs. ');
}

function formatReceiptWords(amountRupees: number): string {
  if (!amountRupees || amountRupees <= 0) return '';
  const words = numberToWords(amountRupees).trim();
  const stripped = words.replace(/\s+Rupees(\s+Only)?$/i, '').replace(/\s+Only$/i, '').trim();
  return stripped ? `${stripped} Only` : '';
}

async function loadImageDataUrl(filePath?: string | null): Promise<string | null> {
  if (!filePath || typeof filePath !== 'string') return null;
  if (filePath.startsWith('data:image/')) return filePath;
  try {
    if (typeof window !== 'undefined' && window.api?.files?.readDataUrl) {
      const dataUrl = await apiCall<string>(() => window.api.files.readDataUrl(filePath));
      if (dataUrl && dataUrl.startsWith('data:image/')) return dataUrl;
    }
  } catch {
    // Non-fatal if logo image cannot be loaded
  }
  return null;
}

function getImageFormatFromDataUrl(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

export function getReceiptBranding(settings: Record<string, string | boolean | null> | null) {
  const rawName = String(settings?.schoolName || '').trim();
  const schoolName = rawName
    ? (rawName.toUpperCase() === 'CK CAREER ACADEMY' ? 'C. K. CAREER ACADEMY' : rawName.toUpperCase())
    : 'C. K. CAREER ACADEMY';

  const rawHeader = String(settings?.reportHeader || '').trim();
  const locationLine = rawHeader || 'BRIJMANGANJ, MAHARAJGANJ (U.P.)';

  const rawAddress = String(settings?.address || '').trim();
  const isSeedAddress = rawAddress === '123 Education Lane, Knowledge City, State - 110001';
  const addressLine = !rawAddress || isSeedAddress
    ? 'Sahjanwa Road, Near Kalwargarh Aaramill, Brijmanganj - 273157'
    : rawAddress;

  const rawReg = String(settings?.registrationNumber || '').trim();
  const rawAff = String(settings?.affiliationNumber || '').trim();
  const udiseCode = (rawAff || (rawReg && rawReg !== 'REG-2020-001' ? rawReg : '')) || '09571100516';

  const rawPhone = String(settings?.phone || '').trim();
  const phone = !rawPhone || rawPhone === '+91 98765 43210' ? '' : rawPhone;

  const footerText =
    String(settings?.receiptFooter || '').trim() ||
    String(settings?.reportFooter || '').trim() ||
    'Fee once paid is non-refundable and non-transferable. Please keep this receipt safe.';

  return { schoolName, locationLine, addressLine, udiseCode, phone, footerText };
}

function resolveReceiptParticulars(payment: Record<string, unknown>) {
  const amountPaise = Number(payment.amountPaise || 0);
  const feeCategory = payment.feeCategory as { name?: string } | null | undefined;
  const catName = String(feeCategory?.name || '').trim();
  const amountText = formatPdfCurrency(amountPaise);

  let admission = '';
  let tuition = '';
  let convenience = '';
  let other = '';
  let otherLabel = 'Other';

  if (/admission|registration/i.test(catName)) {
    admission = amountText;
  } else if (/transport|bus|van|convenien|convey/i.test(catName)) {
    convenience = amountText;
  } else if (!catName || /tuition/i.test(catName)) {
    tuition = amountText;
  } else {
    other = amountText;
    if (!/^other(\s+fee)?$/i.test(catName)) {
      otherLabel = `Other (${catName})`;
    }
  }

  return {
    rows: [
      { label: 'Admission / Registration Fee', amount: admission },
      { label: 'Tuition Fee', amount: tuition },
      { label: 'Convenience (Bus / Van)', amount: convenience },
      { label: otherLabel, amount: other },
    ],
    totalText: amountText,
  };
}

function resolvePaymentModeKey(method?: unknown): 'CASH' | 'UPI' | 'CHEQUE' | 'OTHER' {
  const m = String(method || '').toUpperCase();
  if (m === 'CASH') return 'CASH';
  if (m === 'UPI' || m === 'BANK_TRANSFER' || m === 'ONLINE') return 'UPI';
  if (m === 'CHEQUE') return 'CHEQUE';
  return 'OTHER';
}

function hexToRgb(hex?: string): [number, number, number] {
  if (!hex || !hex.startsWith('#')) return [37, 99, 235];
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.substring(0, 2), 16);
    const g = parseInt(clean.substring(2, 4), 16);
    const b = parseInt(clean.substring(4, 6), 16);
    return [r, g, b];
  }
  return [37, 99, 235];
}

export async function generateReceiptPDF(
  payment: Record<string, unknown>,
  settings: Record<string, string | boolean | null> | null,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const student = (payment.student || {}) as {
    name?: string;
    fatherName?: string;
    admissionNumber?: string;
    rollNumber?: string;
    class?: { name?: string };
    section?: { name?: string };
  };
  const academicYear = payment.academicYear as { name?: string } | undefined;
  const branding = getReceiptBranding(settings);
  const particulars = resolveReceiptParticulars(payment);
  const amountRupees = Number(payment.amountPaise || 0) / 100;
  const currentDuePaise = Number(payment.currentDuePaise || 0);
  const modeKey = resolvePaymentModeKey(payment.paymentMethod);

  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const red: [number, number, number] = [185, 28, 28];
  const green: [number, number, number] = [21, 128, 61];
  const darkText: [number, number, number] = [24, 24, 36];
  const mutedText: [number, number, number] = [75, 85, 99];
  const pinkFill: [number, number, number] = [252, 231, 231];

  // Outer receipt border
  doc.setDrawColor(red[0], red[1], red[2]);
  doc.setLineWidth(0.55);
  doc.rect(10, 10, 190, 134);

  // School logo (top-left)
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), 13.5, 12.5, 20, 20);
    } catch {
      // Skip invalid image gracefully
    }
  }

  // School header text (centered across header area to the right of logo)
  const headerCenterX = logoDataUrl ? 114 : 105;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17.5);
  doc.setTextColor(red[0], red[1], red[2]);
  doc.text(branding.schoolName, headerCenterX, 18, { align: 'center' });

  doc.setFontSize(9.5);
  doc.setTextColor(green[0], green[1], green[2]);
  doc.text(branding.locationLine, headerCenterX, 23, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(mutedText[0], mutedText[1], mutedText[2]);
  doc.text(branding.addressLine, headerCenterX, 27.3, { align: 'center' });

  const phoneDisplay = branding.phone || '________________';
  doc.text(`UDISE Code: ${branding.udiseCode}   |   Mob: ${phoneDisplay}`, headerCenterX, 31.3, { align: 'center' });

  // Full-width Crimson Banner
  doc.setFillColor(red[0], red[1], red[2]);
  doc.rect(10.3, 34.5, 189.4, 6.8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text('FEE PAYMENT RECEIPT', 105, 39.1, { align: 'center' });

  // Metadata rows with underline rules
  const drawField = (label: string, value: string, x: number, y: number, endX: number) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(darkText[0], darkText[1], darkText[2]);
    doc.text(label, x, y);
    const labelW = doc.getTextWidth(label);
    const lineStart = x + labelW + 2;
    doc.setDrawColor(60, 65, 75);
    doc.setLineWidth(0.25);
    doc.line(lineStart, y + 0.9, endX, y + 0.9);
    if (value) {
      doc.setFont('helvetica', 'bold');
      doc.text(value, lineStart + 1.5, y - 0.1, { maxWidth: Math.max(10, endX - lineStart - 2) });
    }
  };

  const clsName = student.class?.name ? `Class ${student.class.name.replace(/^(class\s+)+/i, '')}` : '-';
  const secRollParts: string[] = [];
  if (student.section?.name) secRollParts.push(`Sec ${student.section.name}`);
  if (student.rollNumber) secRollParts.push(`Roll ${student.rollNumber}`);
  if (secRollParts.length === 0 && student.admissionNumber) secRollParts.push(student.admissionNumber);

  const periodText = String(payment.remarks || '').trim() || academicYear?.name || '';

  drawField('Receipt No.:', String(payment.receiptNumber || ''), 14, 47.5, 92);
  drawField('Date:', payment.paymentDate ? formatDate(payment.paymentDate as string) : '', 136, 47.5, 196);
  drawField('Student Name:', String(student.name || ''), 14, 53.5, 196);
  drawField("Father's Name:", String(student.fatherName || ''), 14, 59.5, 196);
  drawField('Class / Course:', clsName, 14, 65.5, 92);
  drawField('Batch / Roll No.:', secRollParts.join(' / '), 100, 65.5, 196);
  drawField('Fee for Month / Period:', periodText, 14, 71.5, 196);

  // Particulars Table
  const tblX = 14;
  const tblW = 182;
  const colSplitX = 150;
  let tblY = 75.5;
  const rowH = 5.6;

  // Header
  doc.setFillColor(pinkFill[0], pinkFill[1], pinkFill[2]);
  doc.setDrawColor(40, 40, 48);
  doc.setLineWidth(0.3);
  doc.rect(tblX, tblY, tblW, rowH, 'FD');
  doc.line(colSplitX, tblY, colSplitX, tblY + rowH);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(darkText[0], darkText[1], darkText[2]);
  doc.text('Particulars', tblX + 2.5, tblY + 3.9);
  doc.text('Amount (Rs.)', colSplitX + (tblX + tblW - colSplitX) / 2, tblY + 3.9, { align: 'center' });
  tblY += rowH;

  // 4 Breakdown Rows
  for (const r of particulars.rows) {
    doc.setDrawColor(40, 40, 48);
    doc.rect(tblX, tblY, tblW, rowH);
    doc.line(colSplitX, tblY, colSplitX, tblY + rowH);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.text(r.label, tblX + 2.5, tblY + 3.9);
    if (r.amount) {
      doc.setFont('helvetica', 'bold');
      doc.text(r.amount, tblX + tblW - 3, tblY + 3.9, { align: 'right' });
    }
    tblY += rowH;
  }

  // TOTAL PAID Row
  doc.rect(tblX, tblY, tblW, rowH + 0.4);
  doc.line(colSplitX, tblY, colSplitX, tblY + rowH + 0.4);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.text('TOTAL PAID', tblX + 2.5, tblY + 4.1);
  doc.text(particulars.totalText, tblX + tblW - 3, tblY + 4.1, { align: 'right' });

  // Amount in words
  const wordsY = tblY + 11;
  drawField('Amount in words: Rupees', formatReceiptWords(amountRupees), 14, wordsY, 196);

  // Payment Mode Checkboxes
  const modeY = wordsY + 6.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(darkText[0], darkText[1], darkText[2]);
  doc.text('Payment Mode:', 14, modeY);

  const modes: Array<{ key: 'CASH' | 'UPI' | 'CHEQUE' | 'OTHER'; label: string; x: number }> = [
    { key: 'CASH', label: 'Cash', x: 42 },
    { key: 'UPI', label: 'UPI / Online', x: 64 },
    { key: 'CHEQUE', label: 'Cheque', x: 96 },
    { key: 'OTHER', label: 'Other', x: 122 },
  ];

  for (const m of modes) {
    const checked = modeKey === m.key;
    doc.setDrawColor(40, 40, 48);
    doc.setLineWidth(0.3);
    doc.rect(m.x, modeY - 3, 3.2, 3.2);
    if (checked) {
      doc.setDrawColor(red[0], red[1], red[2]);
      doc.setLineWidth(0.5);
      doc.line(m.x + 0.6, modeY - 1.3, m.x + 1.4, modeY - 0.5);
      doc.line(m.x + 1.4, modeY - 0.5, m.x + 2.7, modeY - 2.3);
    }
    doc.setFont('helvetica', checked ? 'bold' : 'normal');
    doc.setTextColor(darkText[0], darkText[1], darkText[2]);
    doc.text(m.label, m.x + 4.6, modeY);
  }

  // Transaction / Cheque No. & Balance Due
  const refY = modeY + 6.5;
  const txRef = String(payment.transactionRef || '').trim();
  drawField('Transaction / Cheque No.:', txRef, 14, refY, 108);
  drawField('Balance Due (Rs.):', formatPdfCurrency(currentDuePaise), 114, refY, 196);

  // Signature lines
  const sigY = refY + 10.5;
  doc.setDrawColor(60, 65, 75);
  doc.setLineWidth(0.25);
  doc.line(14, sigY - 3.8, 56, sigY - 3.8);
  doc.line(146, sigY - 3.8, 196, sigY - 3.8);
  if (signatureDataUrl) {
    try {
      doc.addImage(signatureDataUrl, getImageFormatFromDataUrl(signatureDataUrl), 156, sigY - 11, 24, 6.5);
    } catch { /* ignore */ }
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(darkText[0], darkText[1], darkText[2]);
  doc.text('Parent / Student Signature', 14, sigY);
  doc.text('Authorised Signatory & Stamp', 196, sigY, { align: 'right' });

  // Footer note
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(mutedText[0], mutedText[1], mutedText[2]);
  doc.text(branding.footerText, 105, sigY + 4.8, { align: 'center' });

  doc.save(`receipt-${payment.receiptNumber}.pdf`);
}

export async function printReceiptHTML(
  payment: Record<string, unknown>,
  settings: Record<string, string | boolean | null> | null,
) {
  const student = (payment.student || {}) as {
    name?: string;
    fatherName?: string;
    admissionNumber?: string;
    rollNumber?: string;
    class?: { name?: string };
    section?: { name?: string };
  };
  const academicYear = payment.academicYear as { name?: string } | undefined;
  const branding = getReceiptBranding(settings);
  const particulars = resolveReceiptParticulars(payment);
  const amountRupees = Number(payment.amountPaise || 0) / 100;
  const currentDuePaise = Number(payment.currentDuePaise || 0);
  const modeKey = resolvePaymentModeKey(payment.paymentMethod);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const clsName = student.class?.name ? `Class ${student.class.name.replace(/^(class\s+)+/i, '')}` : '-';
  const secRollParts: string[] = [];
  if (student.section?.name) secRollParts.push(`Sec ${student.section.name}`);
  if (student.rollNumber) secRollParts.push(`Roll ${student.rollNumber}`);
  if (secRollParts.length === 0 && student.admissionNumber) secRollParts.push(student.admissionNumber);

  const periodText = String(payment.remarks || '').trim() || academicYear?.name || '';
  const txRef = String(payment.transactionRef || '').trim();
  const phoneDisplay = branding.phone || '______________';

  const checkBox = (checked: boolean, label: string) =>
    `<span class="chk"><span class="box">${checked ? '&#10003;' : ''}</span> ${escapeHtml(label)}</span>`;

  const rowsHtml = particulars.rows
    .map(
      (r) => `
      <tr>
        <td>${escapeHtml(r.label)}</td>
        <td class="amt">${r.amount ? escapeHtml(r.amount) : ''}</td>
      </tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Fee Receipt - ${escapeHtml(String(payment.receiptNumber || ''))}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #181824; }
    .receipt { border: 1.5px solid #b91c1c; padding: 10px 14px 8px; max-width: 740px; margin: 0 auto; }
    .hdr { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
    .logo { width: 64px; height: 64px; object-fit: contain; flex-shrink: 0; }
    .hdr-text { flex: 1; text-align: center; }
    .hdr-text h1 { margin: 0; color: #b91c1c; font-size: 21px; letter-spacing: 0.4px; }
    .hdr-text .loc { margin: 2px 0; color: #15803d; font-size: 12px; font-weight: 700; }
    .hdr-text .addr { margin: 1px 0; color: #4b5563; font-size: 10.5px; }
    .banner { background: #b91c1c; color: #fff; text-align: center; font-weight: 700; font-size: 13px; padding: 4px 0; margin: 4px -14px 10px; letter-spacing: 0.5px; }
    .row { display: flex; gap: 14px; margin-bottom: 6px; font-size: 11.5px; }
    .fld { display: flex; align-items: baseline; gap: 6px; flex: 1; }
    .fld .val { flex: 1; border-bottom: 1px solid #374151; font-weight: 600; min-height: 15px; padding: 0 3px; }
    table { width: 100%; border-collapse: collapse; margin: 8px 0 10px; font-size: 11.5px; }
    th, td { border: 1px solid #1f2937; padding: 5px 8px; }
    th { background: #fce7e7; text-align: left; font-weight: 700; }
    th.amt, td.amt { width: 150px; text-align: right; font-weight: 600; }
    th.amt { text-align: center; }
    tr.tot td { font-weight: 700; }
    .modes { display: flex; align-items: center; gap: 18px; margin: 8px 0; font-size: 11.5px; }
    .chk { display: inline-flex; align-items: center; gap: 5px; }
    .box { width: 12px; height: 12px; border: 1px solid #1f2937; display: inline-flex; align-items: center; justify-content: center; font-size: 10px; color: #b91c1c; font-weight: 700; }
    .sigs { display: flex; justify-content: space-between; margin-top: 26px; font-size: 11px; }
    .sigs div { border-top: 1px solid #374151; padding-top: 3px; min-width: 170px; }
    .sigs div:last-child { text-align: right; }
    .ftr { text-align: center; font-style: italic; font-size: 10px; color: #4b5563; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="receipt">
    <div class="hdr">
      ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
      <div class="hdr-text">
        <h1>${escapeHtml(branding.schoolName)}</h1>
        <div class="loc">${escapeHtml(branding.locationLine)}</div>
        <div class="addr">${escapeHtml(branding.addressLine)}</div>
        <div class="addr">UDISE Code: ${escapeHtml(branding.udiseCode)} &nbsp;|&nbsp; Mob: ${escapeHtml(phoneDisplay)}</div>
      </div>
    </div>
    <div class="banner">${payment.status === 'CANCELLED' ? 'CANCELLED — VOID RECEIPT' : 'FEE PAYMENT RECEIPT'}</div>
    <div class="row">
      <div class="fld"><span>Receipt No.:</span><span class="val">${escapeHtml(String(payment.receiptNumber || ''))}</span></div>
      <div class="fld" style="max-width:220px;"><span>Date:</span><span class="val">${escapeHtml(payment.paymentDate ? formatDate(payment.paymentDate as string) : '')}</span></div>
    </div>
    <div class="row">
      <div class="fld"><span>Student Name:</span><span class="val">${escapeHtml(String(student.name || ''))}</span></div>
    </div>
    <div class="row">
      <div class="fld"><span>Father's Name:</span><span class="val">${escapeHtml(String(student.fatherName || ''))}</span></div>
    </div>
    <div class="row">
      <div class="fld"><span>Class / Course:</span><span class="val">${escapeHtml(clsName)}</span></div>
      <div class="fld"><span>Batch / Roll No.:</span><span class="val">${escapeHtml(secRollParts.join(' / '))}</span></div>
    </div>
    <div class="row">
      <div class="fld"><span>Fee for Month / Period:</span><span class="val">${escapeHtml(periodText)}</span></div>
    </div>
    <table>
      <thead>
        <tr>
          <th>Particulars</th>
          <th class="amt">Amount (Rs.)</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
        <tr class="tot">
          <td>TOTAL PAID</td>
          <td class="amt">${escapeHtml(particulars.totalText)}</td>
        </tr>
      </tbody>
    </table>
    <div class="row">
      <div class="fld"><span>Amount in words: Rupees</span><span class="val">${escapeHtml(formatReceiptWords(amountRupees))}</span></div>
    </div>
    <div class="modes">
      <span>Payment Mode:</span>
      ${checkBox(modeKey === 'CASH', 'Cash')}
      ${checkBox(modeKey === 'UPI', 'UPI / Online')}
      ${checkBox(modeKey === 'CHEQUE', 'Cheque')}
      ${checkBox(modeKey === 'OTHER', 'Other')}
    </div>
    <div class="row">
      <div class="fld"><span>Transaction / Cheque No.:</span><span class="val">${escapeHtml(txRef)}</span></div>
      <div class="fld"><span>Balance Due (Rs.):</span><span class="val">${escapeHtml(formatPdfCurrency(currentDuePaise))}</span></div>
    </div>
    <div class="sigs">
      <div>Parent / Student Signature</div>
      <div style="position:relative;">
        ${signatureDataUrl ? `<img src="${signatureDataUrl}" style="position:absolute;right:18px;bottom:18px;height:26px;object-fit:contain;" />` : ''}
        Authorised Signatory &amp; Stamp
      </div>
    </div>
    <div class="ftr">${escapeHtml(branding.footerText)}</div>
  </div>
</body>
</html>`;

  const existing = document.getElementById('ckca-receipt-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'ckca-receipt-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  }, 150);
}

function printHiddenHtmlFrame(frameId: string, html: string) {
  const existing = document.getElementById(frameId);
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = frameId;
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  }, 180);
}

export interface ReportCardEntry {
  student: Record<string, unknown>;
  results: Record<string, unknown>[];
  summary: Record<string, unknown>;
  attendance: Record<string, number>;
  examName?: string;
  sessionName?: string;
}

export async function generateReportCardsPDF(
  entries: ReportCardEntry[],
  settings: Record<string, string | boolean | null> | null,
  customFilename?: string,
) {
  if (entries.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const photoCache = new Map<string, string | null>();
  await Promise.all(
    entries.map(async (entry) => {
      const p = entry.student.photoPath as string | undefined;
      if (p && !photoCache.has(p)) {
        photoCache.set(p, await loadImageDataUrl(p));
      }
    })
  );

  const crimson: [number, number, number] = [185, 28, 28];
  const green: [number, number, number] = [21, 128, 61];
  const pinkFill: [number, number, number] = [252, 231, 231];
  const darkInk: [number, number, number] = [24, 24, 36];
  const mutedInk: [number, number, number] = [75, 85, 99];

  entries.forEach((entry, idx) => {
    if (idx > 0) doc.addPage('a4', 'portrait');

    const { student, results, summary, attendance } = entry;
    const cls = student.class as { name?: string } | undefined;
    const sec = student.section as { name?: string } | undefined;
    const firstExam = (results[0]?.exam as { name?: string } | undefined)?.name;
    const examTitle = entry.examName || firstExam || 'ANNUAL EXAMINATION';
    const sessionLabel =
      entry.sessionName ||
      ((student.academicYear as { name?: string } | undefined)?.name) ||
      '';
    const stuPhoto = student.photoPath ? photoCache.get(student.photoPath as string) : null;

    // Outer frame
    doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
    doc.setLineWidth(0.6);
    doc.rect(10, 10, 190, 277);
    doc.setLineWidth(0.2);
    doc.rect(11.5, 11.5, 187, 274);

    if (logoDataUrl) {
      try {
        doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), 15, 14, 20, 20);
      } catch { /* ignore */ }
    }

    const headerCenterX = logoDataUrl ? 113 : 105;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(crimson[0], crimson[1], crimson[2]);
    doc.text(branding.schoolName, headerCenterX, 19.5, { align: 'center' });

    doc.setFontSize(9.5);
    doc.setTextColor(green[0], green[1], green[2]);
    doc.text(branding.locationLine, headerCenterX, 24.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
    doc.text(branding.addressLine, headerCenterX, 28.8, { align: 'center' });
    const phoneDisplay = branding.phone || '-';
    doc.text(`UDISE Code: ${branding.udiseCode}   |   Mob: ${phoneDisplay}`, headerCenterX, 32.8, { align: 'center' });

    // Ribbon
    doc.setFillColor(crimson[0], crimson[1], crimson[2]);
    doc.rect(11.5, 37, 187, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(255, 255, 255);
    const ribbonTitle = sessionLabel
      ? `PROGRESS REPORT CARD - ${examTitle.toUpperCase()} (${sessionLabel})`
      : `PROGRESS REPORT CARD - ${examTitle.toUpperCase()}`;
    doc.text(ribbonTitle, 105, 42.3, { align: 'center' });

    // Student Profile Card + Photo
    const boxY = 48;
    const boxW = stuPhoto ? 156 : 179;
    doc.setFillColor(248, 249, 252);
    doc.setDrawColor(215, 219, 230);
    doc.setLineWidth(0.3);
    doc.roundedRect(14, boxY, boxW, 29, 2, 2, 'FD');

    if (stuPhoto) {
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
      doc.rect(173, boxY, 23, 29, 'FD');
      try {
        doc.addImage(stuPhoto, getImageFormatFromDataUrl(stuPhoto), 173.8, boxY + 0.8, 21.4, 27.4);
      } catch { /* ignore */ }
    }

    const clsText = cls?.name ? `Class ${cls.name.replace(/^(class\s+)+/i, '')}` : '-';
    const classSection = sec?.name ? `${clsText} - Sec ${sec.name}` : clsText;
    const dobText = student.dateOfBirth ? formatDate(student.dateOfBirth as string) : '-';

    const drawMeta = (label: string, value: string, lx: number, ly: number, maxW = 55) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text(label, lx, ly);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
      doc.text(value || '-', lx + doc.getTextWidth(label) + 2, ly, { maxWidth: maxW });
    };

    drawMeta('Student Name:', String(student.name || '-'), 17, boxY + 7, 68);
    drawMeta('Admission No.:', String(student.admissionNumber || '-'), 102, boxY + 7, 45);
    drawMeta("Father's Name:", String(student.fatherName || '-'), 17, boxY + 14.5, 68);
    drawMeta('Roll No.:', String(student.rollNumber || '-'), 102, boxY + 14.5, 45);
    drawMeta('Class / Section:', classSection, 17, boxY + 22, 68);
    drawMeta('Date of Birth:', dobText, 102, boxY + 22, 45);

    // Subject Marks Table
    const tableData = results.map((r, rIdx) => {
      const subject = r.subject as { name?: string; passingMarks?: number } | undefined;
      const maxM = Number(r.maxMarks || 100);
      const passM = Number(subject?.passingMarks ?? 33);
      const obtM = Number(r.marksObtained || 0);
      const pct = maxM > 0 ? Math.round((obtM / maxM) * 10000) / 100 : 0;
      const status = obtM >= passM ? 'PASS' : 'FAIL';
      return [
        String(rIdx + 1),
        subject?.name || '-',
        String(maxM),
        String(passM),
        String(obtM),
        `${pct}%`,
        String(r.grade || '-'),
        status,
      ];
    });

    (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
      startY: boxY + 34,
      margin: { left: 14, right: 14 },
      head: [['#', 'Subject', 'Max Marks', 'Pass Marks', 'Obtained', '%', 'Grade', 'Status']],
      body: tableData.length > 0 ? tableData : [['-', 'No subject marks recorded for this exam', '-', '-', '-', '-', '-', '-']],
      theme: 'grid',
      headStyles: {
        fillColor: pinkFill,
        textColor: darkInk,
        fontStyle: 'bold',
        lineColor: [60, 65, 75],
        lineWidth: 0.25,
        halign: 'center',
      },
      styles: {
        font: 'helvetica',
        fontSize: 9,
        cellPadding: 3,
        textColor: darkInk,
        lineColor: [180, 185, 195],
        lineWidth: 0.2,
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        1: { halign: 'left', fontStyle: 'bold' },
        2: { halign: 'center', cellWidth: 21 },
        3: { halign: 'center', cellWidth: 21 },
        4: { halign: 'center', cellWidth: 22, fontStyle: 'bold' },
        5: { halign: 'center', cellWidth: 18 },
        6: { halign: 'center', cellWidth: 16, fontStyle: 'bold' },
        7: { halign: 'center', cellWidth: 20, fontStyle: 'bold' },
      },
      didParseCell: (data: { section: string; column: { index: number }; cell: { raw: unknown; styles: Record<string, unknown> } }) => {
        if (data.section === 'body' && data.column.index === 7) {
          if (data.cell.raw === 'FAIL') {
            data.cell.styles.textColor = [185, 28, 28];
          } else if (data.cell.raw === 'PASS') {
            data.cell.styles.textColor = [21, 128, 61];
          }
        }
      },
    });

    let curY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
    if (curY > 220) curY = 220;

    // Summary KPI Boxes
    const resultLabel = String(summary.result || 'PENDING').toUpperCase();
    const rankText = summary.rank ? `#${summary.rank}` : '-';
    const attText = attendance?.workingDays
      ? `${attendance.present || 0}/${attendance.workingDays} (${attendance.percentage || 0}%)`
      : '-';

    const cards = [
      { label: 'TOTAL MARKS', value: `${summary.totalObtained ?? 0} / ${summary.totalMax ?? 0}` },
      { label: 'PERCENTAGE', value: `${summary.percentage ?? 0}%` },
      { label: 'GRADE', value: String(summary.grade || '-') },
      { label: 'CLASS RANK', value: rankText },
      { label: 'FINAL RESULT', value: resultLabel, isResult: true },
    ];
    const cardW = 34.4;
    const gap = 1.75;
    cards.forEach((c, cIdx) => {
      const cx = 14 + cIdx * (cardW + gap);
      doc.setFillColor(248, 249, 252);
      doc.setDrawColor(215, 219, 230);
      doc.roundedRect(cx, curY, cardW, 17, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text(c.label, cx + cardW / 2, curY + 5.2, { align: 'center' });
      doc.setFontSize(10.5);
      if (c.isResult) {
        doc.setTextColor(
          resultLabel === 'PASS' ? green[0] : resultLabel === 'FAIL' ? crimson[0] : darkInk[0],
          resultLabel === 'PASS' ? green[1] : resultLabel === 'FAIL' ? crimson[1] : darkInk[1],
          resultLabel === 'PASS' ? green[2] : resultLabel === 'FAIL' ? crimson[2] : darkInk[2],
        );
      } else {
        doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
      }
      doc.text(c.value, cx + cardW / 2, curY + 12.8, { align: 'center' });
    });

    curY += 24;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
    doc.text(`Attendance Record:  ${attText}`, 14, curY);
    doc.text(
      `Remarks:  ${resultLabel === 'PASS' ? 'Congratulations! Passed with satisfactory performance.' : resultLabel === 'FAIL' ? 'Needs improvement in failed subject(s).' : 'Evaluation in progress.'}`,
      14,
      curY + 6.5,
    );

    // Signatures at bottom
    const sigY = 264;
    doc.setDrawColor(75, 85, 99);
    doc.setLineWidth(0.25);
    doc.line(15, sigY - 4, 60, sigY - 4);
    doc.line(82, sigY - 4, 128, sigY - 4);
    doc.line(148, sigY - 4, 195, sigY - 4);

    if (signatureDataUrl) {
      try {
        doc.addImage(signatureDataUrl, getImageFormatFromDataUrl(signatureDataUrl), 159, sigY - 12.5, 25, 7.5);
      } catch { /* ignore */ }
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
    doc.text('Parent / Guardian Sign', 37.5, sigY, { align: 'center' });
    doc.text('Class Teacher Sign', 105, sigY, { align: 'center' });
    doc.text(`${settings?.principalName || 'Principal'} & Stamp`, 171.5, sigY, { align: 'center' });

    const footerText =
      (settings?.reportCardFooter as string) ||
      (settings?.reportFooter as string) ||
      'Computer generated progress report card.';
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.5);
    doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
    doc.text(footerText, 105, 278, { align: 'center' });
  });

  const defaultName =
    entries.length === 1
      ? `report-card-${entries[0].student.admissionNumber || entries[0].student.name || 'student'}.pdf`
      : `class-report-cards-${new Date().toISOString().split('T')[0]}.pdf`;
  doc.save(customFilename || defaultName);
}

export async function generateReportCardPDF(
  student: Record<string, unknown>,
  results: Record<string, unknown>[],
  summary: Record<string, unknown>,
  attendance: Record<string, number>,
  settings: Record<string, string | boolean | null> | null,
  options?: { examName?: string; sessionName?: string },
) {
  await generateReportCardsPDF(
    [
      {
        student,
        results,
        summary,
        attendance,
        examName: options?.examName,
        sessionName: options?.sessionName,
      },
    ],
    settings,
    `report-card-${student.admissionNumber || 'student'}.pdf`,
  );
}

export async function printReportCardsHTML(
  entries: ReportCardEntry[],
  settings: Record<string, string | boolean | null> | null,
) {
  if (entries.length === 0) return;

  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const photoCache = new Map<string, string | null>();
  await Promise.all(
    entries.map(async (entry) => {
      const p = entry.student.photoPath as string | undefined;
      if (p && !photoCache.has(p)) {
        photoCache.set(p, await loadImageDataUrl(p));
      }
    })
  );

  const cardsHtml = entries
    .map((entry) => {
      const { student, results, summary, attendance } = entry;
      const cls = student.class as { name?: string } | undefined;
      const sec = student.section as { name?: string } | undefined;
      const firstExam = (results[0]?.exam as { name?: string } | undefined)?.name;
      const examTitle = entry.examName || firstExam || 'ANNUAL EXAMINATION';
      const sessionLabel =
        entry.sessionName ||
        ((student.academicYear as { name?: string } | undefined)?.name) ||
        '';
      const stuPhoto = student.photoPath ? photoCache.get(student.photoPath as string) : null;
      const clsText = cls?.name ? `Class ${cls.name.replace(/^(class\s+)+/i, '')}` : '-';
      const classSection = sec?.name ? `${clsText} - Sec ${sec.name}` : clsText;
      const dobText = student.dateOfBirth ? formatDate(student.dateOfBirth as string) : '-';
      const resultLabel = String(summary.result || 'PENDING').toUpperCase();
      const attText = attendance?.workingDays
        ? `${attendance.present || 0}/${attendance.workingDays} (${attendance.percentage || 0}%)`
        : '-';
      const footerText =
        (settings?.reportCardFooter as string) ||
        (settings?.reportFooter as string) ||
        'Computer generated progress report card.';

      const rowsHtml =
        results.length > 0
          ? results
              .map((r, rIdx) => {
                const subject = r.subject as { name?: string; passingMarks?: number } | undefined;
                const maxM = Number(r.maxMarks || 100);
                const passM = Number(subject?.passingMarks ?? 33);
                const obtM = Number(r.marksObtained || 0);
                const pct = maxM > 0 ? Math.round((obtM / maxM) * 10000) / 100 : 0;
                const passed = obtM >= passM;
                return `
                  <tr>
                    <td class="c">${rIdx + 1}</td>
                    <td class="l"><strong>${escapeHtml(subject?.name || '-')}</strong></td>
                    <td class="c">${maxM}</td>
                    <td class="c">${passM}</td>
                    <td class="c"><strong>${obtM}</strong></td>
                    <td class="c">${pct}%</td>
                    <td class="c"><strong>${escapeHtml(String(r.grade || '-'))}</strong></td>
                    <td class="c ${passed ? 'pass' : 'fail'}">${passed ? 'PASS' : 'FAIL'}</td>
                  </tr>`;
              })
              .join('')
          : `<tr><td colspan="8" class="c muted">No subject marks recorded for this exam</td></tr>`;

      return `
        <div class="rc-page">
          <div class="rc-inner">
            <div class="hdr">
              ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
              <div class="hdr-text">
                <h1>${escapeHtml(branding.schoolName)}</h1>
                <div class="loc">${escapeHtml(branding.locationLine)}</div>
                <div class="addr">${escapeHtml(branding.addressLine)}</div>
                <div class="addr">UDISE Code: ${escapeHtml(branding.udiseCode)} &nbsp;|&nbsp; Mob: ${escapeHtml(branding.phone || '-')}</div>
              </div>
            </div>
            <div class="ribbon">
              PROGRESS REPORT CARD - ${escapeHtml(examTitle.toUpperCase())}${sessionLabel ? ` (${escapeHtml(sessionLabel)})` : ''}
            </div>
            <div class="meta-wrap">
              <div class="meta-grid">
                <div><span>Student Name:</span><strong>${escapeHtml(String(student.name || '-'))}</strong></div>
                <div><span>Admission No.:</span><strong>${escapeHtml(String(student.admissionNumber || '-'))}</strong></div>
                <div><span>Father's Name:</span><strong>${escapeHtml(String(student.fatherName || '-'))}</strong></div>
                <div><span>Roll No.:</span><strong>${escapeHtml(String(student.rollNumber || '-'))}</strong></div>
                <div><span>Class / Section:</span><strong>${escapeHtml(classSection)}</strong></div>
                <div><span>Date of Birth:</span><strong>${escapeHtml(dobText)}</strong></div>
              </div>
              ${stuPhoto ? `<div class="stu-photo"><img src="${stuPhoto}" /></div>` : ''}
            </div>
            <table>
              <thead>
                <tr>
                  <th style="width:34px;">#</th>
                  <th class="l">Subject</th>
                  <th style="width:72px;">Max Marks</th>
                  <th style="width:72px;">Pass Marks</th>
                  <th style="width:76px;">Obtained</th>
                  <th style="width:58px;">%</th>
                  <th style="width:56px;">Grade</th>
                  <th style="width:66px;">Status</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
            <div class="kpis">
              <div class="kpi"><small>TOTAL MARKS</small><strong>${summary.totalObtained ?? 0} / ${summary.totalMax ?? 0}</strong></div>
              <div class="kpi"><small>PERCENTAGE</small><strong>${summary.percentage ?? 0}%</strong></div>
              <div class="kpi"><small>GRADE</small><strong>${escapeHtml(String(summary.grade || '-'))}</strong></div>
              <div class="kpi"><small>CLASS RANK</small><strong>${summary.rank ? `#${summary.rank}` : '-'}</strong></div>
              <div class="kpi"><small>FINAL RESULT</small><strong class="${resultLabel === 'PASS' ? 'pass' : resultLabel === 'FAIL' ? 'fail' : ''}">${escapeHtml(resultLabel)}</strong></div>
            </div>
            <div class="notes">
              <div><strong>Attendance Record:</strong> ${escapeHtml(attText)}</div>
              <div><strong>Remarks:</strong> ${escapeHtml(resultLabel === 'PASS' ? 'Congratulations! Passed with satisfactory performance.' : resultLabel === 'FAIL' ? 'Needs improvement in failed subject(s).' : 'Evaluation in progress.')}</div>
            </div>
            <div class="sigs">
              <div>Parent / Guardian Sign</div>
              <div>Class Teacher Sign</div>
              <div style="position:relative;">
                ${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}
                ${escapeHtml(String(settings?.principalName || 'Principal'))} &amp; Stamp
              </div>
            </div>
            <div class="ftr">${escapeHtml(footerText)}</div>
          </div>
        </div>
      `;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Report Cards</title>
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #181824; }
    .rc-page { border: 2px solid #b91c1c; padding: 3px; min-height: 277mm; display: flex; page-break-after: always; }
    .rc-page:last-child { page-break-after: auto; }
    .rc-inner { border: 1px solid #b91c1c; padding: 12px 14px; flex: 1; display: flex; flex-direction: column; }
    .hdr { display: flex; align-items: center; gap: 12px; }
    .logo { width: 64px; height: 64px; object-fit: contain; }
    .hdr-text { flex: 1; text-align: center; }
    .hdr-text h1 { margin: 0; color: #b91c1c; font-size: 21px; }
    .hdr-text .loc { color: #15803d; font-size: 12px; font-weight: 700; margin: 2px 0; }
    .hdr-text .addr { color: #4b5563; font-size: 10.5px; }
    .ribbon { background: #b91c1c; color: #fff; text-align: center; font-weight: 700; font-size: 12.5px; padding: 5px; margin: 10px 0; letter-spacing: 0.4px; }
    .meta-wrap { display: flex; gap: 10px; margin-bottom: 12px; }
    .meta-grid { flex: 1; background: #f8f9fc; border: 1px solid #d7dbe6; border-radius: 6px; padding: 10px 12px; display: grid; grid-template-columns: 1fr 1fr; gap: 6px 14px; font-size: 11.5px; }
    .meta-grid span { color: #4b5563; margin-right: 5px; }
    .stu-photo { width: 72px; height: 88px; border: 1.5px solid #b91c1c; padding: 2px; background: #fff; }
    .stu-photo img { width: 100%; height: 100%; object-fit: cover; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 7px 8px; }
    th { background: #fce7e7; color: #181824; font-weight: 700; }
    .c { text-align: center; }
    .l { text-align: left; }
    .pass { color: #15803d; font-weight: 700; }
    .fail { color: #b91c1c; font-weight: 700; }
    .muted { color: #6b7280; padding: 18px; }
    .kpis { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; margin-top: 14px; }
    .kpi { background: #f8f9fc; border: 1px solid #d7dbe6; border-radius: 6px; padding: 8px 6px; text-align: center; }
    .kpi small { display: block; font-size: 9px; font-weight: 700; color: #6b7280; margin-bottom: 4px; }
    .kpi strong { font-size: 13px; }
    .notes { margin-top: 14px; font-size: 11.5px; line-height: 1.7; }
    .sigs { margin-top: auto; padding-top: 44px; display: flex; justify-content: space-between; font-size: 11px; }
    .sigs > div { border-top: 1px solid #4b5563; min-width: 155px; text-align: center; padding-top: 4px; }
    .sig-img { position: absolute; left: 50%; transform: translateX(-50%); bottom: 20px; height: 26px; object-fit: contain; }
    .ftr { text-align: center; font-style: italic; font-size: 9.5px; color: #6b7280; margin-top: 12px; }
  </style>
</head>
<body>${cardsHtml}</body>
</html>`;

  printHiddenHtmlFrame('ckca-reportcard-print-frame', html);
}

export interface ClassResultSheetPDFData {
  examName: string;
  className: string;
  sectionName?: string;
  sessionName?: string;
  subjects: Array<{ id: string; name: string; maxMarks: number; passingMarks: number }>;
  rows: Array<{
    rollNumber?: string | null;
    admissionNumber?: string | null;
    studentName: string;
    totalObtained: number;
    totalMax: number;
    percentage: number;
    grade: string;
    rank?: number | null;
    status: string;
    subjectMarks: Record<string, { marksObtained: number | null; passed: boolean | null; entered: boolean }>;
  }>;
  summary: {
    totalStudents: number;
    evaluatedCount: number;
    passCount: number;
    failCount: number;
    passPercentage: number;
    averagePercentage: number;
  };
}

export async function generateClassResultSheetPDF(
  data: ClassResultSheetPDFData,
  settings: Record<string, string | boolean | null> | null,
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const pageWidth = doc.internal.pageSize.getWidth();
  const crimson: [number, number, number] = [185, 28, 28];
  const green: [number, number, number] = [21, 128, 61];
  const pinkFill: [number, number, number] = [252, 231, 231];

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), 12, 8, 16, 16);
    } catch { /* ignore */ }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(crimson[0], crimson[1], crimson[2]);
  doc.text(branding.schoolName, pageWidth / 2, 14, { align: 'center' });

  doc.setFontSize(10.5);
  doc.setTextColor(24, 24, 36);
  doc.text(`CLASS RESULT SHEET (TABULATION REGISTER) — ${data.examName.toUpperCase()}`, pageWidth / 2, 20, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(80, 85, 98);
  const subParts = [
    `Class ${data.className.replace(/^(class\s+)+/i, '')}`,
    data.sectionName ? `Section ${data.sectionName}` : 'All Sections',
    data.sessionName ? `Session ${data.sessionName}` : '',
    `Pass: ${data.summary.passCount}/${data.summary.evaluatedCount} (${data.summary.passPercentage}%)`,
    `Avg: ${data.summary.averagePercentage}%`,
  ].filter(Boolean);
  doc.text(subParts.join('  |  '), pageWidth / 2, 25.5, { align: 'center' });

  const subjectHeaders = data.subjects.map((s) => `${s.name}\n(/${s.maxMarks})`);
  const head = [['Roll', 'Adm No', 'Student Name', ...subjectHeaders, 'Total', '%', 'Grade', 'Rank', 'Result']];

  const body = data.rows.map((r) => [
    r.rollNumber || '-',
    r.admissionNumber || '-',
    r.studentName,
    ...data.subjects.map((s) => {
      const m = r.subjectMarks[s.id];
      if (!m || !m.entered || m.marksObtained === null) return '-';
      return m.passed === false ? `${m.marksObtained}*` : String(m.marksObtained);
    }),
    r.totalMax > 0 ? `${r.totalObtained}/${r.totalMax}` : '-',
    r.totalMax > 0 ? `${r.percentage}%` : '-',
    r.grade || '-',
    r.rank ? `#${r.rank}` : '-',
    r.status,
  ]);

  const subjStartCol = 3;
  const subjEndCol = 3 + data.subjects.length - 1;
  const resultCol = subjEndCol + 5;

  (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
    startY: 30,
    margin: { left: 10, right: 10 },
    head,
    body,
    theme: 'grid',
    headStyles: {
      fillColor: crimson,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.5,
      halign: 'center',
      valign: 'middle',
    },
    alternateRowStyles: { fillColor: [250, 250, 253] },
    styles: {
      fontSize: 7.8,
      cellPadding: 2,
      textColor: [24, 24, 36],
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: 11 },
      1: { cellWidth: 23 },
      2: { halign: 'left', fontStyle: 'bold', cellWidth: 38 },
    },
    didParseCell: (cellData: { section: string; column: { index: number }; cell: { raw: unknown; styles: Record<string, unknown> } }) => {
      if (cellData.section === 'body') {
        const val = String(cellData.cell.raw || '');
        if (cellData.column.index >= subjStartCol && cellData.column.index <= subjEndCol && val.endsWith('*')) {
          cellData.cell.styles.textColor = crimson;
          cellData.cell.styles.fontStyle = 'bold';
          cellData.cell.styles.fillColor = pinkFill;
        }
        if (cellData.column.index === resultCol) {
          if (val === 'PASS') {
            cellData.cell.styles.textColor = green;
            cellData.cell.styles.fontStyle = 'bold';
          } else if (val === 'FAIL') {
            cellData.cell.styles.textColor = crimson;
            cellData.cell.styles.fontStyle = 'bold';
          }
        }
      }
    },
  });

  const safeExam = data.examName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const safeCls = data.className.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`result-sheet-${safeCls}-${safeExam}.pdf`);
}

export async function printClassResultSheetHTML(
  data: ClassResultSheetPDFData,
  settings: Record<string, string | boolean | null> | null,
) {
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const subParts = [
    `Class ${data.className.replace(/^(class\s+)+/i, '')}`,
    data.sectionName ? `Section ${data.sectionName}` : 'All Sections',
    data.sessionName ? `Session ${data.sessionName}` : '',
    `Pass: ${data.summary.passCount}/${data.summary.evaluatedCount} (${data.summary.passPercentage}%)`,
    `Avg: ${data.summary.averagePercentage}%`,
  ].filter(Boolean);

  const thSubjects = data.subjects
    .map((s) => `<th>${escapeHtml(s.name)}<br/><small>(Max ${s.maxMarks} / Pass ${s.passingMarks})</small></th>`)
    .join('');

  const bodyRows = data.rows
    .map((r) => {
      const cells = data.subjects
        .map((s) => {
          const m = r.subjectMarks[s.id];
          if (!m || !m.entered || m.marksObtained === null) return `<td>-</td>`;
          return `<td class="${m.passed === false ? 'fail-cell' : ''}">${m.marksObtained}</td>`;
        })
        .join('');
      const stCls = r.status === 'PASS' ? 'pass' : r.status === 'FAIL' ? 'fail' : '';
      return `
        <tr>
          <td>${escapeHtml(r.rollNumber || '-')}</td>
          <td>${escapeHtml(r.admissionNumber || '-')}</td>
          <td class="l"><strong>${escapeHtml(r.studentName)}</strong></td>
          ${cells}
          <td><strong>${r.totalMax > 0 ? `${r.totalObtained}/${r.totalMax}` : '-'}</strong></td>
          <td>${r.totalMax > 0 ? `${r.percentage}%` : '-'}</td>
          <td><strong>${escapeHtml(r.grade || '-')}</strong></td>
          <td>${r.rank ? `#${r.rank}` : '-'}</td>
          <td class="${stCls}">${escapeHtml(r.status)}</td>
        </tr>`;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Class Result Sheet</title>
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #181824; }
    .hdr { display: flex; align-items: center; justify-content: center; gap: 12px; margin-bottom: 8px; }
    .logo { width: 48px; height: 48px; object-fit: contain; }
    .hdr-text { text-align: center; }
    h1 { margin: 0; color: #b91c1c; font-size: 18px; }
    .title { font-weight: 700; font-size: 13px; margin-top: 2px; }
    .sub { color: #4b5563; font-size: 11px; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 8px; }
    th, td { border: 1px solid #cbd5e1; padding: 5px 6px; text-align: center; }
    th { background: #b91c1c; color: #fff; font-weight: 700; }
    th small { font-weight: 400; font-size: 9px; opacity: 0.9; }
    td.l { text-align: left; }
    tr:nth-child(even) td { background: #fafafd; }
    .fail-cell { background: #fce7e7 !important; color: #b91c1c; font-weight: 700; }
    .pass { color: #15803d; font-weight: 700; }
    .fail { color: #b91c1c; font-weight: 700; }
    .note { font-size: 10px; color: #4b5563; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="hdr">
    ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
    <div class="hdr-text">
      <h1>${escapeHtml(branding.schoolName)}</h1>
      <div class="title">CLASS RESULT SHEET (TABULATION REGISTER) — ${escapeHtml(data.examName.toUpperCase())}</div>
      <div class="sub">${escapeHtml(subParts.join('  |  '))}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Roll</th>
        <th>Adm No</th>
        <th style="text-align:left;">Student Name</th>
        ${thSubjects}
        <th>Total</th>
        <th>%</th>
        <th>Grade</th>
        <th>Rank</th>
        <th>Result</th>
      </tr>
    </thead>
    <tbody>${bodyRows}</tbody>
  </table>
  <div class="note">* Highlighted red cells indicate marks below passing threshold.</div>
</body>
</html>`;

  printHiddenHtmlFrame('ckca-resultsheet-print-frame', html);
}

export interface UnpaidClassGroupPDF {
  className: string;
  students: Array<{
    rollNumber?: string;
    admissionNumber: string;
    name: string;
    fatherName?: string;
    sectionName?: string;
    phone?: string;
    totalFeePaise: number;
    paidFeePaise: number;
    pendingFeePaise: number;
    hasFeeRecord: boolean;
  }>;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function generateUnpaidStudentsPDF(
  groups: UnpaidClassGroupPDF[],
  settings: Record<string, unknown> | null,
  subtitle: string,
  reportTitle: string = 'CLASS-WISE UNPAID / PENDING FEES REPORT'
) {
  const doc = new jsPDF({ orientation: 'landscape' });
  const schoolName = (settings?.schoolName as string) || 'CK CAREER ACADEMY';
  const primaryRgb = hexToRgb(settings?.primaryColor as string);
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFontSize(16);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(primaryRgb[0], primaryRgb[1], primaryRgb[2]);
  doc.text(schoolName.toUpperCase(), pageWidth / 2, 14, { align: 'center' });

  doc.setTextColor(30, 30, 45);
  doc.setFontSize(11.5);
  doc.setFont('helvetica', 'bold');
  doc.text(reportTitle.toUpperCase(), pageWidth / 2, 21, { align: 'center' });

  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(95, 100, 115);
  doc.text(`${subtitle} | Printed: ${formatDate(new Date())}`, pageWidth / 2, 26.5, { align: 'center' });

  const totalStudents = groups.reduce((acc, g) => acc + g.students.length, 0);
  const grandTotalDue = groups.reduce(
    (acc, g) => acc + g.students.reduce((s, st) => s + st.pendingFeePaise, 0),
    0
  );

  // Summary bar
  doc.setFillColor(246, 244, 255);
  doc.setDrawColor(220, 223, 233);
  doc.roundedRect(14, 30, pageWidth - 28, 8.5, 1.5, 1.5, 'FD');
  doc.setFontSize(9);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(40, 40, 60);
  doc.text(`Total Students: ${totalStudents}`, 18, 35.6);
  doc.text(`Total Classes: ${groups.length}`, pageWidth / 2, 35.6, { align: 'center' });
  doc.setTextColor(180, 83, 9);
  doc.text(`Total Pending Due: ${formatPdfCurrency(grandTotalDue)}`, pageWidth - 18, 35.6, { align: 'right' });

  let curY = 45;

  for (const grp of groups) {
    if (curY > 172) {
      doc.addPage();
      curY = 16;
    }
    const classPending = grp.students.reduce((sum, s) => sum + s.pendingFeePaise, 0);

    doc.setFillColor(243, 238, 255);
    doc.setDrawColor(221, 214, 254);
    doc.rect(14, curY - 4.8, pageWidth - 28, 7, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(primaryRgb[0], primaryRgb[1], primaryRgb[2]);
    doc.text(
      `${grp.className} (${grp.students.length} ${grp.students.length === 1 ? 'student' : 'students'})`,
      17,
      curY
    );
    doc.setTextColor(180, 83, 9);
    doc.text(`Class Due: ${formatPdfCurrency(classPending)}`, pageWidth - 17, curY, { align: 'right' });

    const body = grp.students.map((s, idx) => {
      const statusLabel = !s.hasFeeRecord
        ? 'No Fee Set'
        : s.paidFeePaise > 0
          ? 'Partial Due'
          : 'Unpaid';
      return [
        String(idx + 1),
        s.rollNumber || '-',
        s.admissionNumber || '-',
        s.name,
        s.fatherName || '-',
        s.sectionName || '-',
        s.phone || '-',
        s.hasFeeRecord ? formatPdfCurrency(s.totalFeePaise) : '-',
        s.hasFeeRecord ? formatPdfCurrency(s.paidFeePaise) : '-',
        s.hasFeeRecord ? formatPdfCurrency(s.pendingFeePaise) : '-',
        statusLabel,
      ];
    });

    (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
      startY: curY + 2.2,
      head: [['#', 'Roll', 'Adm No', 'Student Name', "Father's Name", 'Sec', 'Phone', 'Total Fee', 'Paid', 'Pending Due', 'Status']],
      body,
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.3, textColor: [24, 24, 43], lineColor: [220, 223, 233] },
      alternateRowStyles: { fillColor: [249, 250, 253] },
      headStyles: { fillColor: primaryRgb, textColor: [255, 255, 255], fontStyle: 'bold', halign: 'left' },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        1: { halign: 'center', cellWidth: 14 },
        2: { cellWidth: 30 },
        5: { halign: 'center', cellWidth: 12 },
        6: { cellWidth: 26 },
        7: { halign: 'right', cellWidth: 26 },
        8: { halign: 'right', cellWidth: 26 },
        9: { halign: 'right', cellWidth: 28, fontStyle: 'bold', textColor: [180, 83, 9] },
        10: { halign: 'center', cellWidth: 22 },
      },
      margin: { left: 14, right: 14 },
    });

    curY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    doc.setPage(p);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(130, 135, 150);
    doc.text(`Page ${p} of ${pageCount}`, pageWidth - 14, doc.internal.pageSize.getHeight() - 7, { align: 'right' });
  }

  const stamp = new Date().toISOString().split('T')[0];
  doc.save(`class-wise-unpaid-fees-${stamp}.pdf`);
}

export function printUnpaidStudentsReport(
  groups: UnpaidClassGroupPDF[],
  settings: Record<string, unknown> | null,
  subtitle: string,
  reportTitle: string = 'Class-wise Unpaid / Pending Fees Student List'
) {
  const schoolName = escapeHtml((settings?.schoolName as string) || 'CK CAREER ACADEMY');
  const address = settings?.address ? `<p class="sub">${escapeHtml(String(settings.address))}</p>` : '';
  const totalStudents = groups.reduce((acc, g) => acc + g.students.length, 0);
  const grandTotalDue = groups.reduce(
    (acc, g) => acc + g.students.reduce((s, st) => s + st.pendingFeePaise, 0),
    0
  );

  const sectionsHtml = groups
    .map((grp) => {
      const classDue = grp.students.reduce((s, st) => s + st.pendingFeePaise, 0);
      const rowsHtml = grp.students
        .map((st, idx) => {
          const status = !st.hasFeeRecord
            ? 'No Fee Assigned'
            : st.paidFeePaise > 0
              ? 'Partial Due'
              : 'Unpaid';
          return `
            <tr>
              <td>${idx + 1}</td>
              <td>${escapeHtml(st.rollNumber || '-')}</td>
              <td>${escapeHtml(st.admissionNumber || '-')}</td>
              <td><strong>${escapeHtml(st.name)}</strong></td>
              <td>${escapeHtml(st.fatherName || '-')}</td>
              <td>${escapeHtml(st.sectionName || '-')}</td>
              <td>${escapeHtml(st.phone || '-')}</td>
              <td class="num">${st.hasFeeRecord ? escapeHtml(formatCurrency(st.totalFeePaise)) : '-'}</td>
              <td class="num">${st.hasFeeRecord ? escapeHtml(formatCurrency(st.paidFeePaise)) : '-'}</td>
              <td class="num due">${st.hasFeeRecord ? escapeHtml(formatCurrency(st.pendingFeePaise)) : '-'}</td>
              <td>${status}</td>
            </tr>
          `;
        })
        .join('');

      return `
        <div class="class-block">
          <div class="class-header">
            <span>${escapeHtml(grp.className)} (${grp.students.length} ${grp.students.length === 1 ? 'Student' : 'Students'})</span>
            <span>Class Due: ${escapeHtml(formatCurrency(classDue))}</span>
          </div>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>Roll No</th>
                <th>Adm No</th>
                <th>Student Name</th>
                <th>Father's Name</th>
                <th>Sec</th>
                <th>Phone</th>
                <th class="num">Total Fee</th>
                <th class="num">Paid</th>
                <th class="num">Pending Due</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      `;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Class-wise Unpaid Fees Report</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #18182b; margin: 0; font-size: 11px; }
    .header { text-align: center; border-bottom: 2px solid #7c3aed; padding-bottom: 8px; margin-bottom: 12px; }
    .header h1 { margin: 0; font-size: 18px; color: #5b21b6; letter-spacing: 0.4px; }
    .header h2 { margin: 4px 0 2px; font-size: 13px; color: #18182b; }
    .sub { margin: 2px 0; color: #4b5565; font-size: 10px; }
    .summary { display: flex; justify-content: space-between; background: #f8f9fc; border: 1px solid #dcdfe9; padding: 6px 10px; border-radius: 6px; margin-bottom: 12px; font-weight: 600; }
    .class-block { margin-bottom: 14px; page-break-inside: avoid; }
    .class-header { display: flex; justify-content: space-between; background: #f3eeff; color: #4c1d95; font-weight: 700; padding: 5px 8px; border: 1px solid #ddd6fe; border-bottom: none; border-radius: 4px 4px 0 0; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #dcdfe9; padding: 5px 6px; text-align: left; }
    th { background: #f8f9fc; font-size: 10px; text-transform: uppercase; color: #4b5565; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .due { color: #b45309; font-weight: 700; }
  </style>
</head>
<body>
  <div class="header">
    <h1>${schoolName}</h1>
    ${address}
    <h2>${escapeHtml(reportTitle)}</h2>
    <p class="sub">${escapeHtml(subtitle)} &bull; Printed on ${escapeHtml(formatDate(new Date()))}</p>
  </div>
  <div class="summary">
    <span>Total Students: ${totalStudents}</span>
    <span>Total Classes: ${groups.length}</span>
    <span>Total Pending Fee Due: ${escapeHtml(formatCurrency(grandTotalDue))}</span>
  </div>
  ${sectionsHtml}
</body>
</html>`;

  const existing = document.getElementById('ckca-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'ckca-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  }, 150);
}

export interface StudentIDCardData {
  id: string;
  name: string;
  admissionNumber: string;
  studentId?: string;
  rollNumber?: string | null;
  fatherName?: string | null;
  dateOfBirth?: string | null;
  bloodGroup?: string | null;
  phone?: string | null;
  fatherMobile?: string | null;
  address?: string | null;
  photoPath?: string | null;
  className?: string | null;
  sectionName?: string | null;
  sessionName?: string | null;
}

export async function generateStudentIDCardsPDF(
  students: StudentIDCardData[],
  settings: Record<string, string | boolean | null> | null,
  defaultSessionName?: string
) {
  if (students.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(
    settings as Record<string, string | boolean | null> | null
  );
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const photoCache = new Map<string, string | null>();
  await Promise.all(
    students.map(async (st) => {
      if (st.photoPath && !photoCache.has(st.photoPath)) {
        photoCache.set(st.photoPath, await loadImageDataUrl(st.photoPath));
      }
    })
  );

  const cardW = 58;
  const cardH = 90;
  const cols = 3;
  const rowsPerPage = 2;
  const perPage = cols * rowsPerPage;
  const startX = 11;
  const startY = 14;
  const gapX = 7;
  const gapY = 14;

  const crimson: [number, number, number] = [185, 28, 28];
  const darkInk: [number, number, number] = [24, 24, 36];
  const mutedInk: [number, number, number] = [85, 92, 110];
  const greenInk: [number, number, number] = [21, 128, 61];

  students.forEach((st, idx) => {
    if (idx > 0 && idx % perPage === 0) {
      doc.addPage();
    }
    const pos = idx % perPage;
    const col = pos % cols;
    const row = Math.floor(pos / cols);
    const x = startX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);

    // Outer cut guide + rounded card frame
    doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
    doc.setLineWidth(0.45);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'FD');

    // Top crimson header
    doc.setFillColor(crimson[0], crimson[1], crimson[2]);
    doc.roundedRect(x, y, cardW, 17, 2.5, 2.5, 'F');
    doc.rect(x, y + 12, cardW, 5, 'F');

    if (logoDataUrl) {
      try {
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(x + 2.5, y + 2.5, 9.5, 9.5, 1.2, 1.2, 'F');
        doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), x + 3, y + 3, 8.5, 8.5);
      } catch { /* ignore invalid logo */ }
    }

    const headerTextX = logoDataUrl ? x + 35 : x + cardW / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(logoDataUrl ? 7.6 : 8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(branding.schoolName, headerTextX, y + 6.4, { align: 'center', maxWidth: cardW - (logoDataUrl ? 15 : 6) });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.3);
    doc.text(branding.locationLine, headerTextX, y + 10.2, { align: 'center', maxWidth: cardW - (logoDataUrl ? 15 : 6) });

    // Sub-ribbon: STUDENT IDENTITY CARD
    doc.setFillColor(252, 231, 231);
    doc.rect(x + 0.3, y + 13.5, cardW - 0.6, 4.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(crimson[0], crimson[1], crimson[2]);
    doc.text('STUDENT IDENTITY CARD', x + cardW / 2, y + 16.5, { align: 'center' });

    // Student photo box
    const photoW = 20;
    const photoH = 23;
    const photoX = x + (cardW - photoW) / 2;
    const photoY = y + 19.8;
    doc.setFillColor(246, 245, 252);
    doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
    doc.setLineWidth(0.35);
    doc.roundedRect(photoX, photoY, photoW, photoH, 1.5, 1.5, 'FD');

    const stuPhoto = st.photoPath ? photoCache.get(st.photoPath) : null;
    if (stuPhoto) {
      try {
        doc.addImage(stuPhoto, getImageFormatFromDataUrl(stuPhoto), photoX + 0.5, photoY + 0.5, photoW - 1, photoH - 1);
      } catch { /* ignore */ }
    } else {
      const initials = (st.name || 'S')
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text(initials || 'ID', x + cardW / 2, photoY + 13, { align: 'center' });
    }

    // Student Name & Class pill
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
    doc.text(String(st.name || '').toUpperCase(), x + cardW / 2, y + 47.4, {
      align: 'center',
      maxWidth: cardW - 6,
    });

    const rawCls = String(st.className || '').trim();
    const cleanCls = rawCls ? `Class ${rawCls.replace(/^(class\s+)+/i, '') || rawCls}` : 'Student';
    const clsLabel = st.sectionName ? `${cleanCls} - Sec ${st.sectionName}` : cleanCls;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(greenInk[0], greenInk[1], greenInk[2]);
    doc.text(clsLabel, x + cardW / 2, y + 51.2, { align: 'center' });

    // Details Grid
    let dy = y + 56;
    const drawDetail = (label: string, val: string) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text(label, x + 3.5, dy);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
      doc.text(val || '-', x + 18, dy, { maxWidth: cardW - 21.5 });
      dy += 4.3;
    };

    drawDetail('Adm No:', st.admissionNumber || '-');
    drawDetail('Roll No:', st.rollNumber || '-');
    drawDetail("Father:", st.fatherName || '-');
    const dobText = st.dateOfBirth ? formatDate(st.dateOfBirth) : '-';
    const bloodText = st.bloodGroup ? ` | Blood: ${st.bloodGroup}` : '';
    drawDetail('D.O.B.:', `${dobText}${bloodText}`);
    drawDetail('Mobile:', st.phone || st.fatherMobile || '-');

    const addr = String(st.address || '').trim();
    if (addr) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text('Address:', x + 3.5, dy);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
      const truncated = addr.length > 44 ? `${addr.slice(0, 42)}...` : addr;
      doc.text(truncated, x + 18, dy, { maxWidth: cardW - 21.5 });
    }

    // Bottom footer strip
    const footY = y + cardH - 8.5;
    doc.setFillColor(248, 249, 252);
    doc.setDrawColor(225, 228, 236);
    doc.line(x + 0.5, footY, x + cardW - 0.5, footY);

    const sessionTxt = st.sessionName || defaultSessionName || '2026-27';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(crimson[0], crimson[1], crimson[2]);
    doc.text(`Session: ${sessionTxt}`, x + 3.5, y + cardH - 3);

    if (signatureDataUrl) {
      try {
        doc.addImage(signatureDataUrl, getImageFormatFromDataUrl(signatureDataUrl), x + cardW - 18, footY + 0.5, 13, 3.8);
      } catch { /* ignore */ }
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.5);
    doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
    doc.text('Principal Sign', x + cardW - 3.5, y + cardH - 2.3, { align: 'right' });
  });

  const fileLabel =
    students.length === 1
      ? `id-card-${students[0].admissionNumber || students[0].name.replace(/\s+/g, '-')}.pdf`
      : `student-id-cards-${new Date().toISOString().split('T')[0]}.pdf`;
  doc.save(fileLabel);
}

export async function printStudentIDCardsHTML(
  students: StudentIDCardData[],
  settings: Record<string, string | boolean | null> | null,
  defaultSessionName?: string
) {
  if (students.length === 0) return;

  const branding = getReceiptBranding(
    settings as Record<string, string | boolean | null> | null
  );
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const photoCache = new Map<string, string | null>();
  await Promise.all(
    students.map(async (st) => {
      if (st.photoPath && !photoCache.has(st.photoPath)) {
        photoCache.set(st.photoPath, await loadImageDataUrl(st.photoPath));
      }
    })
  );

  const cardsHtml = students
    .map((st) => {
      const stuPhoto = st.photoPath ? photoCache.get(st.photoPath) : null;
      const initials = (st.name || 'S')
        .split(/\s+/)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('');
      const rawCls = String(st.className || '').trim();
      const cleanCls = rawCls ? `Class ${rawCls.replace(/^(class\s+)+/i, '') || rawCls}` : 'Student';
      const clsLabel = st.sectionName ? `${cleanCls} - Sec ${st.sectionName}` : cleanCls;
      const dobText = st.dateOfBirth ? formatDate(st.dateOfBirth) : '-';
      const bloodText = st.bloodGroup ? ` | Blood: ${st.bloodGroup}` : '';
      const sessionTxt = st.sessionName || defaultSessionName || '2026-27';

      return `
        <div class="id-card">
          <div class="card-top">
            ${logoDataUrl ? `<img class="card-logo" src="${logoDataUrl}" />` : ''}
            <div class="card-school">
              <div class="school-name">${escapeHtml(branding.schoolName)}</div>
              <div class="school-loc">${escapeHtml(branding.locationLine)}</div>
            </div>
          </div>
          <div class="card-ribbon">STUDENT IDENTITY CARD</div>
          <div class="photo-wrap">
            ${
              stuPhoto
                ? `<img src="${stuPhoto}" alt="${escapeHtml(st.name)}" />`
                : `<span class="initials">${escapeHtml(initials || 'ID')}</span>`
            }
          </div>
          <div class="stu-name">${escapeHtml(String(st.name || '').toUpperCase())}</div>
          <div class="stu-cls">${escapeHtml(clsLabel)}</div>
          <div class="details">
            <div><span>Adm No:</span><strong>${escapeHtml(st.admissionNumber || '-')}</strong></div>
            <div><span>Roll No:</span><strong>${escapeHtml(st.rollNumber || '-')}</strong></div>
            <div><span>Father:</span><strong>${escapeHtml(st.fatherName || '-')}</strong></div>
            <div><span>D.O.B.:</span><strong>${escapeHtml(dobText + bloodText)}</strong></div>
            <div><span>Mobile:</span><strong>${escapeHtml(st.phone || st.fatherMobile || '-')}</strong></div>
            ${st.address ? `<div><span>Address:</span><strong>${escapeHtml(st.address)}</strong></div>` : ''}
          </div>
          <div class="card-foot">
            <span class="sess">Session: ${escapeHtml(sessionTxt)}</span>
            <span class="sign">
              ${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}
              <span>Principal Sign</span>
            </span>
          </div>
        </div>
      `;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Student ID Cards</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #181824; }
    .grid { display: grid; grid-template-columns: repeat(3, 58mm); gap: 10mm 7mm; justify-content: center; }
    .id-card {
      width: 58mm; min-height: 90mm; border: 1.4px solid #b91c1c; border-radius: 7px;
      overflow: hidden; display: flex; flex-direction: column; page-break-inside: avoid; background: #fff;
    }
    .card-top { background: #b91c1c; color: #fff; padding: 6px 7px; display: flex; align-items: center; gap: 6px; }
    .card-logo { width: 28px; height: 28px; background: #fff; border-radius: 4px; object-fit: contain; padding: 1px; flex-shrink: 0; }
    .card-school { flex: 1; text-align: center; }
    .school-name { font-size: 9.5px; font-weight: 800; line-height: 1.15; }
    .school-loc { font-size: 7px; opacity: 0.95; margin-top: 1px; }
    .card-ribbon { background: #fce7e7; color: #b91c1c; text-align: center; font-size: 8px; font-weight: 800; padding: 2.5px 0; letter-spacing: 0.4px; }
    .photo-wrap {
      width: 20mm; height: 23mm; margin: 7px auto 5px; border: 1.2px solid #b91c1c; border-radius: 4px;
      overflow: hidden; display: flex; align-items: center; justify-content: center; background: #f8f9fc;
    }
    .photo-wrap img { width: 100%; height: 100%; object-fit: cover; }
    .initials { font-size: 15px; font-weight: 700; color: #646987; }
    .stu-name { text-align: center; font-size: 11px; font-weight: 800; padding: 0 6px; line-height: 1.2; }
    .stu-cls { text-align: center; font-size: 8.5px; font-weight: 700; color: #15803d; margin-top: 2px; margin-bottom: 5px; }
    .details { padding: 0 7px; font-size: 8px; line-height: 1.45; flex: 1; }
    .details div { display: flex; gap: 4px; }
    .details span { color: #55597a; font-weight: 700; width: 42px; flex-shrink: 0; }
    .details strong { color: #181824; font-weight: 600; word-break: break-word; }
    .card-foot {
      margin-top: 6px; padding: 4px 7px; background: #f8f9fc; border-top: 1px solid #e1e4ec;
      display: flex; align-items: flex-end; justify-content: space-between; font-size: 7.5px;
    }
    .sess { color: #b91c1c; font-weight: 700; }
    .sign { display: flex; flex-direction: column; align-items: flex-end; color: #55597a; }
    .sig-img { height: 12px; object-fit: contain; margin-bottom: 1px; }
  </style>
</head>
<body>
  <div class="grid">${cardsHtml}</div>
</body>
</html>`;

  const existing = document.getElementById('ckca-idcard-print-frame');
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = 'ckca-idcard-print-frame';
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const doc = iframe.contentWindow?.document;
  if (!doc) return;
  doc.open();
  doc.write(html);
  doc.close();

  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  }, 150);
}

// ==================== ADMIT CARDS / HALL TICKETS ====================

export interface AdmitCardScheduleItem {
  subjectName: string;
  examDate: string;
  startTime: string;
  endTime: string;
  roomNo?: string;
}

export interface AdmitCardStudent {
  id: string;
  name: string;
  admissionNumber: string;
  rollNumber?: string | null;
  fatherName?: string | null;
  dateOfBirth?: string | null;
  photoPath?: string | null;
  className?: string | null;
  sectionName?: string | null;
}

export async function generateAdmitCardsPDF(
  examName: string,
  sessionName: string,
  schedule: AdmitCardScheduleItem[],
  students: AdmitCardStudent[],
  settings: Record<string, string | boolean | null> | null,
) {
  if (students.length === 0) return;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const photoCache = new Map<string, string | null>();
  await Promise.all(
    students.map(async (s) => {
      if (s.photoPath && !photoCache.has(s.photoPath)) {
        photoCache.set(s.photoPath, await loadImageDataUrl(s.photoPath));
      }
    })
  );

  const crimson: [number, number, number] = [185, 28, 28];
  const green: [number, number, number] = [21, 128, 61];
  const darkInk: [number, number, number] = [24, 24, 36];
  const mutedInk: [number, number, number] = [75, 85, 99];

  // 2 Admit Cards per A4 portrait page (top half y=10..142, bottom half y=152..284)
  students.forEach((stu, idx) => {
    const slot = idx % 2;
    if (idx > 0 && slot === 0) doc.addPage('a4', 'portrait');
    const y0 = slot === 0 ? 10 : 152;
    const cardH = 132;
    const cardW = 190;
    const x0 = 10;

    doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
    doc.setLineWidth(0.55);
    doc.rect(x0, y0, cardW, cardH);

    if (logoDataUrl) {
      try {
        doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), x0 + 3, y0 + 2.5, 16, 16);
      } catch { /* ignore */ }
    }

    const cx = logoDataUrl ? x0 + 102 : x0 + 95;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(crimson[0], crimson[1], crimson[2]);
    doc.text(branding.schoolName, cx, y0 + 8, { align: 'center' });

    doc.setFontSize(8.2);
    doc.setTextColor(green[0], green[1], green[2]);
    doc.text(branding.locationLine, cx, y0 + 12.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
    doc.text(branding.addressLine, cx, y0 + 16.5, { align: 'center' });

    // Banner
    doc.setFillColor(crimson[0], crimson[1], crimson[2]);
    doc.rect(x0 + 0.3, y0 + 19.5, cardW - 0.6, 6.2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(255, 255, 255);
    doc.text(
      `ADMIT CARD - ${examName.toUpperCase()}${sessionName ? ` (${sessionName})` : ''}`,
      x0 + cardW / 2,
      y0 + 23.8,
      { align: 'center' }
    );

    // Student photo box
    const stuPhoto = stu.photoPath ? photoCache.get(stu.photoPath) : null;
    doc.setFillColor(248, 249, 252);
    doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
    doc.rect(x0 + cardW - 26, y0 + 28, 22, 26, 'FD');
    if (stuPhoto) {
      try {
        doc.addImage(stuPhoto, getImageFormatFromDataUrl(stuPhoto), x0 + cardW - 25.3, y0 + 28.7, 20.6, 24.6);
      } catch { /* ignore */ }
    } else {
      doc.setFontSize(7);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text('PHOTO', x0 + cardW - 15, y0 + 42, { align: 'center' });
    }

    const clsText = stu.className ? `Class ${stu.className.replace(/^(class\s+)+/i, '')}` : '-';
    const clsLabel = stu.sectionName ? `${clsText} - Sec ${stu.sectionName}` : clsText;
    const drawPair = (lbl: string, val: string, lx: number, ly: number, maxW = 50) => {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text(lbl, lx, ly);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
      doc.text(val || '-', lx + doc.getTextWidth(lbl) + 1.5, ly, { maxWidth: maxW });
    };

    drawPair('Student Name:', stu.name, x0 + 4, y0 + 33, 62);
    drawPair('Roll No.:', stu.rollNumber || '-', x0 + 95, y0 + 33, 35);
    drawPair("Father's Name:", stu.fatherName || '-', x0 + 4, y0 + 39.5, 62);
    drawPair('Adm No.:', stu.admissionNumber || '-', x0 + 95, y0 + 39.5, 35);
    drawPair('Class / Sec:', clsLabel, x0 + 4, y0 + 46, 62);
    drawPair('D.O.B.:', stu.dateOfBirth ? formatDate(stu.dateOfBirth) : '-', x0 + 95, y0 + 46, 35);

    // Compact Exam Timetable table inside card (up to 6 subjects fit nicely)
    const schedRows = schedule.slice(0, 7).map((sc, sIdx) => [
      String(sIdx + 1),
      sc.subjectName,
      sc.examDate ? formatDate(sc.examDate) : '-',
      sc.startTime && sc.endTime ? `${sc.startTime} - ${sc.endTime}` : '-',
      sc.roomNo || '-',
    ]);

    if (schedRows.length > 0) {
      (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
        startY: y0 + 56,
        margin: { left: x0 + 4, right: 14 },
        tableWidth: cardW - 8,
        head: [['#', 'Subject', 'Date', 'Timing', 'Room']],
        body: schedRows,
        theme: 'grid',
        styles: { fontSize: 7.2, cellPadding: 1.5, textColor: darkInk, halign: 'center' },
        headStyles: { fillColor: [252, 231, 231], textColor: darkInk, fontStyle: 'bold' },
        columnStyles: {
          0: { cellWidth: 8 },
          1: { halign: 'left', fontStyle: 'bold' },
        },
      });
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
      doc.text('Exam permitted for all enrolled subjects as per school date sheet.', x0 + 4, y0 + 62);
    }

    // Footer & Signatures
    const sigY = y0 + cardH - 6;
    doc.setDrawColor(75, 85, 99);
    doc.setLineWidth(0.25);
    doc.line(x0 + 6, sigY - 3.5, x0 + 54, sigY - 3.5);
    doc.line(x0 + cardW - 54, sigY - 3.5, x0 + cardW - 6, sigY - 3.5);
    if (signatureDataUrl) {
      try {
        doc.addImage(signatureDataUrl, getImageFormatFromDataUrl(signatureDataUrl), x0 + cardW - 42, sigY - 11, 22, 6.5);
      } catch { /* ignore */ }
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
    doc.text('Candidate Signature', x0 + 30, sigY, { align: 'center' });
    doc.text(`${settings?.principalName || 'Principal'} & Stamp`, x0 + cardW - 30, sigY, { align: 'center' });

    if (slot === 0 && idx < students.length - 1) {
      doc.setDrawColor(180, 185, 195);
      doc.setLineDashPattern([2, 2], 0);
      doc.line(10, 147, 200, 147);
      doc.setLineDashPattern([], 0);
    }
  });

  doc.save(`admit-cards-${examName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
}

export async function printAdmitCardsHTML(
  examName: string,
  sessionName: string,
  schedule: AdmitCardScheduleItem[],
  students: AdmitCardStudent[],
  settings: Record<string, string | boolean | null> | null,
) {
  if (students.length === 0) return;
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const photoCache = new Map<string, string | null>();
  await Promise.all(
    students.map(async (s) => {
      if (s.photoPath && !photoCache.has(s.photoPath)) {
        photoCache.set(s.photoPath, await loadImageDataUrl(s.photoPath));
      }
    })
  );

  const cardsHtml = students
    .map((stu) => {
      const stuPhoto = stu.photoPath ? photoCache.get(stu.photoPath) : null;
      const clsText = stu.className ? `Class ${stu.className.replace(/^(class\s+)+/i, '')}` : '-';
      const clsLabel = stu.sectionName ? `${clsText} - Sec ${stu.sectionName}` : clsText;
      const rowsHtml = schedule
        .slice(0, 7)
        .map(
          (sc, i) => `
          <tr>
            <td>${i + 1}</td>
            <td class="l"><strong>${escapeHtml(sc.subjectName)}</strong></td>
            <td>${sc.examDate ? escapeHtml(formatDate(sc.examDate)) : '-'}</td>
            <td>${sc.startTime && sc.endTime ? `${escapeHtml(sc.startTime)} - ${escapeHtml(sc.endTime)}` : '-'}</td>
            <td>${escapeHtml(sc.roomNo || '-')}</td>
          </tr>`
        )
        .join('');

      return `
        <div class="admit-card">
          <div class="hdr">
            ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
            <div class="hdr-text">
              <h1>${escapeHtml(branding.schoolName)}</h1>
              <div class="loc">${escapeHtml(branding.locationLine)}</div>
              <div class="addr">${escapeHtml(branding.addressLine)}</div>
            </div>
          </div>
          <div class="banner">ADMIT CARD - ${escapeHtml(examName.toUpperCase())}${sessionName ? ` (${escapeHtml(sessionName)})` : ''}</div>
          <div class="stu-wrap">
            <div class="stu-meta">
              <div><span>Student Name:</span><strong>${escapeHtml(stu.name)}</strong></div>
              <div><span>Roll No.:</span><strong>${escapeHtml(stu.rollNumber || '-')}</strong></div>
              <div><span>Father's Name:</span><strong>${escapeHtml(stu.fatherName || '-')}</strong></div>
              <div><span>Adm No.:</span><strong>${escapeHtml(stu.admissionNumber || '-')}</strong></div>
              <div><span>Class / Sec:</span><strong>${escapeHtml(clsLabel)}</strong></div>
              <div><span>D.O.B.:</span><strong>${stu.dateOfBirth ? escapeHtml(formatDate(stu.dateOfBirth)) : '-'}</strong></div>
            </div>
            <div class="photo">${stuPhoto ? `<img src="${stuPhoto}" />` : '<span>PHOTO</span>'}</div>
          </div>
          ${
            rowsHtml
              ? `<table><thead><tr><th>#</th><th class="l">Subject</th><th>Date</th><th>Timing</th><th>Room</th></tr></thead><tbody>${rowsHtml}</tbody></table>`
              : `<p class="empty-msg">Exam permitted for all enrolled subjects as per school date sheet.</p>`
          }
          <div class="sigs">
            <div>Candidate Signature</div>
            <div style="position:relative;">
              ${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}
              ${escapeHtml(String(settings?.principalName || 'Principal'))} &amp; Stamp
            </div>
          </div>
        </div>`;
    })
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Admit Cards - ${escapeHtml(examName)}</title>
  <style>
    @page { size: A4 portrait; margin: 8mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #181824; }
    .admit-card { border: 1.5px solid #b91c1c; padding: 10px 12px; margin-bottom: 10mm; min-height: 128mm; display: flex; flex-direction: column; page-break-inside: avoid; }
    .hdr { display: flex; align-items: center; gap: 10px; }
    .logo { width: 48px; height: 48px; object-fit: contain; }
    .hdr-text { flex: 1; text-align: center; }
    h1 { margin: 0; color: #b91c1c; font-size: 17px; }
    .loc { color: #15803d; font-size: 10.5px; font-weight: 700; }
    .addr { color: #4b5563; font-size: 9.5px; }
    .banner { background: #b91c1c; color: #fff; text-align: center; font-weight: 700; font-size: 11px; padding: 4px; margin: 6px 0 8px; }
    .stu-wrap { display: flex; gap: 10px; margin-bottom: 8px; }
    .stu-meta { flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 5px 12px; font-size: 10.5px; }
    .stu-meta span { color: #4b5563; margin-right: 4px; }
    .photo { width: 64px; height: 76px; border: 1px solid #b91c1c; display: flex; align-items: center; justify-content: center; font-size: 9px; color: #6b7280; overflow: hidden; }
    .photo img { width: 100%; height: 100%; object-fit: cover; }
    table { width: 100%; border-collapse: collapse; font-size: 9.5px; }
    th, td { border: 1px solid #cbd5e1; padding: 4px 6px; text-align: center; }
    th { background: #fce7e7; font-weight: 700; }
    .l { text-align: left; }
    .empty-msg { font-style: italic; font-size: 10.5px; color: #4b5563; }
    .sigs { margin-top: auto; padding-top: 26px; display: flex; justify-content: space-between; font-size: 10px; }
    .sigs > div { border-top: 1px solid #4b5563; min-width: 150px; text-align: center; padding-top: 3px; }
    .sig-img { position: absolute; left: 50%; transform: translateX(-50%); bottom: 16px; height: 22px; object-fit: contain; }
  </style>
</head>
<body>${cardsHtml}</body>
</html>`;

  printHiddenHtmlFrame('ckca-admitcard-print-frame', html);
}

// ==================== TRANSFER / BONAFIDE / CHARACTER CERTIFICATES ====================

export type CertificateType = 'TC' | 'BONAFIDE' | 'CHARACTER';

export interface StudentCertificateData {
  type: CertificateType;
  certificateNo: string;
  issueDate: string;
  studentName: string;
  fatherName?: string;
  motherName?: string;
  admissionNumber: string;
  dateOfBirth?: string | null;
  admissionDate?: string | null;
  className?: string;
  sectionName?: string;
  sessionName?: string;
  leavingDate?: string;
  leavingReason?: string;
  conduct?: string;
  remarks?: string;
  photoPath?: string | null;
}

export async function generateStudentCertificatePDF(
  cert: StudentCertificateData,
  settings: Record<string, string | boolean | null> | null,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);
  const stuPhoto = await loadImageDataUrl(cert.photoPath);

  const crimson: [number, number, number] = [185, 28, 28];
  const green: [number, number, number] = [21, 128, 61];
  const darkInk: [number, number, number] = [24, 24, 36];
  const mutedInk: [number, number, number] = [75, 85, 99];

  // Double certificate border
  doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
  doc.setLineWidth(0.9);
  doc.rect(12, 12, 186, 273);
  doc.setLineWidth(0.25);
  doc.rect(14.5, 14.5, 181, 268);

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), 18, 18, 22, 22);
    } catch { /* ignore */ }
  }

  const cx = logoDataUrl ? 113 : 105;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(crimson[0], crimson[1], crimson[2]);
  doc.text(branding.schoolName, cx, 24, { align: 'center' });

  doc.setFontSize(10);
  doc.setTextColor(green[0], green[1], green[2]);
  doc.text(branding.locationLine, cx, 30, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(mutedInk[0], mutedInk[1], mutedInk[2]);
  doc.text(branding.addressLine, cx, 35, { align: 'center' });
  doc.text(`UDISE Code: ${branding.udiseCode}   |   Mob: ${branding.phone || '-'}`, cx, 39.5, { align: 'center' });

  const titleMap: Record<CertificateType, string> = {
    TC: 'TRANSFER CERTIFICATE (T.C.)',
    BONAFIDE: 'BONAFIDE STUDENT CERTIFICATE',
    CHARACTER: 'CHARACTER CERTIFICATE',
  };

  doc.setFillColor(crimson[0], crimson[1], crimson[2]);
  doc.rect(14.5, 45, 181, 9, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(255, 255, 255);
  doc.text(titleMap[cert.type], 105, 51, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
  doc.text(`Certificate No.: ${cert.certificateNo}`, 20, 62);
  doc.text(`Date of Issue: ${formatDate(cert.issueDate)}`, 190, 62, { align: 'right' });

  if (stuPhoto) {
    doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
    doc.rect(164, 67, 25, 30);
    try {
      doc.addImage(stuPhoto, getImageFormatFromDataUrl(stuPhoto), 164.8, 67.8, 23.4, 28.4);
    } catch { /* ignore */ }
  }

  const clsText = cert.className ? `Class ${cert.className.replace(/^(class\s+)+/i, '')}` : '-';
  const classSection = cert.sectionName ? `${clsText} - Section ${cert.sectionName}` : clsText;

  if (cert.type === 'TC') {
    const rows: [string, string][] = [
      ['1. Admission No.', cert.admissionNumber || '-'],
      ['2. Name of the Student', cert.studentName],
      ["3. Father's Name", cert.fatherName || '-'],
      ["4. Mother's Name", cert.motherName || '-'],
      ['5. Date of Birth', cert.dateOfBirth ? formatDate(cert.dateOfBirth) : '-'],
      ['6. Date of Admission', cert.admissionDate ? formatDate(cert.admissionDate) : '-'],
      ['7. Class Last Studied', classSection],
      ['8. Academic Session', cert.sessionName || '-'],
      ['9. Date of Leaving School', cert.leavingDate ? formatDate(cert.leavingDate) : formatDate(cert.issueDate)],
      ['10. Reason for Leaving', cert.leavingReason || 'Parent Request / Higher Studies'],
      ['11. General Conduct & Character', cert.conduct || 'Good'],
      ['12. Remarks (Fee / Attendance)', cert.remarks || 'All school dues cleared.'],
    ];
    (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
      startY: 70,
      margin: { left: 20, right: stuPhoto ? 52 : 20 },
      body: rows,
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 3.5, textColor: darkInk },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 66, fillColor: [248, 249, 252] },
        1: { fontStyle: 'bold' },
      },
    });
  } else {
    const bodyText =
      cert.type === 'BONAFIDE'
        ? `This is to certify that Master/Kumari ${cert.studentName}, S/o / D/o Shri ${cert.fatherName || '________'} and Smt. ${cert.motherName || '________'}, Admission No. ${cert.admissionNumber}, is a bonafide student of this institution studying in ${classSection} during the Academic Session ${cert.sessionName || '2026-27'}.\n\nAs per our school admission register, his/her Date of Birth is ${cert.dateOfBirth ? formatDate(cert.dateOfBirth) : '________'}.\n\nHis/Her conduct and character have been found ${cert.conduct || 'Good'}. ${cert.remarks ? `\n\nRemarks: ${cert.remarks}` : ''}`
        : `This is to certify that Master/Kumari ${cert.studentName}, S/o / D/o Shri ${cert.fatherName || '________'}, bearing Admission No. ${cert.admissionNumber}, was/is a student of ${classSection} (${cert.sessionName || '2026-27'}) at ${branding.schoolName}.\n\nTo the best of my knowledge, he/she bears a ${cert.conduct || 'Good'} moral character and has not been involved in any disciplinary misconduct during his/her stay in the school.\n\nWe wish him/her every success in life.${cert.remarks ? `\n\nRemarks: ${cert.remarks}` : ''}`;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);
    doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
    doc.text(bodyText, 22, 108, { maxWidth: 166, lineHeightFactor: 1.6 });
  }

  const sigY = 250;
  doc.setDrawColor(75, 85, 99);
  doc.setLineWidth(0.3);
  doc.line(22, sigY - 5, 72, sigY - 5);
  doc.line(136, sigY - 5, 188, sigY - 5);
  if (signatureDataUrl) {
    try {
      doc.addImage(signatureDataUrl, getImageFormatFromDataUrl(signatureDataUrl), 149, sigY - 14, 26, 8);
    } catch { /* ignore */ }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Prepared By / Clerk', 47, sigY, { align: 'center' });
  doc.text(`${settings?.principalName || 'Principal'} & Stamp`, 162, sigY, { align: 'center' });

  doc.save(`${cert.type.toLowerCase()}-${cert.admissionNumber || 'student'}.pdf`);
}

export async function printStudentCertificateHTML(
  cert: StudentCertificateData,
  settings: Record<string, string | boolean | null> | null,
) {
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);
  const stuPhoto = await loadImageDataUrl(cert.photoPath);

  const titleMap: Record<CertificateType, string> = {
    TC: 'TRANSFER CERTIFICATE (T.C.)',
    BONAFIDE: 'BONAFIDE STUDENT CERTIFICATE',
    CHARACTER: 'CHARACTER CERTIFICATE',
  };
  const clsText = cert.className ? `Class ${cert.className.replace(/^(class\s+)+/i, '')}` : '-';
  const classSection = cert.sectionName ? `${clsText} - Section ${cert.sectionName}` : clsText;

  const bodyHtml =
    cert.type === 'TC'
      ? `<div style="display:flex;gap:14px;align-items:flex-start;">
          <table style="flex:1;">
            <tbody>
              <tr><th>1. Admission No.</th><td>${escapeHtml(cert.admissionNumber || '-')}</td></tr>
              <tr><th>2. Student Name</th><td>${escapeHtml(cert.studentName)}</td></tr>
              <tr><th>3. Father's Name</th><td>${escapeHtml(cert.fatherName || '-')}</td></tr>
              <tr><th>4. Mother's Name</th><td>${escapeHtml(cert.motherName || '-')}</td></tr>
              <tr><th>5. Date of Birth</th><td>${cert.dateOfBirth ? escapeHtml(formatDate(cert.dateOfBirth)) : '-'}</td></tr>
              <tr><th>6. Date of Admission</th><td>${cert.admissionDate ? escapeHtml(formatDate(cert.admissionDate)) : '-'}</td></tr>
              <tr><th>7. Class Last Studied</th><td>${escapeHtml(classSection)}</td></tr>
              <tr><th>8. Academic Session</th><td>${escapeHtml(cert.sessionName || '-')}</td></tr>
              <tr><th>9. Date of Leaving</th><td>${escapeHtml(formatDate(cert.leavingDate || cert.issueDate))}</td></tr>
              <tr><th>10. Reason for Leaving</th><td>${escapeHtml(cert.leavingReason || 'Parent Request / Higher Studies')}</td></tr>
              <tr><th>11. General Conduct</th><td>${escapeHtml(cert.conduct || 'Good')}</td></tr>
              <tr><th>12. Remarks</th><td>${escapeHtml(cert.remarks || 'All school dues cleared.')}</td></tr>
            </tbody>
          </table>
          ${stuPhoto ? `<div class="stu-photo"><img src="${stuPhoto}" /></div>` : ''}
        </div>`
      : `<div class="prose-wrap">
          ${stuPhoto ? `<div class="stu-photo" style="float:right;margin-left:16px;"><img src="${stuPhoto}" /></div>` : ''}
          ${
            cert.type === 'BONAFIDE'
              ? `<p>This is to certify that Master/Kumari <strong>${escapeHtml(cert.studentName)}</strong>, S/o / D/o Shri <strong>${escapeHtml(cert.fatherName || '________')}</strong> and Smt. <strong>${escapeHtml(cert.motherName || '________')}</strong>, Admission No. <strong>${escapeHtml(cert.admissionNumber)}</strong>, is a bonafide student of this institution studying in <strong>${escapeHtml(classSection)}</strong> during the Academic Session <strong>${escapeHtml(cert.sessionName || '2026-27')}</strong>.</p>
                 <p>As per our school admission register, his/her Date of Birth is <strong>${cert.dateOfBirth ? escapeHtml(formatDate(cert.dateOfBirth)) : '________'}</strong>.</p>
                 <p>His/Her conduct and character have been found <strong>${escapeHtml(cert.conduct || 'Good')}</strong>.</p>`
              : `<p>This is to certify that Master/Kumari <strong>${escapeHtml(cert.studentName)}</strong>, S/o / D/o Shri <strong>${escapeHtml(cert.fatherName || '________')}</strong>, bearing Admission No. <strong>${escapeHtml(cert.admissionNumber)}</strong>, was/is a student of <strong>${escapeHtml(classSection)}</strong> (${escapeHtml(cert.sessionName || '2026-27')}) at <strong>${escapeHtml(branding.schoolName)}</strong>.</p>
                 <p>To the best of my knowledge, he/she bears a <strong>${escapeHtml(cert.conduct || 'Good')}</strong> moral character and has not been involved in any disciplinary misconduct during his/her stay in the school.</p>
                 <p>We wish him/her every success in life.</p>`
          }
          ${cert.remarks ? `<p><strong>Remarks:</strong> ${escapeHtml(cert.remarks)}</p>` : ''}
        </div>`;

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(titleMap[cert.type])}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #181824; }
    .outer { border: 2.5px solid #b91c1c; padding: 3px; min-height: 274mm; display: flex; }
    .inner { border: 1px solid #b91c1c; padding: 18px 22px; flex: 1; display: flex; flex-direction: column; }
    .hdr { display: flex; align-items: center; gap: 14px; }
    .logo { width: 70px; height: 70px; object-fit: contain; }
    .hdr-text { flex: 1; text-align: center; }
    h1 { margin: 0; color: #b91c1c; font-size: 22px; }
    .loc { color: #15803d; font-weight: 700; font-size: 13px; margin: 2px 0; }
    .addr { color: #4b5563; font-size: 11px; }
    .banner { background: #b91c1c; color: #fff; text-align: center; font-weight: 700; font-size: 14px; padding: 7px; margin: 14px 0 12px; letter-spacing: 0.6px; }
    .meta { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 18px; font-weight: 600; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }
    th { width: 42%; background: #f8f9fc; font-weight: 700; }
    td { font-weight: 600; }
    .stu-photo { width: 84px; height: 100px; border: 1.5px solid #b91c1c; padding: 2px; flex-shrink: 0; }
    .stu-photo img { width: 100%; height: 100%; object-fit: cover; }
    .prose-wrap { font-size: 14.5px; line-height: 1.9; margin-top: 18px; }
    .sigs { margin-top: auto; padding-top: 60px; display: flex; justify-content: space-between; font-size: 12px; font-weight: 700; }
    .sigs > div { border-top: 1px solid #4b5563; min-width: 170px; text-align: center; padding-top: 5px; }
    .sig-img { position: absolute; left: 50%; transform: translateX(-50%); bottom: 24px; height: 28px; object-fit: contain; }
  </style>
</head>
<body>
  <div class="outer"><div class="inner">
    <div class="hdr">
      ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
      <div class="hdr-text">
        <h1>${escapeHtml(branding.schoolName)}</h1>
        <div class="loc">${escapeHtml(branding.locationLine)}</div>
        <div class="addr">${escapeHtml(branding.addressLine)}</div>
        <div class="addr">UDISE Code: ${escapeHtml(branding.udiseCode)} &nbsp;|&nbsp; Mob: ${escapeHtml(branding.phone || '-')}</div>
      </div>
    </div>
    <div class="banner">${escapeHtml(titleMap[cert.type])}</div>
    <div class="meta">
      <div>Certificate No.: ${escapeHtml(cert.certificateNo)}</div>
      <div>Date of Issue: ${escapeHtml(formatDate(cert.issueDate))}</div>
    </div>
    ${bodyHtml}
    <div class="sigs">
      <div>Prepared By / Clerk</div>
      <div style="position:relative;">
        ${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}
        ${escapeHtml(String(settings?.principalName || 'Principal'))} &amp; Stamp
      </div>
    </div>
  </div></div>
</body>
</html>`;

  printHiddenHtmlFrame('ckca-certificate-print-frame', html);
}

// ==================== WEEKLY TIMETABLE ====================

export async function generateTimetablePDF(
  title: string,
  days: Array<{ day: number; label: string }>,
  periods: Array<{ periodNo: number; startTime: string; endTime: string }>,
  cellLookup: Record<string, { primary: string; secondary?: string }>,
  settings: Record<string, string | boolean | null> | null,
) {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(settings);
  const pageWidth = doc.internal.pageSize.getWidth();
  const crimson: [number, number, number] = [185, 28, 28];

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(crimson[0], crimson[1], crimson[2]);
  doc.text(branding.schoolName, pageWidth / 2, 14, { align: 'center' });

  doc.setFontSize(11);
  doc.setTextColor(24, 24, 36);
  doc.text(`WEEKLY TIMETABLE — ${title.toUpperCase()}`, pageWidth / 2, 21, { align: 'center' });

  const head = [['Day / Period', ...periods.map((p) => `P${p.periodNo}\n(${p.startTime}-${p.endTime})`)]];
  const body = days.map((d) => [
    d.label,
    ...periods.map((p) => {
      const cell = cellLookup[`${d.day}:${p.periodNo}`];
      if (!cell) return '-';
      return cell.secondary ? `${cell.primary}\n${cell.secondary}` : cell.primary;
    }),
  ]);

  (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
    startY: 27,
    margin: { left: 10, right: 10 },
    head,
    body,
    theme: 'grid',
    headStyles: { fillColor: crimson, textColor: [255, 255, 255], halign: 'center', fontSize: 8 },
    styles: { fontSize: 8, halign: 'center', valign: 'middle', cellPadding: 3 },
    columnStyles: { 0: { fontStyle: 'bold', fillColor: [252, 231, 231], halign: 'left', cellWidth: 26 } },
  });

  doc.save(`timetable-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.pdf`);
}

// ==================== TEACHER SALARY SLIP ====================

export interface SalarySlipData {
  teacherName: string;
  employeeId: string;
  subject?: string | null;
  monthName: string;
  year: number;
  basePaise: number;
  bonusPaise: number;
  deductPaise: number;
  netPaise: number;
  paymentDate: string;
  paymentMethod: string;
  referenceNo?: string | null;
  remarks?: string | null;
}

export async function generateSalarySlipPDF(
  slip: SalarySlipData,
  settings: Record<string, string | boolean | null> | null,
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);
  const crimson: [number, number, number] = [185, 28, 28];
  const green: [number, number, number] = [21, 128, 61];
  const darkInk: [number, number, number] = [24, 24, 36];

  doc.setDrawColor(crimson[0], crimson[1], crimson[2]);
  doc.setLineWidth(0.55);
  doc.rect(12, 12, 186, 132);

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, getImageFormatFromDataUrl(logoDataUrl), 16, 15, 18, 18);
    } catch { /* ignore */ }
  }

  const cx = logoDataUrl ? 113 : 105;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(crimson[0], crimson[1], crimson[2]);
  doc.text(branding.schoolName, cx, 21, { align: 'center' });
  doc.setFontSize(9);
  doc.setTextColor(green[0], green[1], green[2]);
  doc.text(branding.locationLine, cx, 26, { align: 'center' });

  doc.setFillColor(crimson[0], crimson[1], crimson[2]);
  doc.rect(12.3, 35, 185.4, 7, 'F');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text(`STAFF SALARY SLIP — ${slip.monthName.toUpperCase()} ${slip.year}`, 105, 39.8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(darkInk[0], darkInk[1], darkInk[2]);
  doc.text(`Employee Name: ${slip.teacherName}`, 18, 50);
  doc.text(`Employee ID: ${slip.employeeId}`, 130, 50);
  doc.text(`Department / Subject: ${slip.subject || '-'}`, 18, 57);
  doc.text(`Pay Date: ${formatDate(slip.paymentDate)}`, 130, 57);

  (doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }).autoTable({
    startY: 63,
    margin: { left: 18, right: 18 },
    head: [['Description', 'Amount (Rs.)']],
    body: [
      ['Basic Monthly Salary', formatPdfCurrency(slip.basePaise)],
      ['Bonus / Allowance (+)', formatPdfCurrency(slip.bonusPaise)],
      ['Deductions (-)', formatPdfCurrency(slip.deductPaise)],
      ['NET SALARY PAID', formatPdfCurrency(slip.netPaise)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [252, 231, 231], textColor: darkInk, fontStyle: 'bold' },
    styles: { fontSize: 9.5, cellPadding: 3, textColor: darkInk },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold' } },
  });

  const afterY = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  doc.setFontSize(9);
  doc.text(`Payment Mode: ${slip.paymentMethod}${slip.referenceNo ? `   |   Ref: ${slip.referenceNo}` : ''}`, 18, afterY);
  if (slip.remarks) doc.text(`Remarks: ${slip.remarks}`, 18, afterY + 6);

  const sigY = 136;
  doc.line(18, sigY - 4, 62, sigY - 4);
  doc.line(142, sigY - 4, 190, sigY - 4);
  if (signatureDataUrl) {
    try {
      doc.addImage(signatureDataUrl, getImageFormatFromDataUrl(signatureDataUrl), 154, sigY - 11, 24, 6.5);
    } catch { /* ignore */ }
  }
  doc.setFontSize(8.5);
  doc.text('Employee Signature', 40, sigY, { align: 'center' });
  doc.text(`${settings?.principalName || 'Principal'} & Stamp`, 166, sigY, { align: 'center' });

  doc.save(`salary-slip-${slip.employeeId}-${slip.monthName.toLowerCase()}-${slip.year}.pdf`);
}

export interface AdmissionFormPrintData {
  admissionNumber?: string | null;
  studentId?: string | null;
  status?: string | null;
  sessionName?: string | null;
  admissionDate?: string | Date | null;
  name?: string | null;
  dateOfBirth?: string | Date | null;
  gender?: string | null;
  bloodGroup?: string | null;
  aadhaarNumber?: string | null;
  phone?: string | null;
  email?: string | null;
  emergencyContact?: string | null;
  photoPath?: string | null;
  className?: string | null;
  sectionName?: string | null;
  rollNumber?: string | null;
  previousSchool?: string | null;
  previousClass?: string | null;
  tcNumber?: string | null;
  fatherName?: string | null;
  fatherMobile?: string | null;
  fatherOccupation?: string | null;
  fatherEmail?: string | null;
  motherName?: string | null;
  motherMobile?: string | null;
  motherOccupation?: string | null;
  motherEmail?: string | null;
  guardianName?: string | null;
  guardianMobile?: string | null;
  guardianEmail?: string | null;
  guardianRelation?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  remarks?: string | null;
  documents?: Array<{ name?: string; type?: string; docLabel?: string }>;
  feeSummary?: {
    totalAmount?: number;
    paidAmount?: number;
    dueAmount?: number;
    paymentMethod?: string | null;
  } | null;
  isBlank?: boolean;
}

export async function buildAdmissionFormHTML(
  data: AdmissionFormPrintData,
  settings: Record<string, string | boolean | null> | null
): Promise<string> {
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);
  const stuPhoto = await loadImageDataUrl(data.photoPath || undefined);

  const textVal = (val?: string | number | null) => {
    const s = val !== null && val !== undefined ? String(val).trim() : '';
    return s ? escapeHtml(s) : '';
  };

  const metaValHtml = (val?: string | number | null) => {
    const s = val !== null && val !== undefined ? String(val).trim() : '';
    return s
      ? `<div class="meta-val">${escapeHtml(s)}</div>`
      : `<div class="meta-dotted">&nbsp;</div>`;
  };

  const fmtDate = (val?: string | Date | null, placeholder = '') => {
    if (!val) return placeholder ? `<span class="ph">${escapeHtml(placeholder)}</span>` : '';
    return escapeHtml(formatDate(val instanceof Date ? val.toISOString() : val));
  };

  const digitBoxes = (raw?: string | null, count = 10, groupEvery = 0) => {
    const digits = raw ? String(raw).replace(/\D/g, '').slice(0, count) : '';
    let html = '<div class="digit-row">';
    for (let i = 0; i < count; i++) {
      if (groupEvery > 0 && i > 0 && i % groupEvery === 0) {
        html += '<span class="digit-gap"></span>';
      }
      const ch = digits[i] || '';
      html += `<span class="digit-box">${ch ? escapeHtml(ch) : '&nbsp;'}</span>`;
    }
    html += '</div>';
    return html;
  };

  const genderUpper = String(data.gender || '').trim().toUpperCase();
  const genderBox = (label: string, key: string) => {
    const checked = genderUpper === key;
    return `<span class="chk-item"><span class="chk-box${checked ? ' checked' : ''}">${checked ? '&#10003;' : ''}</span>${label}</span>`;
  };

  const clsText = data.className
    ? `Class ${String(data.className).replace(/^(class\s+)+/i, '')}`
    : '';
  const classSection = clsText
    ? data.sectionName
      ? `${clsText} - ${data.sectionName}`
      : clsText
    : '';

  // Match submitted documents against standard 5-item checklist + include any extras
  const docs = (data.documents || []).filter((d) => d && (d.name || d.docLabel || d.type));
  const standardChecklist = [
    { key: 'AADHAAR', label: 'Aadhaar Card', match: (s: string) => /aadhaar|aadhar/i.test(s) },
    { key: 'BIRTH', label: 'Birth Certificate', match: (s: string) => /birth/i.test(s) },
    { key: 'TC', label: 'Transfer Certificate (TC)', match: (s: string) => /\btc\b|transfer/i.test(s) },
    { key: 'MARKSHEET', label: 'Previous Marksheet', match: (s: string) => /marksheet|result|report/i.test(s) },
    { key: 'PHOTO', label: 'Passport Photos', match: (s: string) => /photo/i.test(s) },
  ];

  const docText = (d: { name?: string; type?: string; docLabel?: string }) =>
    `${d.type || ''} ${d.docLabel || ''} ${d.name || ''}`;

  const matchedIndexes = new Set<number>();
  const stdItemsHtml = standardChecklist
    .map((item) => {
      let checked = false;
      docs.forEach((d, idx) => {
        if (item.match(docText(d))) {
          checked = true;
          matchedIndexes.add(idx);
        }
      });
      return `<span class="chk-item"><span class="chk-box${checked ? ' checked' : ''}">${checked ? '&#10003;' : ''}</span>${item.label}</span>`;
    })
    .join('');

  const extraDocsHtml = docs
    .filter((_, idx) => !matchedIndexes.has(idx))
    .map(
      (d) =>
        `<span class="chk-item"><span class="chk-box checked">&#10003;</span>${escapeHtml(d.docLabel || d.name || d.type || 'Other Document')}</span>`
    )
    .join('');

  const hasGuardian = Boolean(
    data.guardianName || data.guardianMobile || data.guardianEmail || data.guardianRelation
  );
  const fee = data.feeSummary;
  const hasFee = Boolean(
    fee && (Number(fee.totalAmount || 0) > 0 || Number(fee.paidAmount || 0) > 0)
  );
  const money = (n?: number) =>
    `&#8377;${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

  const phoneDisplay = branding.phone
    ? escapeHtml(branding.phone)
    : '<span class="hdr-blank">&nbsp;</span>';

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Admission Form${data.name ? ` - ${escapeHtml(data.name)}` : ''}</title>
  <style>
    @page { size: A4 portrait; margin: 7mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #1e293b; font-size: 10px; line-height: 1.3; background: #fff; }
    .outer { border: 2px solid #a61c1c; padding: 3px; min-height: 282mm; display: flex; }
    .inner { border: 0.9px solid #a61c1c; padding: 13px 16px 10px; flex: 1; display: flex; flex-direction: column; }

    /* Header */
    .hdr { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; }
    .logo { width: 72px; height: 72px; object-fit: contain; flex-shrink: 0; }
    .hdr-text { flex: 1; text-align: center; }
    h1 { margin: 0; color: #a61c1c; font-size: 23px; font-weight: 800; letter-spacing: 0.5px; line-height: 1.15; }
    .loc { color: #15803d; font-weight: 800; font-size: 11px; margin: 3px 0 2px; letter-spacing: 0.3px; }
    .addr { color: #475569; font-size: 9.5px; line-height: 1.4; }
    .hdr-blank { display: inline-block; width: 105px; border-bottom: 1px solid #94a3b8; vertical-align: middle; margin-left: 2px; }

    /* Title Banner */
    .banner { background: #a61c1c; color: #fff; text-align: center; font-weight: 800; font-size: 12.5px; padding: 7px 12px; border-radius: 5px; margin: 2px 0 11px; letter-spacing: 0.6px; text-transform: uppercase; }

    /* 4 Meta Boxes */
    .meta-strip { display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; margin-bottom: 12px; }
    .meta-box { border: 1px solid #cbd5e1; background: #f1f5f9; border-radius: 6px; padding: 6px 10px 7px; min-height: 44px; display: flex; flex-direction: column; justify-content: space-between; }
    .meta-label { font-size: 8px; text-transform: uppercase; color: #475569; font-weight: 700; letter-spacing: 0.4px; }
    .meta-val { font-size: 11px; font-weight: 800; color: #0f172a; margin-top: 4px; }
    .meta-dotted { border-bottom: 1px dotted #94a3b8; height: 14px; margin-top: 3px; }

    /* Section Header */
    .sec { margin-bottom: 10px; }
    .sec-title { display: flex; align-items: center; gap: 7px; color: #a61c1c; font-weight: 800; font-size: 10.5px; text-transform: uppercase; letter-spacing: 0.4px; padding: 4px 8px; background: #fcf7f7; border-left: 3.5px solid #a61c1c; margin-bottom: 6px; }

    /* Student Grid + Photo Box */
    .student-top { display: flex; gap: 10px; align-items: stretch; }
    .student-top table { flex: 1; }
    .photo-box { width: 114px; min-height: 132px; border: 1.5px dashed #94a3b8; border-radius: 5px; background: #f8fafc; padding: 4px; display: flex; flex-direction: column; align-items: center; justify-content: center; flex-shrink: 0; text-align: center; color: #64748b; font-size: 9px; font-weight: 600; position: relative; }
    .photo-box img { width: 100%; height: 100%; object-fit: cover; border-radius: 3px; }
    .photo-hint { font-size: 7.5px; color: #94a3b8; position: absolute; bottom: 7px; }

    /* Form Tables */
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #cbd5e1; padding: 6.5px 8px; text-align: left; vertical-align: middle; height: 27px; }
    th { background: #f1f5f9; font-weight: 700; color: #1e293b; font-size: 9.2px; }
    td { background: #fff; font-weight: 600; color: #0f172a; font-size: 9.8px; word-break: break-word; }
    .w-lbl-s { width: 18%; }
    .w-val-s { width: 28%; }
    .w-lbl-r { width: 17%; }
    .w-val-r { width: 37%; }
    .w-lbl-p { width: 17%; }
    .w-val-p { width: 33%; }
    .ph { color: #94a3b8; font-weight: 500; font-size: 9px; letter-spacing: 0.4px; }

    /* Individual Digit Boxes */
    .digit-row { display: inline-flex; align-items: center; gap: 1.5px; }
    .digit-box { display: inline-flex; align-items: center; justify-content: center; width: 11.5px; height: 14px; border: 1px solid #94a3b8; background: #fff; font-size: 8.8px; font-weight: 700; color: #0f172a; line-height: 1; flex-shrink: 0; }
    .digit-gap { width: 3px; display: inline-block; }

    /* Inline Checkboxes */
    .chk-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
    .chk-item { display: inline-flex; align-items: center; gap: 4.5px; font-size: 9.4px; font-weight: 600; color: #1e293b; white-space: nowrap; }
    .chk-box { display: inline-flex; align-items: center; justify-content: center; width: 11px; height: 11px; border: 1px solid #475569; border-radius: 1.5px; background: #fff; font-size: 8.5px; line-height: 1; font-weight: 800; color: #fff; flex-shrink: 0; }
    .chk-box.checked { background: #a61c1c; border-color: #a61c1c; }

    /* Address ruling */
    .addr-cell { height: 42px; vertical-align: top; }
    .addr-line { border-bottom: 1px solid #e2e8f0; height: 16px; margin-top: 2px; }

    /* Documents & Remarks boxes */
    .docs-wrap { border: 1px solid #cbd5e1; border-radius: 3px; padding: 9px 12px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 7px 14px; background: #fff; }
    .remarks-box { border: 1px solid #cbd5e1; border-radius: 3px; padding: 8px 10px; min-height: 62px; background: #fff; }
    .remarks-text { font-size: 9.8px; font-weight: 600; color: #0f172a; margin-bottom: 4px; }
    .rule-line { border-bottom: 1px solid #e2e8f0; height: 19px; }

    /* Optional Fee Strip */
    .fee-strip { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #cbd5e1; border-radius: 3px; overflow: hidden; }
    .fee-cell { padding: 5px 9px; border-right: 1px solid #cbd5e1; background: #fff; }
    .fee-cell:last-child { border-right: none; }

    /* Declaration & Signatures */
    .declaration { margin-top: auto; padding-top: 10px; }
    .decl-text { font-size: 9px; color: #475569; font-style: italic; line-height: 1.45; border-top: 1px solid #e2e8f0; padding-top: 7px; margin-bottom: 34px; }
    .sigs { display: flex; justify-content: space-between; gap: 28px; font-size: 9.8px; font-weight: 700; color: #0f172a; }
    .sig-item { flex: 1; text-align: center; border-top: 1.2px solid #0f172a; padding-top: 5px; position: relative; }
    .sig-img { position: absolute; left: 50%; transform: translateX(-50%); bottom: 20px; height: 26px; object-fit: contain; }
    .footer-note { text-align: center; font-size: 8.2px; color: #64748b; margin-top: 10px; }
    .footer-line { display: inline-block; width: 62px; border-bottom: 1px solid #94a3b8; vertical-align: middle; margin: 0 3px; }
  </style>
</head>
<body>
  <div class="outer"><div class="inner">
    <div class="hdr">
      ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
      <div class="hdr-text">
        <h1>${escapeHtml(branding.schoolName)}</h1>
        <div class="loc">${escapeHtml(branding.locationLine)}</div>
        <div class="addr">${escapeHtml(branding.addressLine)}</div>
        <div class="addr">UDISE Code: ${escapeHtml(branding.udiseCode)} &nbsp;|&nbsp; Mob: ${phoneDisplay}</div>
      </div>
    </div>

    <div class="banner">
      Student Admission / Registration Form${data.sessionName ? `&nbsp; (${escapeHtml(data.sessionName)})` : ''}
    </div>

    <div class="meta-strip">
      <div class="meta-box">
        <div class="meta-label">Admission No.</div>
        ${metaValHtml(data.admissionNumber)}
      </div>
      <div class="meta-box">
        <div class="meta-label">Student ID</div>
        ${metaValHtml(data.studentId)}
      </div>
      <div class="meta-box">
        <div class="meta-label">Admission Date</div>
        ${data.admissionDate ? `<div class="meta-val">${escapeHtml(formatDate(data.admissionDate instanceof Date ? data.admissionDate.toISOString() : data.admissionDate))}</div>` : '<div class="meta-dotted">&nbsp;</div>'}
      </div>
      <div class="meta-box">
        <div class="meta-label">Status</div>
        ${data.isBlank ? '<div class="meta-dotted">&nbsp;</div>' : metaValHtml(data.status || 'NEW ADMISSION')}
      </div>
    </div>

    <div class="sec">
      <div class="sec-title">1. Student Details</div>
      <div class="student-top">
        <table>
          <tbody>
            <tr>
              <th class="w-lbl-s">Full Name</th>
              <td colspan="3" style="font-size:10.5px;font-weight:700;">${textVal(data.name)}</td>
            </tr>
            <tr>
              <th class="w-lbl-s">Date of Birth</th>
              <td class="w-val-s">${fmtDate(data.dateOfBirth, 'DD / MM / YYYY')}</td>
              <th class="w-lbl-r">Gender</th>
              <td class="w-val-r"><div class="chk-row" style="gap:10px;">${genderBox('Male', 'MALE')}${genderBox('Female', 'FEMALE')}${genderBox('Other', 'OTHER')}</div></td>
            </tr>
            <tr>
              <th class="w-lbl-s">Blood Group</th>
              <td class="w-val-s">${textVal(data.bloodGroup)}</td>
              <th class="w-lbl-r">Aadhaar No.</th>
              <td class="w-val-r">${digitBoxes(data.aadhaarNumber, 12, 0)}</td>
            </tr>
            <tr>
              <th class="w-lbl-s">Primary Phone</th>
              <td class="w-val-s">${digitBoxes(data.phone, 10, 0)}</td>
              <th class="w-lbl-r">Emergency No.</th>
              <td class="w-val-r">${digitBoxes(data.emergencyContact, 10, 0)}</td>
            </tr>
            <tr>
              <th class="w-lbl-s">Email</th>
              <td colspan="3">${textVal(data.email)}</td>
            </tr>
          </tbody>
        </table>
        <div class="photo-box">
          ${
            stuPhoto
              ? `<img src="${stuPhoto}" />`
              : `Affix Passport<br/>Size Photo<span class="photo-hint">(35 x 45 mm)</span>`
          }
        </div>
      </div>
    </div>

    <div class="sec">
      <div class="sec-title">2. Parent &amp; Guardian Details</div>
      <table>
        <tbody>
          <tr>
            <th class="w-lbl-p">Father's Name</th>
            <td class="w-val-p">${textVal(data.fatherName)}</td>
            <th class="w-lbl-p">Father's Mobile</th>
            <td class="w-val-p">${digitBoxes(data.fatherMobile, 10, 0)}</td>
          </tr>
          <tr>
            <th class="w-lbl-p">Father's Occupation</th>
            <td class="w-val-p">${textVal(data.fatherOccupation)}</td>
            <th class="w-lbl-p">Father's Email</th>
            <td class="w-val-p">${textVal(data.fatherEmail)}</td>
          </tr>
          <tr>
            <th class="w-lbl-p">Mother's Name</th>
            <td class="w-val-p">${textVal(data.motherName)}</td>
            <th class="w-lbl-p">Mother's Mobile</th>
            <td class="w-val-p">${digitBoxes(data.motherMobile, 10, 0)}</td>
          </tr>
          <tr>
            <th class="w-lbl-p">Mother's Occupation</th>
            <td class="w-val-p">${textVal(data.motherOccupation)}</td>
            <th class="w-lbl-p">Mother's Email</th>
            <td class="w-val-p">${textVal(data.motherEmail)}</td>
          </tr>
          ${
            hasGuardian
              ? `<tr>
                  <th class="w-lbl-p">Guardian Name</th>
                  <td class="w-val-p">${textVal(data.guardianName)}${data.guardianRelation ? ` (${escapeHtml(data.guardianRelation)})` : ''}</td>
                  <th class="w-lbl-p">Guardian Mobile</th>
                  <td class="w-val-p">${digitBoxes(data.guardianMobile, 10, 0)}</td>
                </tr>`
              : ''
          }
          <tr>
            <th class="w-lbl-p">Residential Address</th>
            <td colspan="3" class="${data.address ? '' : 'addr-cell'}">
              ${data.address ? textVal(data.address) : '<div class="addr-line"></div><div class="addr-line"></div>'}
            </td>
          </tr>
          <tr>
            <th class="w-lbl-p">City / State</th>
            <td class="w-val-p">${textVal([data.city, data.state].filter(Boolean).join(', '))}</td>
            <th class="w-lbl-p">PIN Code</th>
            <td class="w-val-p">${digitBoxes(data.pincode, 6, 0)}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="sec">
      <div class="sec-title">3. Academic &amp; Previous School Details</div>
      <table>
        <tbody>
          <tr>
            <th class="w-lbl-p">Academic Session</th>
            <td class="w-val-p">${textVal(data.sessionName)}</td>
            <th class="w-lbl-p">Class &amp; Section</th>
            <td class="w-val-p">${textVal(classSection)}</td>
          </tr>
          <tr>
            <th class="w-lbl-p">Roll Number</th>
            <td class="w-val-p">${textVal(data.rollNumber)}</td>
            <th class="w-lbl-p">Previous Class</th>
            <td class="w-val-p">${textVal(data.previousClass)}</td>
          </tr>
          <tr>
            <th class="w-lbl-p">Previous School</th>
            <td class="w-val-p">${textVal(data.previousSchool)}</td>
            <th class="w-lbl-p">TC Number</th>
            <td class="w-val-p">${textVal(data.tcNumber)}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="sec">
      <div class="sec-title">4. Documents Submitted</div>
      <div class="docs-wrap">${stdItemsHtml}${extraDocsHtml}</div>
    </div>

    ${
      hasFee
        ? `<div class="sec">
            <div class="sec-title">5. Initial Admission Fee Summary</div>
            <div class="fee-strip">
              <div class="fee-cell"><div class="meta-label">Total Fee</div><div class="meta-val" style="margin-top:2px;">${money(fee?.totalAmount)}</div></div>
              <div class="fee-cell"><div class="meta-label">Paid Amount</div><div class="meta-val" style="margin-top:2px;color:#15803d;">${money(fee?.paidAmount)}</div></div>
              <div class="fee-cell"><div class="meta-label">Balance Due</div><div class="meta-val" style="margin-top:2px;color:#a61c1c;">${money(fee?.dueAmount)}</div></div>
              <div class="fee-cell"><div class="meta-label">Payment Mode</div><div class="meta-val" style="margin-top:2px;">${textVal(fee?.paymentMethod) || '-'}</div></div>
            </div>
          </div>`
        : ''
    }

    <div class="sec">
      <div class="sec-title">${hasFee ? '6' : '5'}. Remarks / Office Note</div>
      <div class="remarks-box">
        ${data.remarks ? `<div class="remarks-text">${escapeHtml(data.remarks)}</div><div class="rule-line"></div>` : '<div class="rule-line"></div><div class="rule-line"></div>'}
      </div>
    </div>

    <div class="declaration">
      <div class="decl-text">
        Declaration: I hereby declare that all the information furnished above is true and correct to the best of my knowledge and belief.<br/>
        I agree to abide by the rules and regulations of ${escapeHtml(branding.schoolName)}.
      </div>
      <div class="sigs">
        <div class="sig-item">Parent / Guardian Signature</div>
        <div class="sig-item">Admission Clerk / Office</div>
        <div class="sig-item">
          ${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}
          ${escapeHtml(String(settings?.principalName || 'Principal'))} &amp; Stamp
        </div>
      </div>
      <div class="footer-note">
        Form No.<span class="footer-line"></span>&nbsp;|&nbsp; Please fill in BLOCK LETTERS with a blue/black pen
      </div>
    </div>
  </div></div>
</body>
</html>`;

  return html;
}

export async function printAdmissionFormHTML(
  data: AdmissionFormPrintData,
  settings: Record<string, string | boolean | null> | null
) {
  const html = await buildAdmissionFormHTML(data, settings);
  printHiddenHtmlFrame('ckca-admission-form-print-frame', html);
}

export interface ExamTimetablePrintData {
  name: string;
  className?: string | null;
  academicYearName?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  schedule: Array<{
    subjectName: string;
    examDate: string;
    startTime: string;
    endTime: string;
    roomNo?: string;
  }>;
}

export async function buildExamTimetableHTML(
  exam: ExamTimetablePrintData,
  settings: Record<string, string | boolean | null> | null
): Promise<string> {
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  const clsText = exam.className
    ? `Class ${String(exam.className).replace(/^(class\s+)+/i, '')}`
    : 'All Classes';
  const rowsHtml = exam.schedule
    .map(
      (entry, idx) => `
      <tr>
        <td class="center">${idx + 1}</td>
        <td><strong>${escapeHtml(entry.subjectName || '-')}</strong></td>
        <td class="center">${entry.examDate ? escapeHtml(formatDate(entry.examDate)) : '-'}</td>
        <td class="center">${escapeHtml(`${entry.startTime || ''}${entry.endTime ? ` – ${entry.endTime}` : ''}` || '-')}</td>
        <td class="center">${escapeHtml(entry.roomNo || '-')}</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Exam Timetable - ${escapeHtml(exam.name)}</title>
  <style>
    @page { size: A4 portrait; margin: 10mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #1e293b; background: #fff; font-size: 11px; }
    .outer { border: 2px solid #a61c1c; padding: 3px; min-height: 274mm; display: flex; }
    .inner { border: 1px solid #a61c1c; padding: 18px 22px; flex: 1; display: flex; flex-direction: column; }
    .hdr { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; }
    .logo { width: 68px; height: 68px; object-fit: contain; flex-shrink: 0; }
    .hdr-text { flex: 1; text-align: center; }
    h1 { margin: 0; color: #a61c1c; font-size: 21px; font-weight: 800; }
    .loc { color: #15803d; font-weight: 700; font-size: 11.5px; margin: 2px 0; }
    .addr { color: #475569; font-size: 10px; }
    .banner { background: #a61c1c; color: #fff; text-align: center; font-weight: 800; font-size: 13px; padding: 7px 10px; margin: 8px 0 14px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px; }
    .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 16px; }
    .meta-box { border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 5px; padding: 7px 10px; }
    .meta-lbl { font-size: 8.5px; text-transform: uppercase; color: #64748b; font-weight: 700; }
    .meta-val { font-size: 11.5px; font-weight: 700; color: #0f172a; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    th, td { border: 1px solid #94a3b8; padding: 8px 10px; text-align: left; }
    th { background: #fce7e7; color: #0f172a; font-weight: 700; font-size: 10.5px; text-transform: uppercase; }
    .center { text-align: center; }
    .notes { border: 1px solid #cbd5e1; background: #f8fafc; border-radius: 5px; padding: 10px 12px; font-size: 10px; color: #475569; line-height: 1.5; }
    .sigs { margin-top: auto; padding-top: 48px; display: flex; justify-content: space-between; gap: 40px; font-weight: 700; font-size: 10.5px; }
    .sig { flex: 1; border-top: 1px solid #0f172a; padding-top: 5px; text-align: center; position: relative; }
    .sig-img { position: absolute; left: 50%; transform: translateX(-50%); bottom: 22px; height: 26px; object-fit: contain; }
  </style>
</head>
<body>
  <div class="outer"><div class="inner">
    <div class="hdr">
      ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
      <div class="hdr-text">
        <h1>${escapeHtml(branding.schoolName)}</h1>
        <div class="loc">${escapeHtml(branding.locationLine)}</div>
        <div class="addr">${escapeHtml(branding.addressLine)}</div>
        <div class="addr">UDISE Code: ${escapeHtml(branding.udiseCode)}${branding.phone ? ` &nbsp;|&nbsp; Mob: ${escapeHtml(branding.phone)}` : ''}</div>
      </div>
    </div>
    <div class="banner">Examination Timetable — ${escapeHtml(exam.name)}</div>
    <div class="meta">
      <div class="meta-box"><div class="meta-lbl">Class</div><div class="meta-val">${escapeHtml(clsText)}</div></div>
      <div class="meta-box"><div class="meta-lbl">Academic Session</div><div class="meta-val">${escapeHtml(exam.academicYearName || '-')}</div></div>
      <div class="meta-box"><div class="meta-lbl">Examination Window</div><div class="meta-val">${exam.startDate ? escapeHtml(formatDate(exam.startDate)) : '-'}${exam.endDate ? ` – ${escapeHtml(formatDate(exam.endDate))}` : ''}</div></div>
    </div>
    <table>
      <thead>
        <tr>
          <th class="center" style="width:44px;">#</th>
          <th>Subject</th>
          <th class="center" style="width:120px;">Date</th>
          <th class="center" style="width:140px;">Time</th>
          <th class="center" style="width:100px;">Room / Hall</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml || '<tr><td colspan="5" class="center">No schedule entries recorded.</td></tr>'}
      </tbody>
    </table>
    <div class="notes">
      <strong>Instructions:</strong> Generated directly from the saved examination schedule in the school management system. Students must report at least 15 minutes before the scheduled start time and carry their admit card.
    </div>
    <div class="sigs">
      <div class="sig">Examination Controller</div>
      <div class="sig">${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}${escapeHtml(String(settings?.principalName || 'Principal'))} &amp; Stamp</div>
    </div>
  </div></div>
</body>
</html>`;
}

export async function printExamTimetableHTML(
  exam: ExamTimetablePrintData,
  settings: Record<string, string | boolean | null> | null
) {
  const html = await buildExamTimetableHTML(exam, settings);
  printHiddenHtmlFrame('ckca-exam-timetable-print-frame', html);
}

export interface NoticeSheetPrintData {
  title: string;
  message: string;
  type: string;
  createdAt: string;
}

export async function buildNoticeSheetHTML(
  notice: NoticeSheetPrintData,
  settings: Record<string, string | boolean | null> | null
): Promise<string> {
  const branding = getReceiptBranding(settings);
  const logoDataUrl = await loadImageDataUrl(settings?.logoPath as string | undefined);
  const signatureDataUrl = await loadImageDataUrl(settings?.signaturePath as string | undefined);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Notice - ${escapeHtml(notice.title)}</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; color: #1e293b; background: #fff; }
    .outer { border: 2px solid #a61c1c; padding: 3px; min-height: 270mm; display: flex; }
    .inner { border: 1px solid #a61c1c; padding: 20px 24px; flex: 1; display: flex; flex-direction: column; }
    .hdr { display: flex; align-items: center; gap: 14px; padding-bottom: 10px; border-bottom: 1px solid #cbd5e1; }
    .logo { width: 64px; height: 64px; object-fit: contain; flex-shrink: 0; }
    .hdr-text { flex: 1; text-align: center; }
    h1 { margin: 0; color: #a61c1c; font-size: 21px; font-weight: 800; }
    .loc { color: #15803d; font-weight: 700; font-size: 11px; margin: 2px 0; }
    .addr { color: #475569; font-size: 10px; }
    .banner { background: #a61c1c; color: #fff; text-align: center; font-weight: 800; font-size: 12.5px; padding: 6px; margin: 16px 0 18px; letter-spacing: 0.6px; }
    .meta { display: flex; justify-content: space-between; font-size: 11px; color: #475569; margin-bottom: 20px; }
    h2 { font-size: 17px; color: #0f172a; margin: 0 0 12px; }
    .body { font-size: 13px; line-height: 1.75; white-space: pre-wrap; color: #1e293b; }
    .sigs { margin-top: auto; padding-top: 60px; display: flex; justify-content: flex-end; font-size: 11.5px; font-weight: 700; }
    .sig { min-width: 190px; border-top: 1px solid #0f172a; padding-top: 5px; text-align: center; position: relative; }
    .sig-img { position: absolute; left: 50%; transform: translateX(-50%); bottom: 22px; height: 26px; object-fit: contain; }
  </style>
</head>
<body>
  <div class="outer"><div class="inner">
    <div class="hdr">
      ${logoDataUrl ? `<img class="logo" src="${logoDataUrl}" />` : ''}
      <div class="hdr-text">
        <h1>${escapeHtml(branding.schoolName)}</h1>
        <div class="loc">${escapeHtml(branding.locationLine)}</div>
        <div class="addr">${escapeHtml(branding.addressLine)}</div>
        <div class="addr">UDISE Code: ${escapeHtml(branding.udiseCode)}${branding.phone ? ` &nbsp;|&nbsp; Mob: ${escapeHtml(branding.phone)}` : ''}</div>
      </div>
    </div>
    <div class="banner">SCHOOL NOTICE / ALERT</div>
    <div class="meta">
      <div>Category: <strong>${escapeHtml(notice.type || 'INFO')}</strong></div>
      <div>Date: <strong>${escapeHtml(formatDate(notice.createdAt))}</strong></div>
    </div>
    <h2>${escapeHtml(notice.title)}</h2>
    <div class="body">${escapeHtml(notice.message)}</div>
    <div class="sigs">
      <div class="sig">${signatureDataUrl ? `<img class="sig-img" src="${signatureDataUrl}" />` : ''}${escapeHtml(String(settings?.principalName || 'Principal'))}</div>
    </div>
  </div></div>
</body>
</html>`;
}

export async function printNoticeSheetHTML(
  notice: NoticeSheetPrintData,
  settings: Record<string, string | boolean | null> | null
) {
  const html = await buildNoticeSheetHTML(notice, settings);
  printHiddenHtmlFrame('ckca-notice-print-frame', html);
}

export function printElement(elementId: string) {
  const element = document.getElementById(elementId);
  if (!element) return;
  const printWindow = window.open("", "_blank");
  if (!printWindow) return;
  printWindow.document.write(
    `<html><head><title>Print</title><style>body{font-family:Arial,sans-serif;padding:20px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ddd;padding:8px;text-align:left}th{background:#f5f5f5}</style></head><body>${element.innerHTML}</body></html>`,
  );
  printWindow.document.close();
  printWindow.print();
}
