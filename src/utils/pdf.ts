import jsPDF from "jspdf";
import "jspdf-autotable";
import { formatCurrency, formatDate, numberToWords } from "./helpers";

function formatPdfCurrency(paise: number): string {
  return formatCurrency(paise || 0, 'Rs. ');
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
  const doc = new jsPDF();
  const student = payment.student as {
    name: string;
    admissionNumber: string;
    class?: { name: string };
    section?: { name: string };
  };
  const schoolName = (settings?.schoolName as string) || "CK CAREER ACADEMY";
  const amountRupees = (payment.amountPaise as number) / 100;
  const primaryRgb = hexToRgb(settings?.primaryColor as string);

  doc.setFontSize(18);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(primaryRgb[0], primaryRgb[1], primaryRgb[2]);
  doc.text(schoolName.toUpperCase(), 105, 18, { align: "center" });

  doc.setTextColor(80, 80, 80);
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  let subY = 24;

  if (settings?.reportHeader) {
    doc.text(settings.reportHeader as string, 105, subY, { align: "center" });
    subY += 5;
  }
  if (settings?.address) {
    doc.text(settings.address as string, 105, subY, { align: "center" });
    subY += 5;
  }
  const contactParts: string[] = [];
  if (settings?.phone) contactParts.push(`Phone: ${settings.phone}`);
  if (settings?.email) contactParts.push(`Email: ${settings.email}`);
  if (settings?.affiliationNumber) contactParts.push(`${settings.board || 'Affiliation'}: ${settings.affiliationNumber}`);
  if (contactParts.length > 0) {
    doc.text(contactParts.join(' | '), 105, subY, { align: "center" });
    subY += 5;
  }

  doc.setTextColor(20, 20, 20);
  doc.setFontSize(13);
  doc.setFont("helvetica", "bold");
  doc.text("FEE PAYMENT RECEIPT", 105, subY + 6, { align: "center" });

  doc.setDrawColor(primaryRgb[0], primaryRgb[1], primaryRgb[2]);
  doc.setLineWidth(0.8);
  doc.line(20, subY + 10, 190, subY + 10);

  let y = subY + 18;
  const leftCol = 25;
  const rightCol = 120;

  const addRow = (label: string, value: string) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(label, leftCol, y);
    doc.setFont("helvetica", "bold");
    doc.text(value, rightCol, y);
    y += 8;
  };

  addRow("Receipt No:", payment.receiptNumber as string);
  addRow("Date:", formatDate(payment.paymentDate as string));
  addRow("Student:", student?.name || "");
  addRow("Admission No:", student?.admissionNumber || "");
  addRow(
    "Class:",
    `${student?.class?.name || ""}-${student?.section?.name || ""}`,
  );
  y += 4;
  addRow("Amount Paid:", formatPdfCurrency(payment.amountPaise as number));
  addRow("Payment Method:", payment.paymentMethod as string);
  addRow("Previous Due:", formatPdfCurrency(payment.previousDuePaise as number));
  addRow("Current Due:", formatPdfCurrency(payment.currentDuePaise as number));

  y += 6;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(9);
  doc.text(`Amount in words: ${numberToWords(amountRupees)}`, leftCol, y);

  y += 20;
  doc.setDrawColor(200);
  doc.setLineWidth(0.3);
  doc.line(20, y, 190, y);
  y += 10;
  doc.setFont("helvetica", "normal");
  doc.text("Authorized Signature", 150, y);
  if (settings?.principalName) {
    doc.setFontSize(8);
    doc.text(`Principal: ${settings.principalName}`, 25, y);
  }

  const footerText = (settings?.reportFooter as string) || (settings?.receiptFooter as string);
  if (footerText) {
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(footerText, 105, 280, { align: "center" });
  }

  doc.save(`receipt-${payment.receiptNumber}.pdf`);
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
  subtitle: string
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
  doc.text('CLASS-WISE UNPAID / PENDING FEES REPORT', pageWidth / 2, 21, { align: 'center' });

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
  doc.text(`Total Unpaid Students: ${totalStudents}`, 18, 35.6);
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
  subtitle: string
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
    <h2>Class-wise Unpaid / Pending Fees Student List</h2>
    <p class="sub">${escapeHtml(subtitle)} &bull; Printed on ${escapeHtml(formatDate(new Date()))}</p>
  </div>
  <div class="summary">
    <span>Total Unpaid Students: ${totalStudents}</span>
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
