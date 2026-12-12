import type { TicketData } from './types';
import { formatLong } from './dates';

/**
 * The PDF is generated in the browser from ticket data returned by the API, so
 * it always matches the database record (FR-11.2). It carries the same
 * watermark as the page.
 */
export async function downloadTicketPdf(ticket: TicketData): Promise<void> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(56);
  doc.setTextColor(232, 236, 242);
  for (let y = -height; y < height * 2; y += 150) {
    doc.text('DEMO TICKET. NOT VALID FOR TRAVEL.', 30, y, { angle: 32 });
  }

  doc.setTextColor(16, 32, 48);
  doc.setFontSize(22);
  doc.text('Travelbytrain', 48, 70);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(110, 122, 135);
  doc.text('Electronic reservation slip - demo', 48, 86);

  doc.setDrawColor(210, 218, 226);
  doc.line(48, 104, width - 48, 104);

  doc.setTextColor(16, 32, 48);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(34);
  doc.text(ticket.pnr, 48, 150);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(110, 122, 135);
  doc.text('PNR', 48, 165);

  let y = 205;
  const rows: Array<[string, string]> = [
    ['From', ticket.from],
    ['To', ticket.to],
    ['Date', formatLong(ticket.date)],
    ['Train', ticket.train],
    ['Departure', ticket.departure],
    ['Arrival', ticket.arrival],
    ['Class', ticket.cls],
    ['Passenger', `${ticket.passenger.name}, ${ticket.passenger.age}, ${ticket.passenger.gender}`],
    ['Mobile', ticket.passenger.mobile],
    ['Fare', `INR ${ticket.fare}`],
    ['Status', 'CONFIRMED (demo)'],
  ];

  for (const [label, value] of rows) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    doc.setTextColor(110, 122, 135);
    doc.text(label.toUpperCase(), 48, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(16, 32, 48);
    doc.text(String(value), 200, y);
    y += 26;
  }

  doc.setDrawColor(232, 163, 61);
  doc.setLineWidth(1.5);
  doc.line(48, y + 6, width - 48, y + 6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(180, 35, 24);
  doc.text('DEMO TICKET. NOT VALID FOR TRAVEL.', 48, y + 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(110, 122, 135);
  doc.text(
    'All train, fare, passenger and payment data in this prototype is simulated.',
    48,
    y + 50
  );

  doc.save(`Travelbytrain-${ticket.pnr}.pdf`);
}
