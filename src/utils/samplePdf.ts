import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

/**
 * Generates a realistic 3-page sample Hall Ticket / Document PDF client-side in <15ms
 * so users can immediately test page preview swipers, custom page range splitting, and printing.
 */
export async function generateSampleHallTicketPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  const pagesMeta = [
    {
      badge: 'PAGE 1 OF 3 · ADMIT CARD',
      title: 'NATIONAL ENTRANCE EXAMINATION — HALL TICKET',
      accent: rgb(0.12, 0.25, 0.68),
      rows: [
        ['Candidate Name', 'Aarav Sharma'],
        ['Roll Number', 'NEE-2026-884920'],
        ['Exam Center', 'Govt. Engineering College, Block B, Room 204'],
        ['Reporting Time', '08:30 AM (Gate closes at 09:00 AM)'],
        ['Paper Code', 'CS-101 · Morning Session'],
      ],
      note: 'Carry this printed Hall Ticket along with one original Photo ID card.',
    },
    {
      badge: 'PAGE 2 OF 3 · SELF DECLARATION',
      title: 'CANDIDATE UNDERTAKING & VERIFICATION SLIP',
      accent: rgb(0.06, 0.46, 0.43),
      rows: [
        ['Application ID', 'APP-90482-IND'],
        ['Photo Verification', 'Paste 35 × 45 mm passport photo in box below'],
        ['Signature Slot', 'Sign in front of the invigilator inside exam hall'],
        ['Thumb Impression', 'Left thumb impression required at biometric desk'],
      ],
      note: 'Note: You can print Page 1 in Color and Pages 2–3 in B&W using Decide at File Level.',
    },
    {
      badge: 'PAGE 3 OF 3 · INSTRUCTIONS',
      title: 'IMPORTANT INSTRUCTIONS FOR CANDIDATES',
      accent: rgb(0.35, 0.2, 0.58),
      rows: [
        ['Rule 1', 'Electronic watches, phones, and Bluetooth devices are strictly prohibited.'],
        ['Rule 2', 'Only transparent blue/black ballpoint pen and water bottle allowed.'],
        ['Rule 3', 'Check seat number displayed outside the examination hall notice board.'],
        ['Rule 4', 'Do not fold or tamper with the QR code / barcode printed on Page 1.'],
      ],
      note: 'Generated locally by Simple Print 1-Click Demo Document.',
    },
  ];

  for (const meta of pagesMeta) {
    const page = doc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();

    // Header band
    page.drawRectangle({
      x: 40,
      y: height - 118,
      width: width - 80,
      height: 78,
      color: meta.accent,
    });

    page.drawText(meta.badge, {
      x: 56,
      y: height - 66,
      size: 9.5,
      font: bold,
      color: rgb(0.85, 0.92, 1),
    });

    page.drawText(meta.title, {
      x: 56,
      y: height - 92,
      size: 14.5,
      font: bold,
      color: rgb(1, 1, 1),
    });

    // Bordered info box
    page.drawRectangle({
      x: 40,
      y: height - 470,
      width: width - 80,
      height: 330,
      borderColor: rgb(0.82, 0.86, 0.92),
      borderWidth: 1.2,
      color: rgb(0.985, 0.99, 1),
    });

    let curY = height - 180;
    for (const [label, value] of meta.rows) {
      page.drawText(`${label}:`, {
        x: 60,
        y: curY,
        size: 11,
        font: bold,
        color: rgb(0.2, 0.25, 0.35),
      });
      page.drawText(value, {
        x: 195,
        y: curY,
        size: 11,
        font: regular,
        color: rgb(0.08, 0.11, 0.18),
      });
      page.drawLine({
        start: { x: 56, y: curY - 14 },
        end: { x: width - 56, y: curY - 14 },
        thickness: 0.6,
        color: rgb(0.9, 0.92, 0.95),
      });
      curY -= 46;
    }

    // Photo / QR placeholder box
    page.drawRectangle({
      x: width - 175,
      y: height - 635,
      width: 135,
      height: 135,
      borderColor: meta.accent,
      borderWidth: 1.2,
      color: rgb(0.96, 0.97, 0.99),
    });
    page.drawText('PASSPORT PHOTO', {
      x: width - 156,
      y: height - 565,
      size: 9,
      font: bold,
      color: rgb(0.42, 0.48, 0.56),
    });
    page.drawText('35 x 45 mm', {
      x: width - 135,
      y: height - 582,
      size: 8.5,
      font: regular,
      color: rgb(0.52, 0.56, 0.64),
    });

    // Footer note
    page.drawText(meta.note, {
      x: 40,
      y: 62,
      size: 10,
      font: regular,
      color: rgb(0.38, 0.44, 0.52),
    });
  }

  return await doc.save();
}
