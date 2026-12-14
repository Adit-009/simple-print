import type { FinishingAddon, PaperSize, PassportPreset, PassportSheetSize } from '../types/print';

export const PAPER_SPECS: Record<
  PaperSize,
  { name: string; subtitle: string; widthMm: number; heightMm: number; widthPt: number; heightPt: number }
> = {
  A4: {
    name: 'A4',
    subtitle: '210 × 297 mm · Standard',
    widthMm: 210,
    heightMm: 297,
    widthPt: 595.28,
    heightPt: 841.89,
  },
  A3: {
    name: 'A3',
    subtitle: '297 × 420 mm · Blueprints & Posters',
    widthMm: 297,
    heightMm: 420,
    widthPt: 841.89,
    heightPt: 1190.55,
  },
  Legal: {
    name: 'Legal',
    subtitle: '216 × 356 mm · Agreements & Forms',
    widthMm: 215.9,
    heightMm: 355.6,
    widthPt: 612,
    heightPt: 1008,
  },
};

export const PASSPORT_SHEET_SPECS: Record<
  PassportSheetSize,
  { label: string; widthMm: number; heightMm: number; widthPt: number; heightPt: number }
> = {
  A4: {
    label: 'A4 (210 × 297 mm)',
    widthMm: 210,
    heightMm: 297,
    widthPt: 595.28,
    heightPt: 841.89,
  },
  '4x6': {
    label: '4 × 6 in (102 × 152 mm)',
    widthMm: 101.6,
    heightMm: 152.4,
    widthPt: 288,
    heightPt: 432,
  },
  '5x7': {
    label: '5 × 7 in (127 × 178 mm)',
    widthMm: 127,
    heightMm: 177.8,
    widthPt: 360,
    heightPt: 504,
  },
};

export const PASSPORT_PRESETS: PassportPreset[] = [
  { id: 'in-passport', name: 'India / UK / EU Passport', subtitle: '35 × 45 mm', widthMm: 35, heightMm: 45 },
  { id: 'us-passport', name: 'US / OCI / Visa Square', subtitle: '51 × 51 mm (2 × 2 in)', widthMm: 50.8, heightMm: 50.8 },
  { id: 'visa-35', name: 'Square Visa / Exam', subtitle: '35 × 35 mm', widthMm: 35, heightMm: 35 },
  { id: 'stamp-25', name: 'Stamp Size Photo', subtitle: '25 × 30 mm', widthMm: 25, heightMm: 30 },
];

export const BG_COLOR_PRESETS = [
  { name: 'Pure White', hex: '#FFFFFF' },
  { name: 'Passport Blue', hex: '#D6ECFF' },
  { name: 'Sky Blue', hex: '#BAE6FD' },
  { name: 'Studio Grey', hex: '#ECEFF1' },
  { name: 'Royal Blue', hex: '#1D4ED8' },
  { name: 'Soft Cream', hex: '#FEFCE8' },
];

export const FINISHING_ADDONS: FinishingAddon[] = [
  {
    id: 'staple',
    name: 'Corner Staple',
    description: 'Single metal corner staple per set',
    priceNote: 'Standard',
  },
  {
    id: 'spiral',
    name: 'Spiral Binding',
    description: 'Plastic spiral coil with clear PVC front & back sheet',
    priceNote: 'Binding',
  },
  {
    id: 'lamination',
    name: 'Thermal Lamination',
    description: 'Waterproof pouch lamination finish',
    priceNote: 'Protective',
  },
];

// CR-80 Standard ID Card physical size in mm (Aadhaar PVC / PAN / Driving License)
export const ID_CARD_MM = {
  width: 85.6,
  height: 53.98,
};

export function mmToPt(mm: number): number {
  return (mm * 72) / 25.4;
}
