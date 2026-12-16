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
    <div class="banner">FEE PAYMENT RECEIPT</div>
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

export async function generateReportCardPDF(
  student: Record<string, unknown>,
  results: Record<string, unknown>[],
  summary: Record<string, unknown>,
  attendance: Record<string, number>,
  settings: Record<string, string | boolean | null> | null,
) {
  const doc = new jsPDF();
  const schoolName = (settings?.schoolName as string) || "CK CAREER ACADEMY";
  const cls = student.class as { name: string } | undefined;
  const sec = student.section as { name: string } | undefined;
  const primaryRgb = hexToRgb(settings?.primaryColor as string);

  doc.setFontSize(16);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(primaryRgb[0], primaryRgb[1], primaryRgb[2]);
  doc.text(schoolName.toUpperCase(), 105, 15, { align: "center" });

  let curY = 21;
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(80, 80, 80);
  if (settings?.reportHeader) {
    doc.text(settings.reportHeader as string, 105, curY, { align: "center" });
    curY += 5;
  }
  if (settings?.address) {
    doc.text(settings.address as string, 105, curY, { align: "center" });
    curY += 5;
  }

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("REPORT CARD", 105, curY + 4, { align: "center" });

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  let y = curY + 14;
  doc.text(`Name: ${student.name}`, 20, y);
  doc.text(`Admission No: ${student.admissionNumber}`, 120, y);
  y += 7;
  doc.text(`Class: ${cls?.name}-${sec?.name}`, 20, y);
  doc.text(`Roll No: ${student.rollNumber}`, 120, y);

  const tableData = results.map((r) => {
    const subject = r.subject as { name: string };
    return [
      subject?.name || "",
      String(r.maxMarks),
      String(r.marksObtained),
      r.grade as string,
    ];
  });

  (
    doc as unknown as { autoTable: (opts: Record<string, unknown>) => void }
  ).autoTable({
    startY: y + 10,
    head: [["Subject", "Max Marks", "Obtained", "Grade"]],
    body: tableData,
    theme: "grid",
    headStyles: { fillColor: primaryRgb },
  });

  y =
    (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable
      .finalY + 10;
  doc.text(`Total: ${summary.totalObtained}/${summary.totalMax}`, 20, y);
  doc.text(`Percentage: ${summary.percentage}%`, 20, y + 7);
  doc.text(`Grade: ${summary.grade}`, 20, y + 14);
  doc.text(`Result: ${summary.result}`, 20, y + 21);

  y += 25;
  doc.text(
    `Attendance: ${attendance.present}/${attendance.workingDays} (${attendance.percentage}%)`,
    20,
    y,
  );

  y += 15;
  doc.setFontSize(9);
  doc.text(`Principal: ${settings?.principalName || 'Principal'}`, 20, y);
  doc.text("Class Teacher Signature", 140, y);

  const footerText = (settings?.reportFooter as string) || (settings?.reportCardFooter as string);
  if (footerText) {
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(footerText, 105, 280, { align: "center" });
  }

  doc.save(`report-card-${student.admissionNumber}.pdf`);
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
